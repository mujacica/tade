import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { HostToLane, hostPaths, LaneToHost, openingId, wireLine } from '../src/host-wire.ts'
import { dial, endOnHost, HOST_PATH, reachHost, tellHost } from '../src/lane-view.ts'
import { readLaunch } from '../src/launch.ts'

// The agent host as a process: one per home, found by its socket, started by whichever lane gets
// there first, and ended by Tade rather than by a lane going away. Real processes and real
// sockets; no model is asked anything — an agent here has no model, so it opens, says it could
// not tell which account, and waits.

const hosts: number[] = []
afterEach(() => {
  for (const pid of hosts.splice(0)) {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Gone already.
    }
  }
})

async function until(what: () => boolean | Promise<boolean>, ms = 30_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function startHost(dir: string, preload: string[] = [], env: NodeJS.ProcessEnv = {}): void {
  const host = spawn(process.execPath, [...preload, HOST_PATH, dir], {
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, PATH: process.env.PATH ?? '', ...env },
  })
  host.unref()
  if (host.pid) hosts.push(host.pid)
}

function lockPid(dir: string): number | null {
  try {
    return Number(readFileSync(hostPaths(dir).lock, 'utf8'))
  } catch {
    return null
  }
}

/** A launch file for an agent with no model, its store and record in the host's folder. */
function launchIn(dir: string, name: string): string {
  const path = join(dir, `${name}.launch.json`)
  writeFileSync(
    path,
    JSON.stringify({
      store: join(dir, `${name}.sqlite`),
      record: join(dir, `${name}.jsonl`),
      limits: join(dir, 'plans', 'own.json'),
      model: null,
    }),
  )
  return path
}

/** A lane, as a reader of what the host says. */
function viewer(socket: Socket): HostToLane[] {
  const heard: HostToLane[] = []
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    let at = buffer.indexOf('\n')
    while (at >= 0) {
      const one = wireLine(HostToLane, buffer.slice(0, at))
      buffer = buffer.slice(at + 1)
      at = buffer.indexOf('\n')
      if (one) heard.push(one)
    }
  })
  return heard
}

describe('the wire', () => {
  it('reads what each end says and nothing else', () => {
    expect(wireLine(LaneToHost, '{"type":"stop"}')).toEqual({ type: 'stop' })
    expect(wireLine(LaneToHost, 'not json')).toBeNull()
    expect(wireLine(LaneToHost, '{"type":"steer"}')).toBeNull()
    expect(wireLine(HostToLane, '{"type":"ended","code":0,"why":null}')).toEqual({
      type: 'ended',
      code: 0,
      why: null,
    })
  })

  it('says one opening once, and new words anew', () => {
    expect(openingId('do the thing')).toBe(openingId('do the thing'))
    expect(openingId('do the thing')).not.toBe(openingId('do another'))
  })

  it('binds beside the stores, or under /tmp where that path is too long for a socket', () => {
    expect(hostPaths('/h/runs/durable').socket).toBe('/h/runs/durable/host.sock')
    const long = `/h/${'x'.repeat(120)}`
    expect(hostPaths(long).socket.startsWith('/tmp/tade-durable-')).toBe(true)
    expect(hostPaths(long).lock).toBe(`${long}/host.lock`)
  })
})

describe('the agent host', () => {
  it('is one per home: a second started beside it ends at once and leaves the first', async () => {
    const dir = tmp('tade-host-')
    startHost(dir)
    await until(async () => (await dial(hostPaths(dir).socket)) !== null)
    const first = lockPid(dir)
    startHost(dir)
    // The second finds the lock held by a live host and ends without binding.
    await until(() => {
      const second = hosts.at(-1) as number
      try {
        process.kill(second, 0)
        return false
      } catch {
        return true
      }
    })
    expect(lockPid(dir)).toBe(first)
    expect(await dial(hostPaths(dir).socket)).not.toBeNull()
  })

  it('is started by the first lane that finds none, and answered from then on', async () => {
    const dir = tmp('tade-host-')
    const socket = await reachHost(hostPaths(dir), { start: () => startHost(dir) })
    expect(socket).not.toBeNull()
    socket?.destroy()
    expect(lockPid(dir)).not.toBeNull()
  })

  it('keeps an agent when its lane goes, shows a lane that comes back where it is, and ends it when told', async () => {
    const dir = tmp('tade-host-')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    const env = { PATH: process.env.PATH ?? '' }
    const open = { type: 'open' as const, launch, cwd, env, opening: '' }

    const lane = await reachHost(hostPaths(dir), { start: () => startHost(dir) })
    if (!lane) throw new Error('no host')
    const heard = viewer(lane)
    tellHost(lane, open)
    // A lane is first shown the past, then where the agent is now.
    await until(() => heard.some((one) => one.type === 'settled'))
    expect(heard[0]?.type).toBe('replay')
    // Its store is opened by the host, and nothing is kept beside it.
    await until(() => existsSync(join(dir, 'a.sqlite')))
    expect(existsSync(join(dir, 'a.jsonl'))).toBe(false)

    // The lane goes: the window closed. The agent is still the host's.
    lane.destroy()
    const again = await dial(hostPaths(dir).socket)
    if (!again) throw new Error('the host went with the lane')
    const shown = viewer(again)
    tellHost(again, open)
    await until(() => shown.some((one) => one.type === 'settled'))
    // Shown, not opened again: no `ended`, and still the one conversation in its store.
    expect(shown.some((one) => one.type === 'ended')).toBe(false)
    const store = new DatabaseSync(join(dir, 'a.sqlite'), { readOnly: true })
    expect(store.prepare('SELECT count(*) AS n FROM conversations').get()).toEqual({ n: 1 })
    store.close()

    // Tade stops it while its run's socket is down: told on the host's own socket.
    await endOnHost(hostPaths(dir), launch)
    await until(() => shown.some((one) => one.type === 'ended'))
    expect(shown.find((one) => one.type === 'ended')).toEqual({ type: 'ended', code: 0, why: null })
    again.destroy()
    // The host is still there for the next agent.
    expect(await dial(hostPaths(dir).socket)).not.toBeNull()
  })

  it('ends the old run before opening a new launch on the same store', async () => {
    const dir = tmp('tade-host-')
    const paths = hostPaths(dir)
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    const next = join(dir, 'next.launch.json')
    writeFileSync(next, readFileSync(launch))
    const open = {
      type: 'open' as const,
      launch,
      cwd,
      env: { PATH: process.env.PATH ?? '' },
      opening: '',
    }

    const first = await reachHost(paths, { start: () => startHost(dir) })
    if (!first) throw new Error('no host')
    const heard = viewer(first)
    tellHost(first, open)
    await until(() => heard.some((one) => one.type === 'settled'))

    // A boxed reopen has a different launch file for the same store. Put the stop and the
    // reopen on the wire together so the old run is still closing when the new open arrives.
    // Read both notifications on the same socket to check their order, not their timing.
    first.write(
      `${JSON.stringify({ type: 'end', launch })}\n${JSON.stringify({ ...open, launch: next })}\n`,
    )
    try {
      await until(() => heard.filter((one) => one.type === 'settled').length === 2)
      expect(
        heard.filter((one) => one.type === 'replay' || one.type === 'ended').map((one) => one.type),
      ).toEqual(['replay', 'ended', 'replay'])
    } finally {
      first.destroy()
    }
  })

  it('takes over a lock whose host is gone', async () => {
    const dir = tmp('tade-host-')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(dir, { recursive: true })
    // A pid nothing runs as: the host that held it died without letting go.
    writeFileSync(hostPaths(dir).lock, '2147483646')
    startHost(dir)
    await until(async () => (await dial(hostPaths(dir).socket)) !== null)
    expect(lockPid(dir)).toBe(hosts.at(-1))
  })

  it('hands the agents it holds to a host it starts when it throws, with no lane open to start one', async () => {
    const dir = tmp('tade-host-')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    // Only this test's host throws, on SIGUSR2, outside anything that would catch it.
    const throws = `--import=data:text/javascript,process.on('SIGUSR2',()=>setImmediate(()=>{throw new Error('one agent threw')}))`
    const lane = await reachHost(hostPaths(dir), { start: () => startHost(dir, [throws]) })
    if (!lane) throw new Error('no host')
    const heard = viewer(lane)
    tellHost(lane, {
      type: 'open',
      launch,
      cwd,
      env: { PATH: process.env.PATH ?? '' },
      opening: '',
    })
    await until(() => heard.some((one) => one.type === 'settled'))
    const first = lockPid(dir) as number
    // The window closed: no lane is left to start a host again.
    lane.destroy()
    process.kill(first, 'SIGUSR2')
    await until(() => {
      const now = lockPid(dir)
      return now !== null && now !== first
    })
    hosts.push(lockPid(dir) as number)
    const log = () => readFileSync(hostPaths(dir).log, 'utf8')
    // The next host opened the agent itself, untold by any lane.
    await until(
      () =>
        log()
          .split('\n')
          .filter((line) => line.endsWith(`opening ${launch}`)).length === 2,
    )
    expect(log()).toContain('handed 1 agent(s) by a host that threw')
  })

  it('hands them on again when the host they were handed to throws soon after, waiting longer', async () => {
    const dir = tmp('tade-host-')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    // Every host in this test throws on SIGUSR2, the ones it hands to included: they inherit it.
    const throws = join(tmp('tade-host-throws-'), 'throws.mjs')
    writeFileSync(
      throws,
      `process.on('SIGUSR2',()=>setImmediate(()=>{throw new Error('one agent threw')}))\n`,
    )
    const env = { NODE_OPTIONS: `--import=${throws}` }
    const lane = await reachHost(hostPaths(dir), { start: () => startHost(dir, [], env) })
    if (!lane) throw new Error('no host')
    const heard = viewer(lane)
    tellHost(lane, {
      type: 'open',
      launch,
      cwd,
      env: { PATH: process.env.PATH ?? '' },
      opening: '',
    })
    await until(() => heard.some((one) => one.type === 'settled'))
    lane.destroy()
    const log = () => readFileSync(hostPaths(dir).log, 'utf8')
    const openings = () =>
      log()
        .split('\n')
        .filter((line) => line.endsWith(`opening ${launch}`))
    const throwAndAwait = async (times: number) => {
      const was = lockPid(dir) as number
      process.kill(was, 'SIGUSR2')
      await until(() => {
        const now = lockPid(dir)
        return now !== null && now !== was
      })
      hosts.push(lockPid(dir) as number)
      await until(() => openings().length === times)
    }
    await throwAndAwait(2)
    // The host it was handed to throws at once: it hands them on all the same, and the next waits.
    await throwAndAwait(3)
    expect(log()).toContain(
      'handed 1 agent(s) by a host that threw, 2 in a row: opening them in 1s',
    )
    expect(log()).not.toContain('not handed on')
  })

  it('leaves word for Tade when it stops handing them on, which the adapter says once as a warning', async () => {
    const dir = join(tmp('tade-host-run-'), 'durable')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(tmp('tade-host-launch-'), 'a')
    // The tenth host in a row it was handed to, throwing while it waits to open them.
    const throws = `--import=data:text/javascript,process.on('SIGUSR2',()=>setImmediate(()=>{throw new Error('one agent threw')}))`
    const next = spawn(process.execPath, [throws, HOST_PATH, dir, '--handed=10'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    })
    next.unref()
    if (next.pid) hosts.push(next.pid)
    const open = { type: 'open', launch, cwd, env: { PATH: process.env.PATH ?? '' }, opening: '' }
    next.stdin?.end(`${JSON.stringify(open)}\n`)
    const log = () =>
      existsSync(hostPaths(dir).log) ? readFileSync(hostPaths(dir).log, 'utf8') : ''
    await until(() => log().includes('10 in a row'))
    const gone = new Promise<number | null>((resolve) => next.once('exit', resolve))
    process.kill(next.pid as number, 'SIGUSR2')
    expect(await gone).toBe(0)
    expect(log()).not.toContain('handed 1 agent(s) to pid')
    expect(existsSync(hostPaths(dir).gaveUp)).toBe(true)

    const { DurableAdapter } = await import('../src/adapter.ts')
    const warned: string[] = []
    const adapter = new DurableAdapter({
      runDir: join(dir, '..'),
      socketDir: tmp('tade-hs-'),
      onWarning: (message) => warned.push(message),
    })
    const spec = (run: string) => ({ run, task: 'tade/a', cwd, prompt: '' }) as never
    await adapter.supervise(spec('tade/a/agent'))
    await adapter.supervise(spec('tade/b/agent'))
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain('10 agent hosts in a row threw')
    expect(warned[0]).toContain('one agent threw')
    expect(existsSync(hostPaths(dir).gaveUp)).toBe(false)
    await adapter.detach()
  })

  it('opens at once what a host that started again on new code handed it, counted as no throw', async () => {
    const dir = tmp('tade-host-')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    const next = spawn(process.execPath, [HOST_PATH, dir, '--handed=0'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    })
    next.unref()
    if (next.pid) hosts.push(next.pid)
    const open = { type: 'open', launch, cwd, env: { PATH: process.env.PATH ?? '' }, opening: '' }
    next.stdin?.end(`${JSON.stringify(open)}\n`)
    const log = () =>
      existsSync(hostPaths(dir).log) ? readFileSync(hostPaths(dir).log, 'utf8') : ''
    await until(() => log().includes(`opening ${launch}`))
    expect(log()).toContain('handed 1 agent(s) by a host that started again on new code')
    expect(log()).not.toContain('in a row')
  })

  it('passes what it was handed to the host holding the lock, rather than dropping it', async () => {
    const dir = tmp('tade-host-')
    const cwd = tmp('tade-host-cwd-')
    const launch = launchIn(dir, 'a')
    // A host stood up first — a lane started it while the one that threw was handing over.
    startHost(dir)
    await until(async () => (await dial(hostPaths(dir).socket)) !== null)
    const holder = lockPid(dir)
    // The host the one that threw started, its agents on stdin, finds the lock already held.
    const next = spawn(process.execPath, [HOST_PATH, dir, '--handed=1'], {
      stdio: ['pipe', 'ignore', 'ignore'],
      detached: true,
    })
    next.unref()
    if (next.pid) hosts.push(next.pid)
    const open = { type: 'open', launch, cwd, env: { PATH: process.env.PATH ?? '' }, opening: '' }
    next.stdin?.end(`${JSON.stringify(open)}\n`)
    const gone = new Promise<number | null>((resolve) => next.once('exit', resolve))
    // It ends without binding, and the host holding the lock opens the agent, untold by any lane.
    expect(await gone).toBe(0)
    const log = () => readFileSync(hostPaths(dir).log, 'utf8')
    await until(() => log().includes(`opening ${launch}`))
    await until(() => existsSync(join(dir, 'a.sqlite')))
    expect(lockPid(dir)).toBe(holder)
    expect(log()).not.toContain('could not pass on')
    expect(log()).not.toContain('handed 1 agent(s) by a host that threw')
  })

  it('ends on SIGTERM and lets go of its lock and socket', async () => {
    const dir = tmp('tade-host-')
    startHost(dir)
    await until(async () => (await dial(hostPaths(dir).socket)) !== null)
    process.kill(hosts.at(-1) as number, 'SIGTERM')
    await until(() => !existsSync(hostPaths(dir).socket))
    await until(() => !existsSync(hostPaths(dir).lock))
  })
})

describe('the adapter stopping an agent its lane is not connected for', () => {
  it('ends it on the host, so it does not work on with nobody to stop it', async () => {
    const { DurableAdapter, LANE_PATH } = await import('../src/adapter.ts')
    const runDir = tmp('tade-host-adapter-')
    const adapter = new DurableAdapter({ runDir, socketDir: tmp('tade-hs-') })
    expect(LANE_PATH.endsWith('/view.ts')).toBe(true)
    const run = 'tade/stopped/agent' as never
    const spec = { run, task: 'tade/stopped', cwd: tmp('tade-host-cwd-'), prompt: '' } as never
    const launch = adapter.launchSpec(spec)
    await adapter.supervise(spec)
    const dir = join(runDir, 'durable')
    const lane = await reachHost(hostPaths(dir), { start: () => startHost(dir) })
    if (!lane) throw new Error('no host')
    const heard = viewer(lane)
    tellHost(lane, {
      type: 'open',
      launch: launch.args[1] as string,
      cwd: (spec as { cwd: string }).cwd,
      env: { PATH: process.env.PATH ?? '' },
      opening: '',
    })
    await until(() => heard.some((one) => one.type === 'settled'))
    // Its run's socket was never dialled from this env: Tade can only reach it through the host.
    await adapter.stop(run)
    await until(() => heard.some((one) => one.type === 'ended'))
    lane.destroy()
  })
})

describe('the adapter letting go of an agent whose lane had not reached the host', () => {
  it('hands it to the host, which holds it after the window has gone and says so when asked', async () => {
    const { DurableAdapter } = await import('../src/adapter.ts')
    const runDir = tmp('tade-host-handed-')
    const dir = join(runDir, 'durable')
    const adapter = new DurableAdapter({ runDir, socketDir: tmp('tade-hs-'), handOver: true })
    const run = 'tade/handed/agent' as never
    const spec = { run, task: 'tade/handed', cwd: tmp('tade-host-cwd-'), prompt: '' } as never
    await adapter.supervise(spec)
    adapter.launchSpec(spec)
    // No host yet, and none is asked: no host, no agent.
    expect(await adapter.held()).toEqual([])
    // The window closes before its lane said anything — `tade run start` — and the lane with it.
    // A host started for this test, as the lane would have started one.
    const paths = hostPaths(dir)
    const reached = await reachHost(paths, { start: () => startHost(dir) })
    reached?.destroy()
    await adapter.detach()
    await until(async () => ((await adapter.held()) ?? []).includes('tade/handed/agent'))

    // A window that opens later, supervising nothing, ends it on the host when it is stopped.
    const later = new DurableAdapter({ runDir, socketDir: tmp('tade-hs-') })
    await later.stop(run)
    await until(async () => (await later.held())?.length === 0)
  })

  it('keeps an opening no host took, and says it on the model it was for at the next start', async () => {
    const { DurableAdapter } = await import('../src/adapter.ts')
    const runDir = tmp('tade-host-untold-')
    const dir = join(runDir, 'durable')
    mkdirSync(dir, { recursive: true })
    const paths = hostPaths(dir)
    // No host can come up: one started finds the lock held by a process that is running, this one.
    writeFileSync(paths.lock, String(process.pid))
    const run = { run: 'tade/late/agent', task: 'tade/late', cwd: tmp('tade-host-cwd-') }
    const model = { provider: 'local', id: 'm' }
    const window = async (said: object) => {
      const adapter = new DurableAdapter({
        runDir,
        socketDir: tmp('tade-hs-'),
        handOver: true,
        handMs: 0,
      })
      const spec = { ...run, ...said } as never
      await adapter.supervise(spec)
      const { args, opening } = adapter.launchSpec(spec)
      return { adapter, opening, launch: readLaunch(args[1] as string) }
    }
    const first = await window({ prompt: 'do the task', model, thinking: 'low' })
    await first.adapter.detach()

    // Opened again with nothing to say, as a window brings its agents back.
    const second = await window({ prompt: '' })
    expect(await second.adapter.hasConversation(run.task, run.cwd)).toBe(true)
    expect(second.opening).toEqual(first.opening)
    expect(second.launch).toMatchObject({
      model: { provider: 'local', modelId: 'm' },
      modelGiven: true,
      thinking: 'low',
    })

    // A host there this time: it is handed the words, and they are kept no longer.
    let heard = ''
    const host = createServer((socket) => {
      socket.setEncoding('utf8')
      socket.on('data', (chunk: string) => {
        heard += chunk
      })
    })
    await new Promise<void>((resolve) => host.listen(paths.socket, resolve))
    try {
      await second.adapter.detach()
      await until(() => heard.includes('\n'))
      expect(wireLine(LaneToHost, heard.trim())).toMatchObject({ opening: first.opening?.[0] })
      const third = await window({ prompt: '' })
      expect(third.opening).toBeUndefined()
      expect(await third.adapter.hasConversation(run.task, run.cwd)).toBe(false)
      await third.adapter.detach()
    } finally {
      await new Promise((resolve) => host.close(resolve))
    }
  })

  it('hands a box’s agent nowhere: off unless asked for', async () => {
    const { DurableAdapter } = await import('../src/adapter.ts')
    const runDir = tmp('tade-host-boxed-')
    const dir = join(runDir, 'durable')
    const adapter = new DurableAdapter({ runDir, socketDir: tmp('tade-hs-') })
    const spec = { run: 'tade/b/agent', task: 'tade/b', cwd: tmp('tade-host-cwd-'), prompt: '' }
    await adapter.supervise(spec as never)
    adapter.launchSpec(spec as never)
    await adapter.detach()
    // Nothing was handed, so nothing started a host.
    expect(existsSync(hostPaths(dir).lock)).toBe(false)
  })
})
