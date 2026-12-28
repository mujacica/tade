import { spawn } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { lastingNode } from '@tade/core'
import { WORKER_ENV } from '@tade/harnesses-core'
import { closeClaudeProcesses } from '../vendor/pi-claude-code/claude-cli.ts'
import { Agent, type AgentView } from './agent.ts'
import { sweepCalls } from './calls.ts'
import { catalogFor } from './catalog.ts'
import { type HostToLane, hostPaths, LaneToHost, wireLine } from './host-wire.ts'
import { HOST_PATH, reachHost, tellHost } from './lane-view.ts'
import { readLaunch } from './launch.ts'
import { CodeWatch, codeLoads, codeStamp, HOST_CODE, LOOK_EVERY_MS } from './own-code.ts'

// The agent host: one detached process per Tade home that holds every durable agent's Pi Durable
// Harness, so agents keep working when the window closes — Tade's promise that closing it is
// harmless, kept under any driver, `pty` included.
//
//   node host.ts <folder of the stores>
//
// **Who starts it, who ends it.** A durable agent's lane starts it when there is none (`ensureHost`
// in `lane-view.ts`), detached, in its own session, so it is nobody's child; the first lane to bind
// its socket wins and the others connect to it. It ends itself once no agent has been held for a
// while (`IDLE_MS`). Tade starts no daemon of its own: this is started by the work and ends with
// the work.
//
// **What it holds.** One `Agent` per task (`agent.ts`): the Harness on the task's own store, the
// run's supervision socket to Tade, the record Tade's readers read. One writer per store, because
// one host per home and one agent per store in it (the lock below).
//
// **What survives what.** A lane that ends — a window closed, a terminal shut — ends only a view:
// the agent works on and the next lane picks it up. Tade stopping the agent (`shutdown` over its
// run socket) ends it. The host itself restarting — upgraded, crashed, killed — loses nothing: the
// next lane opens it again and each store carries on from its last committed step, and every
// command its agents were running carries on too, held by a keeper of its own (`calls.ts`).
//
// **A throw is not the end of the work.** A host that throws hands the agents it holds to a host it
// starts itself (`handOver`), over a pipe and never on disk, because with no lane open — the window
// closed under `pty` — nothing else would start one, and every agent would wait for Tade to open
// again. A host that was handed its agents and throws again soon after (`HANDED_FOR_MS`) hands them
// on all the same, counted (`--handed=<n>`), and the next waits longer before opening them
// (`waitBeforeOpening`): a throw that passes heals itself. Only `HANDED_AT_MOST` such throws in a
// row end it, because a throw in opening them would otherwise go round for ever — and that is
// left beside the log (`paths.gaveUp`) for the adapter to say to Tade, since nobody reads the log.
//
// **New code is started on.** Node loads a module once, so a host holding agents for days ran the
// harness it started on while fixes landed under it (`own-code.ts`). Once its code changed,
// settled and loads, and its agents are between turns, it hands them to a host it starts on the
// new code (`--handed=0`: not a throw), which changes nothing of anybody's but the code.

const [dir, handedFlag] = process.argv.slice(2)
if (!dir) {
  process.stderr.write('usage: host.ts <folder of the stores>\n')
  process.exit(2)
}
const paths = hostPaths(dir)
/** How long the host stays with nothing to hold before it ends. */
const IDLE_MS = 10 * 60_000
/** How often finished calls nobody read are swept. */
const SWEEP_EVERY_MS = 3_600_000
/** How long a host that was handed its agents must hold them before a throw counts afresh. */
const HANDED_FOR_MS = 60_000
/** How many hosts in a row may throw soon after being handed the agents before they are not handed on. */
const HANDED_AT_MOST = 10
/** Started by a host that threw, its agents' `open`s coming on stdin (`handOver`). */
const handedAs = /^--handed(?:=(\d+))?$/.exec(handedFlag ?? '')
const handed = handedAs !== null
/**
 * How many hosts in a row threw soon after being handed them, this one's start included: nought
 * for one handed its agents by a host that started again on new code.
 */
const inARow = handedAs ? Number(handedAs[1] ?? 1) : 0
/** When it opened what it was handed: a throw within `HANDED_FOR_MS` of it is one more in a row. */
let openedAt = Date.now()

/** How long a handed host waits before opening: none the first time, then doubling from a second. */
function waitBeforeOpening(inARow: number): number {
  return inARow <= 1 ? 0 : 1000 * 2 ** (inARow - 2)
}

// Many agents, each keeping one warm `claude` of its own (`MAX_CACHED_CLAUDE_PROCESSES`).
process.env.PI_CLAUDE_CODE_WARM ??= '8'

mkdirSync(dir, { recursive: true, mode: 0o700 })

/** Said where whoever looks will find it: the host has no terminal and no Tade of its own. */
function log(text: string): void {
  try {
    writeFileSync(paths.log, `${new Date().toISOString()} ${text}\n`, { flag: 'a', mode: 0o600 })
  } catch (err) {
    // Its log unwritable, said on the one stream left: the log file the lane opened for it.
    process.stderr.write(`${text} (and its log could not be written: ${(err as Error).message})\n`)
  }
}
console.log = (...args: unknown[]) => log(args.map(String).join(' '))
console.info = console.log
console.warn = console.log
console.error = console.log

/** The agents it holds, by the launch file that opened each: one per task. */
const agents = new Map<string, Agent>()
/** Lanes viewing each agent. */
const views = new Map<Agent, Set<Socket>>()
type Open = Extract<LaneToHost, { type: 'open' }>
/** What opened each agent, as last said: what a host that threw hands to the next. */
const opens = new Map<string, Open>()

function tell(socket: Socket, message: HostToLane): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`)
}

function viewOf(agent: Agent): AgentView {
  return {
    send: (message) => {
      for (const socket of views.get(agent) ?? []) tell(socket, message)
    },
  }
}

let idle: NodeJS.Timeout | null = null
function holding(): void {
  if (idle) clearTimeout(idle)
  idle = null
  if (agents.size > 0) return
  idle = setTimeout(() => void end('nothing to hold'), IDLE_MS)
}

async function opened(socket: Socket | null, message: Open): Promise<Agent | null> {
  const launch = readLaunch(message.launch)
  let agent: Agent | undefined
  while (true) {
    if (ending || socket?.destroyed) return null
    agent = agents.get(message.launch)
    // Reattaching to the same run leaves it alone. A boxed reopen has a new run's launch
    // file, but the same store. The old lane's exit can be reported before its agent has
    // closed that store: opening it now would give Pi Durable two writers.
    const closing = agent
      ? agent.finishing
      : [...agents.values()].find((one) => one.store === launch.store)?.end(0, null)
    if (!closing) break
    await closing
  }
  opens.set(message.launch, message)
  if (!agent) {
    agent = new Agent({
      launch,
      cwd: message.cwd,
      env: message.env,
      calls: paths.calls,
      lettingGo: () => ending,
      log,
      onEnded: (code, why) => {
        if (!agent) return
        // Said, so a host that empties is never a mystery: every agent's end is in its log.
        log(`ended ${message.launch}: ${why ?? (code === 0 ? 'Tade stopped it' : `code ${code}`)}`)
        for (const view of views.get(agent) ?? []) tell(view, { type: 'ended', code, why })
        views.delete(agent)
        agents.delete(message.launch)
        opens.delete(message.launch)
        holding()
      },
    })
    agents.set(message.launch, agent)
    views.set(agent, new Set())
    holding()
    agent.view = viewOf(agent)
    log(`opening ${message.launch}`)
    agent.open(message.opening).catch((err: Error) => log(`could not open: ${err.message}`))
  } else {
    // A lane opened again on a working agent: new words are said once (`openingId`), the rest is
    // picked up as it is.
    agent.retold(message.env)
    if (message.opening.trim()) void agent.opening(message.opening)
  }
  if (socket) {
    views.get(agent)?.add(socket)
    for (const said of agent.replay()) tell(socket, said)
  }
  return agent
}

const server = createServer((socket) => {
  let agent: Agent | null = null
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    let end = buffer.indexOf('\n')
    while (end >= 0) {
      const message = wireLine(LaneToHost, buffer.slice(0, end))
      buffer = buffer.slice(end + 1)
      end = buffer.indexOf('\n')
      if (!message) continue
      if (message.type === 'open') {
        void opened(socket, message).then((one) => {
          agent = one
        })
      } else if (message.type === 'end') {
        // Not held from now: neither handed on nor said to be held while it closes.
        log(`told to end ${message.launch} by Tade, its run's socket being down`)
        opens.delete(message.launch)
        void agents.get(message.launch)?.end(0, null)
      } else if (message.type === 'held') {
        const runs = [...agents.keys()].flatMap((launch) => {
          const run = opens.get(launch)?.env[WORKER_ENV.run]
          return run ? [run] : []
        })
        tell(socket, { type: 'holding', runs })
      } else if (message.type === 'typed') agent?.typed(message.text, message.now === true)
      else if (message.type === 'hurry') agent?.hurry()
      else if (message.type === 'stop') agent?.stop()
    }
  })
  const gone = () => {
    if (agent) views.get(agent)?.delete(socket)
  }
  socket.on('close', gone)
  socket.on('error', gone)
})

let ending = false
/** `handing`: hand the agents to a host started now, as `--handed=<handing>`; null hands nothing. */
async function end(why: string, handing: number | null = null): Promise<void> {
  if (ending) return
  ending = true
  log(`ending: ${why}`)
  const held = [...opens.values()]
  // Its commands outlive it, held by their keepers (`ending` is what they read): the next host
  // reads on from them.
  server.close()
  await Promise.allSettled([...agents.values()].map((agent) => agent.close()))
  await closeClaudeProcesses().catch((err: Error) =>
    log(`Claude Code did not stop cleanly: ${err.message}`),
  )
  await rm(paths.socket, { force: true }).catch((err: Error) =>
    log(`could not remove its socket: ${err.message}`),
  )
  releaseLock()
  if (handing !== null && held.length > 0) {
    await handOver(held, handing).catch((err: Error) =>
      log(`could not hand its agents over: ${err.message}`),
    )
  }
  process.exit(0)
}

/**
 * Start the next host and hand it the agents this one held, as the `open`s their lanes said, on
 * its stdin: their environments are never written down. `inARow` is how many hosts in a row, the
 * next included, were handed them and threw soon after.
 */
async function handOver(held: Open[], inARow: number): Promise<void> {
  const out = openSync(paths.log, 'a', 0o600)
  const next = spawn(lastingNode(), [HOST_PATH, paths.dir, `--handed=${inARow}`], {
    cwd: paths.dir,
    stdio: ['pipe', out, out],
    detached: true,
  })
  next.unref()
  await new Promise<void>((resolve, reject) => {
    next.once('error', reject)
    next.stdin?.on('error', reject)
    next.stdin?.end(held.map((one) => `${JSON.stringify(one)}\n`).join(''), () => resolve())
  })
  log(`handed ${held.length} agent(s) to pid ${next.pid}`)
}

/** The `open`s a host that threw handed this one, read off stdin to its end. */
async function handedOpens(): Promise<Open[]> {
  if (!handed) return []
  let text = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) text += chunk
  return text
    .split('\n')
    .map((line) => wireLine(LaneToHost, line))
    .filter((one): one is Open => one?.type === 'open')
}

// SIGTERM is somebody ending the host on purpose: its agents are closed, never ended — the next
// lane opens them again. A hang-up is not for it: it has no terminal.
process.on('SIGTERM', () => void end('SIGTERM'))
process.on('SIGINT', () => void end('SIGINT'))
process.on('SIGHUP', () => {})
process.on('uncaughtException', (err) => {
  log(`uncaught: ${err.stack ?? err.message}`)
  const next = handed && Date.now() - openedAt < HANDED_FOR_MS ? inARow + 1 : 1
  if (next > HANDED_AT_MOST) {
    const said = `${inARow} agent hosts in a row threw soon after being handed their agents, so they were not handed on and wait for Tade to open them again: ${err.message} (its log: ${paths.log})`
    log(said)
    try {
      writeFileSync(paths.gaveUp, said, { mode: 0o600 })
    } catch (failed) {
      log(`could not leave that for Tade: ${(failed as Error).message}`)
    }
  }
  void end('it threw', next > HANDED_AT_MOST ? null : next)
})
process.on('unhandledRejection', (err) => log(`unawaited: ${String(err)}`))

// One host per home: the lock is a file only one process can create, with its pid in it. One that
// names a pid no longer running is taken over.
let locked = false
async function lock(): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(paths.lock, 'wx', 0o600)
      writeFileSync(fd, String(process.pid))
      closeSync(fd)
      locked = true
      return true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
      const held = Number((await readLockOr('')).trim())
      if (Number.isInteger(held) && held > 0 && alive(held)) return false
      await rm(paths.lock, { force: true })
    }
  }
  return false
}

/** The lock's words, or `instead` where it went between looking and reading. */
async function readLockOr(instead: string): Promise<string> {
  try {
    return await readFile(paths.lock, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return instead
    throw err
  }
}

function releaseLock(): void {
  if (!locked) return
  try {
    // Only its own: a lock another host took over, after this one was taken for dead, stays.
    if (Number(readFileSync(paths.lock, 'utf8').trim()) === process.pid) unlinkSync(paths.lock)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log(`could not let go of its lock: ${(err as Error).message}`)
    }
  }
}

/** Hand what this host was handed to the host that stood instead of it. */
async function passOn(given: Open[]): Promise<void> {
  const socket = await reachHost(paths, { start: () => {}, within: 10_000 })
  if (!socket) {
    log(`could not pass on ${given.length} handed agent(s): no host answered`)
    return
  }
  for (const one of given) tellHost(socket, one)
  await new Promise<void>((resolve) => socket.end(() => resolve()))
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function start(): Promise<void> {
  const given = await handedOpens()
  if (!(await lock())) {
    // Another host has it: the lane that started this one connects to that one, and what a host
    // that threw handed this one goes to it.
    if (given.length > 0) await passOn(given)
    process.exit(0)
  }
  await rm(paths.socket, { force: true })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(paths.socket, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  log(`listening on ${paths.socket} as pid ${process.pid}`)
  holding()
  if (given.length > 0) {
    const wait = waitBeforeOpening(inARow)
    log(
      inARow === 0
        ? `handed ${given.length} agent(s) by a host that started again on new code`
        : `handed ${given.length} agent(s) by a host that threw` +
            (wait > 0 ? `, ${inARow} in a row: opening them in ${wait / 1000}s` : ''),
    )
    // Held while it waits, so a throw now hands them on still.
    for (const one of given) opens.set(one.launch, one)
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    openedAt = Date.now()
    // A lane may have opened one in the meantime: it is not opened again.
    for (const one of given) {
      if (opens.has(one.launch) && !agents.has(one.launch)) void opened(null, one)
    }
  }
  const sweep = () =>
    sweepCalls(paths.calls, Date.now(), log).catch((err: Error) =>
      log(`could not sweep its calls: ${err.message}`),
    )
  void sweep()
  setInterval(() => void sweep(), SWEEP_EVERY_MS).unref()
  // pi's model catalog kept fresh while it holds agents, with nobody's window open (`catalog.ts`).
  catalogFor({ onWarning: log }).start()
  await watchOwnCode()
}

/** Look at its own code on a slow beat, and start again on it once it changed (`own-code.ts`). */
async function watchOwnCode(): Promise<void> {
  const watch = new CodeWatch({
    stamp: () => codeStamp(HOST_CODE),
    loads: () => codeLoads(HOST_PATH),
    quiet: () => [...agents.values()].every((agent) => !agent.working),
    now: Date.now,
    log,
  })
  await watch.begin()
  let looking = false
  setInterval(() => {
    if (looking || ending) return
    looking = true
    watch
      .look()
      .then((owed) => {
        if (owed) void end('its code changed', 0)
      })
      .catch((err: Error) => log(`could not look at its own code: ${err.message}`))
      .finally(() => {
        looking = false
      })
  }, LOOK_EVERY_MS).unref()
}

start().catch((err: Error) => {
  log(`could not start: ${err.message}`)
  releaseLock()
  process.exit(1)
})
