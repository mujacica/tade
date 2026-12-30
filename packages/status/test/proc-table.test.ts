import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  closure,
  FULL_MS,
  parsePs,
  parseStat,
  procSampler,
  psSampler,
  type Sampled,
} from '../src/proc-table.ts'
import type { Ran } from '../src/processes.ts'

// The one process sample a look takes, and what it reads to take it.
//
// A fake `/proc` for what is read when — every file is one the test wrote, so
// a file the sampler should not have read again can be changed under it and
// the old answer seen — and the real one for whether it finds a child at all.

const NOW = Date.parse('2026-12-04T12:00:00Z')

/** A `/proc/<pid>/stat` line: the fields the sampler reads in their places, the rest nought. */
function statLine(pid: number, o: { comm: string; ppid: number; start?: number; rss?: number }) {
  const f = Array.from({ length: 50 }, () => '0')
  f[0] = 'S'
  f[1] = String(o.ppid)
  f[2] = String(pid)
  f[11] = '150' // utime
  f[12] = '50' // stime
  f[19] = String(o.start ?? 1000)
  f[21] = String(o.rss ?? 10)
  return `${pid} (${o.comm}) ${f.join(' ')}\n`
}

function fakeProc() {
  const root = tmp('tade-proc-')
  writeFileSync(join(root, 'uptime'), '110.00 200.00\n')
  const put = (
    pid: number,
    o: { comm: string; ppid: number; args?: string; start?: number; rss?: number },
  ) => {
    mkdirSync(join(root, String(pid)), { recursive: true })
    writeFileSync(join(root, String(pid), 'stat'), statLine(pid, o))
    writeFileSync(
      join(root, String(pid), 'cmdline'),
      `${(o.args ?? o.comm).split(' ').join('\0')}\0`,
    )
  }
  const drop = (pid: number) => rmSync(join(root, String(pid)), { recursive: true, force: true })
  return { root, put, drop }
}

const rowsOf = (sampled: Sampled) => {
  if ('problem' in sampled) throw new Error(sampled.problem)
  return sampled.table
}

describe('reading a process', () => {
  it('cuts the name at the last parenthesis, whatever is in it', () => {
    const line = statLine(7, { comm: 'a (b) c', ppid: 3 })
    expect(parseStat(line)).toMatchObject({ comm: 'a (b) c', ppid: 3, pgid: 7, ticks: 200 })
    expect(parseStat('garbage')).toBeNull()
  })

  it('reads the one ps a look runs, every column, and skips what is not a process', () => {
    expect(parsePs('  10  1 10  2048  1.5 /bin/zsh -l\nnot a line\n')).toEqual([
      { pid: 10, ppid: 1, pgid: 10, rss: 2048 * 1024, cpu: 1.5, command: '/bin/zsh -l' },
    ])
  })

  it('follows a root and everything under it, and nothing it was not asked about', () => {
    const rows = [
      { pid: 1, ppid: 0 },
      { pid: 10, ppid: 1 },
      { pid: 11, ppid: 10 },
      { pid: 12, ppid: 11 },
      { pid: 20, ppid: 1 },
    ].map((one) => ({ ...one, pgid: one.pid, rss: 0, cpu: 0, command: '' }))
    expect([...closure(rows, [10, 99])].sort()).toEqual([10, 11, 12])
  })
})

describe('the sample, on a /proc', () => {
  it('reads everything on the first sample, as ps would print it', async () => {
    const proc = fakeProc()
    proc.put(1, { comm: 'init', ppid: 0 })
    proc.put(10, { comm: 'zsh', ppid: 1, args: '/bin/zsh -l', rss: 3 })
    proc.put(11, { comm: 'kworker', ppid: 1, args: '' })
    const table = rowsOf(await procSampler({ root: proc.root }).sample({ roots: [10], now: NOW }))
    expect(table.rows.find((row) => row.pid === 10)).toEqual({
      pid: 10,
      ppid: 1,
      pgid: 10,
      rss: 3 * 4096,
      // 2 s of processor over the 100 s since it started at 10 s.
      cpu: 2,
      command: '/bin/zsh -l',
    })
    // A kernel thread has no command line, and is named the way ps names one.
    expect(table.rows.find((row) => row.pid === 11)?.command).toBe('[kworker]')
    expect([...table.followed]).toEqual([10])
  })

  it('between full scans reads only what it follows, and what is new', async () => {
    const proc = fakeProc()
    proc.put(1, { comm: 'init', ppid: 0 })
    proc.put(10, { comm: 'tmux', ppid: 1, args: 'tmux lane' })
    proc.put(20, { comm: 'other', ppid: 1, args: 'other thing' })
    const sampler = procSampler({ root: proc.root })
    await sampler.sample({ roots: [10], now: NOW })

    // Somebody else's process changes its memory, which nobody reads until
    // the next full scan; the lane's does, and is read at once.
    proc.put(20, { comm: 'other', ppid: 1, args: 'other thing', rss: 99 })
    proc.put(10, { comm: 'tmux', ppid: 1, args: 'tmux lane', rss: 50 })
    // A child of the lane, and one of somebody else's.
    proc.put(30, { comm: 'vite', ppid: 10, args: 'node vite --port 5173' })
    proc.put(40, { comm: 'claude', ppid: 20, args: 'claude --resume' })
    const next = rowsOf(await sampler.sample({ roots: [10], now: NOW + 2_000 }))
    const row = (pid: number) => next.rows.find((one) => one.pid === pid)
    expect(row(10)?.rss).toBe(50 * 4096)
    expect(row(20)?.rss).toBe(10 * 4096)
    expect(row(30)).toMatchObject({ ppid: 10, command: 'node vite --port 5173' })
    // Placed, but its command line is the full scan's to read.
    expect(row(40)).toMatchObject({ ppid: 20, command: '[claude]' })
    expect([...next.followed].sort()).toEqual([10, 30])

    // A minute on, everything is read again: the outside agent is found.
    const full = rowsOf(await sampler.sample({ roots: [10], now: NOW + FULL_MS }))
    expect(full.rows.find((one) => one.pid === 40)?.command).toBe('claude --resume')
    expect(full.rows.find((one) => one.pid === 20)?.rss).toBe(99 * 4096)
  })

  it('follows what it is told to pin wherever it is, and whatever it starts', async () => {
    const proc = fakeProc()
    proc.put(1, { comm: 'init', ppid: 0 })
    proc.put(50, { comm: 'claude', ppid: 1, args: 'claude' })
    const sampler = procSampler({ root: proc.root })
    const pin = (command: string) => command === 'claude'
    await sampler.sample({ roots: [], pin, now: NOW })
    proc.put(51, {
      comm: 'node',
      ppid: 50,
      args: 'node /opt/tade/packages/harnesses/claude/src/mcp.ts',
    })
    const next = rowsOf(await sampler.sample({ roots: [], pin, now: NOW + 2_000 }))
    expect([...next.followed].sort()).toEqual([50, 51])
    expect(next.rows.find((one) => one.pid === 51)?.command).toMatch(/mcp\.ts$/)
  })

  it('lets go of what has gone, and reads a pid that came back as a new process', async () => {
    const proc = fakeProc()
    proc.put(1, { comm: 'init', ppid: 0 })
    proc.put(10, { comm: 'sh', ppid: 1, args: 'sh lane' })
    proc.put(11, { comm: 'sleep', ppid: 10, args: 'sleep 9' })
    const sampler = procSampler({ root: proc.root })
    await sampler.sample({ roots: [10], now: NOW })
    proc.drop(11)
    const after = rowsOf(await sampler.sample({ roots: [10], now: NOW + 2_000 }))
    expect(after.rows.map((row) => row.pid)).not.toContain(11)
    // The same pid, another process: told apart by when it started.
    proc.put(11, { comm: 'sleep', ppid: 10, args: 'sleep 9' })
    await sampler.sample({ roots: [10], now: NOW + 4_000 })
    proc.put(11, { comm: 'sleep', ppid: 10, args: 'sleep 7', start: 5000 })
    const reused = rowsOf(await sampler.sample({ roots: [10], now: NOW + 6_000 }))
    expect(reused.rows.find((row) => row.pid === 11)?.command).toBe('sleep 7')
    // And one that exec'd something else: told apart by its name.
    proc.put(10, { comm: 'node', ppid: 1, args: 'node server.js' })
    const execd = rowsOf(await sampler.sample({ roots: [10], now: NOW + 8_000 }))
    expect(execd.rows.find((row) => row.pid === 10)?.command).toBe('node server.js')
  })

  it('counts memory in the machine’s own pages, where its auxiliary vector says their size', async () => {
    const proc = fakeProc()
    proc.put(10, { comm: 'zsh', ppid: 1, rss: 3 })
    const wide = process.arch !== 'ia32' && process.arch !== 'arm'
    const word = wide ? 8 : 4
    // AT_HWCAP (16) first, then AT_PAGESZ (6), then AT_NULL: a 16 KiB kernel's.
    const words = [16, 1, 6, 16_384, 0, 0]
    const auxv = Buffer.alloc(words.length * word)
    words.forEach((one, i) => {
      if (wide) auxv.writeBigUInt64LE(BigInt(one), i * word)
      else auxv.writeUInt32LE(one, i * word)
    })
    mkdirSync(join(proc.root, 'self'))
    writeFileSync(join(proc.root, 'self', 'auxv'), auxv)
    const table = rowsOf(await procSampler({ root: proc.root }).sample({ roots: [10], now: NOW }))
    expect(table.rows.find((row) => row.pid === 10)?.rss).toBe(3 * 16_384)
  })

  it('leaves out a process that went after it was listed, and says a read that failed', async () => {
    const proc = fakeProc()
    proc.put(10, { comm: 'zsh', ppid: 1 })
    proc.put(11, { comm: 'gone', ppid: 10 })
    // Listed, and its stat already gone: what a process ending mid-look is.
    rmSync(join(proc.root, '11', 'stat'))
    const sampler = procSampler({ root: proc.root })
    const table = rowsOf(await sampler.sample({ roots: [10], now: NOW }))
    expect(table.rows.map((row) => row.pid)).toEqual([10])
    // Any other failure is the look's, never a process that is not there.
    mkdirSync(join(proc.root, '11', 'stat'))
    const failed = await sampler.sample({ roots: [10], now: NOW + FULL_MS })
    expect(failed).toEqual({ problem: `${proc.root} could not be read (EISDIR)` })
  })

  it('says a /proc that will not list rather than answering with nothing', async () => {
    const sampled = await procSampler({ root: '/nonexistent/proc' }).sample({ roots: [], now: NOW })
    expect(sampled).toEqual({ problem: '/nonexistent/proc could not be read (ENOENT)' })
  })
})

describe('the sample, by ps', () => {
  const answered = (stdout: string): Ran => ({ stdout, stderr: '', exitCode: 0, timedOut: false })

  it('is one ps a sample, and says which of three things went wrong', async () => {
    let runs = 0
    const sampler = psSampler(async () => {
      runs++
      return answered('  10 1 10 4 0.0 sh\n  11 10 10 4 0.0 vite\n')
    })
    const table = rowsOf(await sampler.sample({ roots: [10], now: NOW }))
    expect(runs).toBe(1)
    expect([...table.followed].sort()).toEqual([10, 11])
    const late = await psSampler(async () => ({ ...answered(''), timedOut: true })).sample({
      roots: [],
      now: NOW,
    })
    expect(late).toEqual({
      problem: 'ps took longer than 10s, which is a busy machine rather than a broken one',
    })
  })
})

describe.skipIf(process.platform !== 'linux')('the sample, on this machine', () => {
  let child: ChildProcess | null = null
  afterEach(() => {
    child?.kill('SIGKILL')
    child = null
  })

  it('finds a process started under one it follows between full scans, and agrees with ps', async () => {
    const sampler = procSampler()
    await sampler.sample({ roots: [process.pid], now: NOW })
    child = spawn('sleep', ['30'], { stdio: 'ignore' })
    await new Promise((done) => child?.once('spawn', done))
    const table = rowsOf(await sampler.sample({ roots: [process.pid], now: NOW + 2_000 }))
    const found = table.rows.find((row) => row.pid === child?.pid)
    expect(found).toMatchObject({ ppid: process.pid, command: 'sleep 30' })
    expect(table.followed.has(child.pid ?? -1)).toBe(true)
    const self = table.rows.find((row) => row.pid === process.pid)
    // Resident memory within a factor of two of what Node says of itself.
    expect(self?.rss).toBeGreaterThan(process.memoryUsage.rss() / 2)
    expect(self?.rss).toBeLessThan(process.memoryUsage.rss() * 2)
  })
})
