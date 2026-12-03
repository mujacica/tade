import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { isLogName, keepLogs, logPath, logsDir } from '../src/logs.ts'
import { logsNamed, recordsPath } from '../src/records.ts'

// Everything a check printed, kept whole: what is on disk is what was printed,
// in order, with keys out, and no more of the disk than was said.

const none = async () => []

function read(records: string, name: string): string {
  const path = logPath(records, name)
  if (path === null) throw new Error(`${name} is not a log's name`)
  return readFileSync(path, 'utf8')
}

describe('the whole log of a check', () => {
  it('is everything it printed, in order, however it was cut into chunks', async () => {
    const records = tmp('tade-logs-')
    const logs = keepLogs(records)
    const said = Array.from({ length: 4_000 }, (_, n) => `line ${n} of the suite\n`).join('')
    for (let at = 0; at < said.length; at += 977) logs.add('tests', said.slice(at, at + 977))
    logs.add('types', 'one line, with no end')
    const [tests, types] = [logs.name('tests'), logs.name('types')]
    expect(await logs.end(none)).toEqual({ unkept: new Map(), tidying: null })
    expect(read(records, tests)).toBe(said)
    expect(read(records, types)).toBe('one line, with no end')
    expect(tests).not.toBe(types)
    expect(statSync(join(logsDir(records), tests)).mode & 0o777).toBe(0o600)
  })

  it('can be read while it is being printed', async () => {
    const records = tmp('tade-logs-')
    const logs = keepLogs(records)
    logs.add('tests', 'first line\nhalf of the sec')
    const name = logs.name('tests')
    await expect.poll(() => existsSync(join(logsDir(records), name))).toBe(true)
    await expect.poll(() => read(records, name)).toBe('first line\n')
    logs.add('tests', 'ond\n')
    await logs.end(none)
    expect(read(records, name)).toBe('first line\nhalf of the second\n')
  })

  it('takes a key out, where a chunk ends in the middle of it too', async () => {
    const records = tmp('tade-logs-')
    const logs = keepLogs(records, { home: '/Users/nobody' })
    logs.add('tests', 'token: ghp_0123456789')
    logs.add('tests', 'abcdefghij\nat /Users/nobody/app\n')
    const name = logs.name('tests')
    await logs.end(none)
    expect(read(records, name)).not.toContain('abcdefghij')
    expect(read(records, name)).toContain('at ~/app')
  })

  it('stops at its size, at a line’s end, and says so', async () => {
    const records = tmp('tade-logs-')
    const logs = keepLogs(records, { most: 100 })
    for (let n = 0; n < 40; n += 1) logs.add('tests', `line ${n}\n`)
    const name = logs.name('tests')
    await logs.end(none)
    const kept = read(records, name)
    expect(kept.startsWith('line 0\nline 1\n')).toBe(true)
    expect(kept).toContain('Tade stopped keeping this log')
    expect(kept.length).toBeLessThan(300)
  })

  it('writes a line with no end rather than holding it', async () => {
    const records = tmp('tade-logs-')
    const logs = keepLogs(records)
    logs.add('tests', 'x'.repeat(300 * 1024))
    const name = logs.name('tests')
    await expect.poll(() => existsSync(join(logsDir(records), name))).toBe(true)
    await logs.end(none)
    expect(read(records, name)).toHaveLength(300 * 1024)
  })

  it('never fails a run: a place that cannot be written keeps nothing', async () => {
    const records = join(tmp('tade-logs-'), 'a-file')
    writeFileSync(records, 'in the way')
    const logs = keepLogs(records)
    logs.add('tests', 'printed\n')
    logs.add('tests', 'and more\n')
    const said = await logs.end(async () => {
      throw new Error('cannot be read')
    })
    expect(readFileSync(records, 'utf8')).toBe('in the way')
    // And says so, for the run's own record.
    expect(said.unkept.get('tests')).toMatch(/ENOTDIR|EEXIST/)
    expect(said.tidying).toBe('cannot be read')
  })
})

describe('what is kept of them', () => {
  const put = (records: string, name: string, size: number, ageHours: number, now: number) => {
    const path = join(logsDir(records), name)
    writeFileSync(path, 'x'.repeat(size))
    utimesSync(path, new Date(now), new Date(now - ageHours * 3_600_000))
  }

  it('drops a file no run names, once it is a day old, and the oldest past the total', async () => {
    const records = tmp('tade-logs-')
    const now = Date.now()
    const first = keepLogs(records)
    first.add('tests', 'x\n')
    await first.end(none)
    put(records, 'aaaaaa-00000001.log', 10, 30, now)
    put(records, 'aaaaaa-00000002.log', 10, 2, now)
    put(records, 'bbbbbb-00000003.log', 60, 5, now)
    put(records, 'bbbbbb-00000004.log', 60, 9, now)
    writeFileSync(join(logsDir(records), 'somebody-elses.txt'), 'kept')
    const next = keepLogs(records, { all: 100, now: () => now })
    next.add('tests', 'y\n')
    await next.end(async () => ['bbbbbb-00000003.log', 'bbbbbb-00000004.log'])
    const left = readdirSync(logsDir(records))
    expect(left).not.toContain('aaaaaa-00000001.log')
    expect(left).toContain('aaaaaa-00000002.log')
    expect(left).toContain('bbbbbb-00000003.log')
    expect(left).not.toContain('bbbbbb-00000004.log')
    expect(left).toContain('somebody-elses.txt')
  })
})

describe('clearing them away by what the record names', () => {
  const NAMED = 'aaaaaa-00000001.log'
  const UNNAMED = 'aaaaaa-00000002.log'
  const line = (log: string) =>
    JSON.stringify({
      id: 'a1b2c3d:tests:here:1',
      check: 'tests',
      commit: 'a1b2c3d',
      state: 'passed',
      where: { kind: 'here', runner: 'local', host: 'mbp' },
      log,
    })

  /** Two logs two days old, and whatever record this puts beside them: what is left, and why. */
  async function cleared(write: (path: string) => void) {
    const records = tmp('tade-logs-')
    const now = Date.now()
    mkdirSync(logsDir(records))
    for (const name of [NAMED, UNNAMED]) {
      writeFileSync(join(logsDir(records), name), 'printed\n')
      const at = new Date(now - 48 * 3_600_000)
      utimesSync(join(logsDir(records), name), at, at)
    }
    write(recordsPath(records))
    const said = await keepLogs(records, { now: () => now }).end(() => logsNamed(records))
    return { left: readdirSync(logsDir(records)).sort(), why: said.tidying }
  }

  it('takes what no run names, where the record could be read', async () => {
    const got = await cleared((path) => writeFileSync(path, `${line(NAMED)}\n\n`))
    expect(got).toEqual({ left: [NAMED], why: null })
  })

  it('takes nothing where the record cannot be read, and says why', async () => {
    // A folder where the file goes is unreadable to root as well.
    const got = await cleared((path) => mkdirSync(path))
    expect(got.left).toEqual([NAMED, UNNAMED])
    expect(got.why).toMatch(/EISDIR/)
  })

  it('takes nothing where a line of it is half written', async () => {
    for (const half of [`${line(UNNAMED)}\n${line(NAMED).slice(0, -20)}`, line(NAMED), '']) {
      const got = await cleared((path) => writeFileSync(path, half))
      expect(got, half).toEqual({
        left: [NAMED, UNNAMED],
        why: 'the record of runs is half written',
      })
    }
    const cut = `${line(NAMED).slice(0, -20)}\n${line(UNNAMED)}\n`
    const got = await cleared((path) => writeFileSync(path, cut))
    expect(got).toEqual({
      left: [NAMED, UNNAMED],
      why: 'a line of the record of runs could not be read',
    })
  })

  it('takes what is old where there is no record: no run names anything', async () => {
    expect(await cleared(() => {})).toEqual({ left: [], why: null })
  })
})

describe('a log’s name', () => {
  it('is never a path', () => {
    const { name } = { name: keepLogs(tmp('tade-logs-')).name('tests') }
    expect(isLogName(name)).toBe(true)
    for (const bad of ['', '../x.log', 'a/b.log', 'checks.jsonl', `${name}/..`, `x${name}x`]) {
      expect(logPath('/r', bad), bad).toBeNull()
    }
  })
})
