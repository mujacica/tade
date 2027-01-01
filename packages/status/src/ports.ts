import { readdir, readFile, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { type RequiredProgram, WINDOWS_HELPER, WINDOWS_HELPER_NAME } from '@tade/core'
import { goneOrNotOurs, newProcessSampler, type ProcRow, type Sampled } from './proc-table.ts'
import { PS_PROGRAM, problemWith, type Run, spawnProbe } from './processes.ts'

// Which TCP ports each lane is listening on, derived and never assigned.
//
// Tade does not hand ports out: an agent's dev server binds whatever its
// project tells it to, and two worktrees that collide find out the way they
// would anywhere. What Tade can do is *look* — every listening TCP socket on
// the machine, and whose process holds it — and say which lane has which
// port, so a dev server is a link on the agent that started it.
//
// A lane's processes are its process group and everything descended from its
// own process: the group is what a terminal's job is, and descent catches the
// server a harness starts in a group of its own. A server that detached itself
// all the way to init is nobody's, and is not claimed for anybody.
//
// Whose process is whose is the beat's one process sample (`proc-table.ts`).
// The sockets are `/proc/net/tcp*` on Linux, read when a lane gained a process
// or once a minute (`SOCKETS_MS`), with a lane's descriptors walked only for a
// socket nobody has been placed on; elsewhere they are `lsof`, which walks
// every process's descriptors, a tenth of a second on a busy laptop. Either
// way it is asked for (`StatusOptions.ports`) rather than made on every beat by
// default, and whoever asks every beat holds the last look (`PortsHeld`), which
// stands for `PORTS_MS`: a dev server is started far less often than that.

const WINDOWS = process.platform === 'win32'

/**
 * What the look at ports runs, declared beside the run: every Mac has `lsof`
 * and `ps`, and a minimal Debian or Ubuntu box has neither, which without this
 * was a warning that one is missing and no line anywhere that installs it.
 * Optional, because a lane with no ports is all that is lost. `ps` is the one
 * agent detection declares, with this look's own reason: one row, two reasons.
 * None on Windows, which is asked with Tade's own program.
 */
export const PORTS_PROGRAMS: readonly RequiredProgram[] = WINDOWS
  ? []
  : [
      {
        command: 'lsof',
        title: 'lsof',
        why: 'finding the ports each agent’s dev server listens on',
        versionArgs: ['-v'],
        optional: true,
        install: { apt: 'lsof', dnf: 'lsof', instead: { darwin: 'macOS ships with it' } },
      },
      { ...PS_PROGRAM, why: 'telling which lane each listening process belongs to' },
    ]

/** One process, as much of it as whose-is-whose needs. */
export type ProcessRow = Pick<ProcRow, 'pid' | 'ppid' | 'pgid'>

/**
 * `lsof -F pn` over listening TCP sockets, read: each pid and the ports it
 * listens on. An address is `*:3000`, `127.0.0.1:5173` or `[::1]:5173`, so the
 * port is whatever follows the last colon; anything else is skipped.
 */
export function parseListening(stdout: string): Map<number, number[]> {
  const out = new Map<number, number[]>()
  let pid: number | null = null
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) {
      const n = Number(line.slice(1))
      pid = Number.isInteger(n) && n > 0 ? n : null
    } else if (line.startsWith('n') && pid !== null) {
      const port = Number(line.slice(line.lastIndexOf(':') + 1))
      if (!Number.isInteger(port) || port <= 0 || port > 65_535) continue
      const ports = out.get(pid) ?? []
      if (!ports.includes(port)) ports.push(port)
      out.set(pid, ports)
    }
  }
  return out
}

/** The processes that are a lane's: its group, and everything descended from it. */
export function processesOf(lane: number, rows: readonly ProcessRow[]): Set<number> {
  const own = new Set<number>([lane])
  const group = rows.find((row) => row.pid === lane)?.pgid
  if (group !== undefined) for (const row of rows) if (row.pgid === group) own.add(row.pid)
  const children = new Map<number, number[]>()
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row.pid])
  const queue = [lane]
  while (queue.length > 0) {
    for (const child of children.get(queue.pop()!) ?? []) {
      if (!own.has(child)) {
        own.add(child)
        queue.push(child)
      }
    }
  }
  return own
}

/** Each lane's listening ports, by the lane's pid, sorted. Pure. */
export function portsByLane(
  lanes: readonly number[],
  rows: readonly ProcessRow[],
  listening: ReadonlyMap<number, readonly number[]>,
): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const lane of lanes) {
    const ports = new Set<number>()
    for (const pid of processesOf(lane, rows))
      for (const port of listening.get(pid) ?? []) ports.add(port)
    out.set(
      lane,
      [...ports].sort((a, b) => a - b),
    )
  }
  return out
}

/**
 * Where the listening sockets are read from: `/proc/net/tcp*` and each lane
 * process's descriptors where there is a `/proc`, `lsof` where there is not.
 * Null asks `lsof`, which is what a scripted `run` is for.
 */
const PROC: string | null = process.platform === 'linux' ? '/proc' : null

/**
 * What each lane listens on, or a warning and no answer at all — never an
 * empty list for a look that could not be made, which would read as "nothing
 * is listening".
 *
 * Whose process is whose comes off the beat's one sample (`sampled`,
 * `proc-table.ts`); asked alone, it takes one of its own.
 */
export async function listeningPorts(
  lanes: readonly number[],
  options: {
    run?: Run
    sampled?: Sampled
    /** Where `/proc` is, or null for `lsof`; `/proc` on Linux unless a `run` is scripted. */
    proc?: string | null
    sockets?: SocketsHeld
    now?: number
    /** Whether this is a Windows, unless a `run` is scripted. */
    windows?: boolean
  } = {},
): Promise<{ ports: Map<number, number[]> | null; warnings: string[] }> {
  if (lanes.length === 0) return { ports: new Map(), warnings: [] }
  const run = options.run ?? spawnProbe
  const proc = options.proc !== undefined ? options.proc : options.run ? null : PROC
  const said = (problem: string) => ({
    ports: null,
    warnings: [`listening ports could not be looked at: ${problem}`],
  })
  const sampled =
    options.sampled ??
    (await newProcessSampler({ run: options.run }).sample({
      roots: lanes,
      now: options.now ?? Date.now(),
    }))
  if ('problem' in sampled) return said(sampled.problem)
  const rows = sampled.table.rows
  if (proc !== null) {
    const mine = new Set<number>()
    for (const lane of lanes) for (const pid of processesOf(lane, rows)) mine.add(pid)
    const found = await procListening(proc, mine, options.now ?? Date.now(), options.sockets).catch(
      (err: unknown) => ({ problem: `${proc} could not be read: ${String(err)}` }),
    )
    if ('problem' in found) return said(found.problem)
    return { ports: portsByLane(lanes, rows, found.listening), warnings: [] }
  }
  if (options.windows ?? (options.run === undefined && WINDOWS)) {
    const asked = await run(WINDOWS_HELPER, ['ports'])
    const problem = problemWith(WINDOWS_HELPER_NAME, asked)
    if (problem) return said(problem)
    return { ports: portsByLane(lanes, rows, parseListening(asked.stdout)), warnings: [] }
  }
  const lsof = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn'])
  // lsof exits 1 when nothing matched, which is an answer: nothing is listening.
  const problem =
    lsof.exitCode === 1 && lsof.stdout.trim() === '' && !lsof.timedOut && lsof.code === undefined
      ? null
      : problemWith('lsof', lsof)
  if (problem) return said(problem)
  return { ports: portsByLane(lanes, rows, parseListening(lsof.stdout)), warnings: [] }
}

/**
 * How long the sockets read from `/proc/net/tcp*` stand while no lane has a
 * process it did not have: a dev server is a new process, so a lane that
 * gained none has almost always opened nothing new to listen on, and this is
 * how late one that did is found. The tables are every socket on the machine
 * — 340 KB on this one in December 2026 — so they are read when something
 * could have changed rather than at every look.
 */
export const SOCKETS_MS = 60_000

/** What the `/proc` look keeps between looks, held with the ports (`PortsHeld`). */
export interface SocketsHeld {
  readAt: number
  /** The lanes' processes at the last look: one not among them is why the tables are read again. */
  pids: ReadonlySet<number>
  /** Each listening socket's inode, and its port. */
  listening: Map<string, number>
  /** Whose each listening socket is — a lane process's pid, or null for nobody's. */
  owners: Map<string, number | null>
}

/** `/proc/net/tcp` or `tcp6`, read: each socket in LISTEN, by inode, with its port. */
export function parseProcNet(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/)
    if (f[3] !== '0A') continue
    const port = Number.parseInt(f[1]?.split(':')[1] ?? '', 16)
    const inode = f[9]
    if (!inode || inode === '0' || !Number.isInteger(port) || port <= 0) continue
    out.set(inode, port)
  }
  return out
}

/**
 * Which of `pids` listens on what, out of `/proc`: the tables say which
 * sockets listen, and a process's descriptors say which sockets are its. The
 * descriptors are walked only for a listening socket nobody has been placed
 * on — a new one, or one whose owner has gone — because a busy lane is
 * hundreds of processes and thousands of descriptors.
 */
async function procListening(
  root: string,
  pids: ReadonlySet<number>,
  now: number,
  held: SocketsHeld | undefined,
): Promise<{ listening: Map<number, number[]> } | { problem: string }> {
  const keep: SocketsHeld = held ?? {
    readAt: Number.NEGATIVE_INFINITY,
    pids: new Set(),
    listening: new Map(),
    owners: new Map(),
  }
  const grew = [...pids].some((pid) => !keep.pids.has(pid))
  if (grew || now - keep.readAt >= SOCKETS_MS || now < keep.readAt) {
    const tables = await Promise.all(
      ['tcp', 'tcp6'].map((name) =>
        // A kernel without IPv6 has no tcp6: an answer, not a failure.
        readFile(join(root, 'net', name), 'utf8').catch((err: unknown) => {
          if (goneOrNotOurs(err)) return null
          throw err
        }),
      ),
    )
    if (tables.every((table) => table === null))
      return { problem: `${join(root, 'net', 'tcp')} could not be read` }
    keep.listening = new Map(tables.flatMap((table) => [...parseProcNet(table ?? '')]))
    keep.readAt = now
  }
  keep.pids = pids
  const unplaced = [...keep.listening.keys()].filter((inode) => {
    if (!keep.owners.has(inode)) return true
    const owner = keep.owners.get(inode)
    return owner !== null && owner !== undefined && !pids.has(owner)
  })
  if (unplaced.length > 0) {
    const found = await socketsOf(root, pids)
    for (const inode of unplaced) keep.owners.set(inode, found.get(inode) ?? null)
  }
  for (const inode of keep.owners.keys()) if (!keep.listening.has(inode)) keep.owners.delete(inode)
  const listening = new Map<number, number[]>()
  for (const [inode, owner] of keep.owners) {
    const port = keep.listening.get(inode)
    if (owner === null || owner === undefined || port === undefined) continue
    const ports = listening.get(owner) ?? []
    if (!ports.includes(port)) ports.push(port)
    listening.set(owner, ports)
  }
  return { listening }
}

/** Every socket each of `pids` holds, by inode. A process that has gone, or is not ours, holds none. */
async function socketsOf(root: string, pids: ReadonlySet<number>): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  for (const pid of pids) {
    const dir = join(root, String(pid), 'fd')
    let fds: string[]
    try {
      fds = await readdir(dir)
    } catch (err) {
      // Gone since it was sampled, or not ours: it holds nothing we can see.
      if (goneOrNotOurs(err)) continue
      throw err
    }
    const links = await Promise.all(
      fds.map((fd) =>
        // A descriptor closed between the listing and the read.
        readlink(join(dir, fd)).catch((err: unknown) => {
          if (goneOrNotOurs(err)) return ''
          throw err
        }),
      ),
    )
    for (const link of links) {
      const m = /^socket:\[(\d+)\]$/.exec(link)
      if (m?.[1] && !out.has(m[1])) out.set(m[1], pid)
    }
  }
  return out
}

/**
 * How long one look at the ports stands for whoever keeps asking: a server
 * started this second is a link within ten. A lane the look was not asked
 * about is looked at at once, so a new agent never waits on an old answer.
 */
export const PORTS_MS = 10_000

/** The last look at the ports, kept by whoever polls, as the probe gate is. */
export interface PortsHeld {
  /** What the `/proc` look keeps between looks: the sockets, and whose each is. */
  sockets?: SocketsHeld
  last: {
    at: number
    lanes: ReadonlySet<number>
    looked: Awaited<ReturnType<typeof listeningPorts>>
  } | null
}

function newSocketsHeld(): SocketsHeld {
  return {
    readAt: Number.NEGATIVE_INFINITY,
    pids: new Set(),
    listening: new Map(),
    owners: new Map(),
  }
}

export function newPortsHeld(): PortsHeld {
  return { last: null }
}

/**
 * `listeningPorts`, answered from the last look while it stands. A look that
 * could not be made stands too: asking again every beat would be two spawns
 * a beat to be told the same thing, `lsof` still not installed.
 */
export async function portsFor(
  lanes: readonly number[],
  now: number,
  held: PortsHeld | undefined,
  options: { run?: Run; sampled?: Sampled; proc?: string | null } = {},
): Promise<Awaited<ReturnType<typeof listeningPorts>>> {
  const last = held?.last
  if (last && now - last.at < PORTS_MS && lanes.every((lane) => last.lanes.has(lane)))
    return last.looked
  if (held && !held.sockets) held.sockets = newSocketsHeld()
  const looked = await listeningPorts(lanes, {
    ...options,
    now,
    ...(held?.sockets ? { sockets: held.sockets } : {}),
  })
  if (held) held.last = { at: now, lanes: new Set(lanes), looked }
  return looked
}
