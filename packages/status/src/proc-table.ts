import { readdir, readFile } from 'node:fs/promises'
import { arch } from 'node:os'
import { join } from 'node:path'
import { WINDOWS_HELPER, WINDOWS_HELPER_NAME } from '@tade/core'
import { problemWith, type Run, spawnProbe } from './processes.ts'

// The machine's processes, sampled once a beat and shared by everything that
// asks: which agents run (`processes.ts`), whose ports are whose (`ports.ts`)
// and, handed back to the window, what Tade is using (resources).
//
// Measured on 4 Dec 2026, a window's idle minute ran 45 `ps`: one a beat for
// agents, one every 10 s for ports and one every 5 s for resources, each
// reading all of `/proc` (≈ 900 KB and 1,100 opens on 376 processes). This is
// one sample a beat instead, and on Linux not a program at all:
//
// - **Every beat** lists `/proc` (one directory read), drops what has gone,
//   reads `stat` for each pid it had not seen, and `stat` again for the pids
//   it *follows* — the lanes, the window and everything under them, and every
//   process `pin` says to keep (agents, Tade's tool servers). A followed pid
//   whose `stat` says it is new (start time) or exec'd (name) has its command
//   line read again; one that is not followed keeps the one the last full scan
//   read.
// - **Every `FULL_MS`** it reads everything again, command lines included,
//   which is how a session started outside Tade is found: up to a minute late,
//   the price agreed for this (REREADS item 1).
//
// New pids are found by listing `/proc`, not by each followed process's
// `task/*/children`: those are per thread, a Node process has ten or more,
// and a child started from a worker thread is listed under that thread
// alone — one directory read for the machine is fewer reads and misses none.
//
// Windows has neither, so there it is one run of Tade's own program (`native/windows`).
//
// Elsewhere (macOS, a Linux without `/proc`) a sample is one `ps` with every
// column anybody reads, so it is still one a beat rather than three.
//
// Held by whoever polls (`Held`, beside the gate), like everything a look
// keeps; a one-shot look makes one, and pays one full scan.

/** One process, with every column anybody reads of it. */
export interface ProcRow {
  pid: number
  ppid: number
  pgid: number
  /** Resident memory, in bytes. */
  rss: number
  /** Percent of one core over its life, as `ps` reports `pcpu`. */
  cpu: number
  /** Its command line, arguments joined by spaces, as `ps -o args` prints it. */
  command: string
}

/** A sample: every process, and which of them were followed — read this beat. */
export interface ProcTable {
  at: number
  rows: ProcRow[]
  /** The pids read fresh this beat: the roots, the pinned and everything under either. */
  followed: ReadonlySet<number>
}

/** A sample, or why there is none (`problemWith`'s words, or why `/proc` would not read). */
export type Sampled = { table: ProcTable } | { problem: string }

export interface SampleAsk {
  /** Whose processes, and everything under them, are read fresh every beat. */
  roots: readonly number[]
  /** A process to follow wherever it is found, by its command line. */
  pin?: ((command: string) => boolean) | undefined
  now: number
}

export interface ProcessSampler {
  sample(ask: SampleAsk): Promise<Sampled>
  /** The newest sample that could be taken, or null before one. */
  latest(): ProcTable | null
}

/** How often everything is read again, command lines included. */
export const FULL_MS = 60_000

/** `ps -axo pid=,ppid=,pgid=,rss=,pcpu=,args=`: every column anybody reads, in one program. */
export const PS_ARGS = ['-axo', 'pid=,ppid=,pgid=,rss=,pcpu=,args='] as const

/** That `ps`, read. Lines that are not a process are skipped. */
export function parsePs(stdout: string): ProcRow[] {
  const rows: ProcRow[] = []
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/.exec(line)
    if (!m) continue
    rows.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      rss: Number(m[4]) * 1024,
      cpu: Number(m[5]),
      command: m[6] ?? '',
    })
  }
  return rows
}

/**
 * The Windows program's `ps`, read: `pid ppid rss cpu command`. Windows has no process groups, so
 * each is one of its own.
 */
export function parseWindowsPs(stdout: string): ProcRow[] {
  return parsePs(stdout.replace(/^(\d+) (\d+) /gm, '$1 $2 $1 '))
}

/** The pids under any of `from`, `from` included where they are there. Pure. */
export function closure(rows: Iterable<ProcRow>, from: Iterable<number>): Set<number> {
  const children = new Map<number, number[]>()
  const present = new Set<number>()
  for (const row of rows) {
    present.add(row.pid)
    const siblings = children.get(row.ppid)
    if (siblings) siblings.push(row.pid)
    else children.set(row.ppid, [row.pid])
  }
  const out = new Set<number>()
  const stack = [...from].filter((pid) => present.has(pid))
  while (stack.length > 0) {
    const pid = stack.pop() as number
    if (out.has(pid)) continue
    out.add(pid)
    for (const child of children.get(pid) ?? []) stack.push(child)
  }
  return out
}

function followedOf(rows: Iterable<ProcRow>, ask: SampleAsk): Set<number> {
  const list = [...rows]
  const pinned = ask.pin ? list.filter((row) => ask.pin?.(row.command)).map((row) => row.pid) : []
  return closure(list, [...ask.roots, ...pinned])
}

/** One `ps` a sample, or what is it on Windows: what a machine without `/proc` is given, and what tests script. */
export function psSampler(run: Run = spawnProbe, windows = false): ProcessSampler {
  let last: ProcTable | null = null
  return {
    async sample(ask) {
      const ps = windows ? await run(WINDOWS_HELPER, ['ps']) : await run('ps', PS_ARGS)
      const problem = problemWith(windows ? WINDOWS_HELPER_NAME : 'ps', ps)
      if (problem) return { problem }
      const rows = windows ? parseWindowsPs(ps.stdout) : parsePs(ps.stdout)
      last = { at: ask.now, rows, followed: followedOf(rows, ask) }
      return { table: last }
    },
    latest: () => last,
  }
}

/** What one `/proc/<pid>/stat` says, and the two things that tell a pid's process apart. */
interface Stat {
  ppid: number
  pgid: number
  /** Pages. */
  rss: number
  /** utime + stime, in clock ticks. */
  ticks: number
  /** Clock ticks after boot. */
  start: number
  /** The kernel's short name, which an exec changes. */
  comm: string
}

/** `/proc/<pid>/stat`, read: the name may hold spaces and parentheses, so it is cut at the last `)`. */
export function parseStat(text: string): Stat | null {
  const open = text.indexOf('(')
  const close = text.lastIndexOf(')')
  if (open < 0 || close < open) return null
  const f = text.slice(close + 2).split(' ')
  const n = (i: number) => Number(f[i])
  const stat = {
    ppid: n(1),
    pgid: n(2),
    ticks: n(11) + n(12),
    start: n(19),
    rss: n(21),
    comm: text.slice(open + 1, close),
  }
  return Number.isFinite(stat.ppid) && Number.isFinite(stat.start) && Number.isFinite(stat.rss)
    ? stat
    : null
}

interface Known {
  stat: Stat
  /** Null where it has not been read: a new process nobody follows, until the next full scan. */
  command: string | null
}

/**
 * Clock ticks a second. `USER_HZ` is part of Linux's ABI and 100 on every
 * architecture it runs on today; `ps` makes the same assumption when it can.
 */
const HZ = 100

/**
 * The page size, out of this process's own auxiliary vector (`AT_PAGESZ`) so
 * it needs no program: 4 KiB on x86, 16 or 64 KiB on some ARM kernels.
 */
async function pageSize(root: string): Promise<number> {
  try {
    const auxv = await readFile(join(root, 'self', 'auxv'))
    const wide = arch() !== 'ia32' && arch() !== 'arm'
    const step = wide ? 16 : 8
    for (let at = 0; at + step <= auxv.length; at += step) {
      const key = wide ? Number(auxv.readBigUInt64LE(at)) : auxv.readUInt32LE(at)
      const value = wide ? Number(auxv.readBigUInt64LE(at + 8)) : auxv.readUInt32LE(at + 4)
      if (key === 6 && value > 0) return value
      if (key === 0) break
    }
  } catch (err) {
    // A /proc without one (a test's) is a machine to assume the usual of.
    if (!goneOrNotOurs(err)) throw err
  }
  return 4096
}

/**
 * Whether a read in `/proc` failed because the process has gone since it was
 * listed, or is not ours to read: an answer about that process, never trouble
 * with the look. Anything else is thrown, and the sample says it.
 */
export function goneOrNotOurs(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException).code
  return code === 'ENOENT' || code === 'ESRCH' || code === 'EACCES' || code === 'EPERM'
}

/** Read a file, or null where the process has gone or will not let us. */
async function text(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (err) {
    if (goneOrNotOurs(err)) return null
    throw err
  }
}

/** A sample's failure in words: its code where it has one. */
function failed(root: string, err: unknown): { problem: string } {
  const code = (err as NodeJS.ErrnoException).code
  return { problem: `${root} could not be read (${code ?? String(err)})` }
}

/**
 * The sampler on a machine with `/proc`. `root` is where it is, for tests.
 * Never throws: a `/proc` that will not list is a problem, said.
 */
export function procSampler(opts: { root?: string; fullMs?: number } = {}): ProcessSampler {
  const root = opts.root ?? '/proc'
  const fullMs = opts.fullMs ?? FULL_MS
  const known = new Map<number, Known>()
  /** Every pid the last listing had, read or not: a pid not in it is new. */
  let listed = new Set<number>()
  let fullAt = Number.NEGATIVE_INFINITY
  let page: number | null = null
  let last: ProcTable | null = null

  const statOf = async (pid: number): Promise<Stat | null> => {
    const read = await text(join(root, String(pid), 'stat'))
    return read === null ? null : parseStat(read)
  }
  const commandOf = async (pid: number, stat: Stat): Promise<string> => {
    const read = await text(join(root, String(pid), 'cmdline'))
    // A kernel thread, or a process between fork and exec with nothing yet:
    // `ps` prints the name in brackets, and so does this.
    const args = read?.replace(/\0+$/, '').replaceAll('\0', ' ') ?? ''
    return args === '' ? `[${stat.comm}]` : args
  }
  /** Read a pid whole: its stat, and its command line where `withCommand` or it is new or exec'd. */
  const readOne = async (pid: number, withCommand: boolean): Promise<void> => {
    const stat = await statOf(pid)
    if (stat === null) {
      known.delete(pid)
      return
    }
    const was = known.get(pid)
    const same = was && was.stat.start === stat.start && was.stat.comm === stat.comm
    const command =
      same && was.command !== null && !withCommand ? was.command : await commandOf(pid, stat)
    known.set(pid, { stat, command })
  }

  const take = async (ask: SampleAsk): Promise<Sampled> => {
    const pids = (await readdir(root))
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .sort((a, b) => a - b)
    page ??= await pageSize(root)
    const uptime = Number((await text(join(root, 'uptime')))?.split(' ')[0])
    const now = new Set(pids)
    for (const pid of known.keys()) if (!now.has(pid)) known.delete(pid)

    if (ask.now - fullAt >= fullMs || ask.now < fullAt) {
      known.clear()
      await Promise.all(pids.map((pid) => readOne(pid, true)))
      fullAt = ask.now
    } else {
      // What is new since the last listing: its stat, so its parent is
      // known and it can be placed under something followed; its command
      // line only once it is.
      const fresh = pids.filter((pid) => !listed.has(pid))
      await Promise.all(
        fresh.map(async (pid) => {
          const stat = await statOf(pid)
          if (stat !== null) known.set(pid, { stat, command: null })
        }),
      )
      const follow = followedOf(rowsOf(known, page, uptime), ask)
      await Promise.all([...follow].map((pid) => readOne(pid, false)))
    }
    listed = now
    const rows = rowsOf(known, page, uptime)
    last = { at: ask.now, rows, followed: followedOf(rows, ask) }
    return { table: last }
  }
  return {
    // Never throws: whatever stopped the look is its problem, said.
    sample: (ask) => take(ask).catch((err: unknown) => failed(root, err)),
    latest: () => last,
  }
}

function rowsOf(known: ReadonlyMap<number, Known>, page: number, uptime: number): ProcRow[] {
  const rows: ProcRow[] = []
  for (const [pid, { stat, command }] of known) {
    const lived = uptime - stat.start / HZ
    rows.push({
      pid,
      ppid: stat.ppid,
      pgid: stat.pgid,
      rss: stat.rss * page,
      cpu: Number.isFinite(lived) && lived > 0 ? round1((stat.ticks / HZ / lived) * 100) : 0,
      // One whose command line was not read is named as `ps` names one with
      // none, in brackets, which no pin matches.
      command: command ?? `[${stat.comm}]`,
    })
  }
  return rows
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

/**
 * The sampler for this machine: `/proc` where there is one, else `ps`, or what is it on Windows. Which
 * one is decided on the first sample, by whether `/proc/self/stat` reads.
 */
export function newProcessSampler(opts: { run?: Run | undefined } = {}): ProcessSampler {
  let chosen: ProcessSampler | null = null
  return {
    async sample(ask) {
      if (chosen === null) {
        const proc =
          opts.run === undefined &&
          process.platform === 'linux' &&
          (await text('/proc/self/stat').catch((err: unknown) => {
            // Somewhere /proc is not what it seems, ps answers instead; said
            // once, as the reason this sampler runs a program.
            process.emitWarning(`status: /proc is not used: ${String(err)}`)
            return null
          })) !== null
        chosen = proc
          ? procSampler()
          : psSampler(opts.run, opts.run === undefined && process.platform === 'win32')
      }
      return chosen.sample(ask)
    },
    latest: () => chosen?.latest() ?? null,
  }
}
