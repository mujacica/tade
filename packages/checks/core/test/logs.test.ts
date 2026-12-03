import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { isLogName, keepLogs, logPath, logsDir } from '../src/logs.ts'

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

describe('a log’s name', () => {
  it('is never a path', () => {
    const { name } = { name: keepLogs(tmp('tade-logs-')).name('tests') }
    expect(isLogName(name)).toBe(true)
    for (const bad of ['', '../x.log', 'a/b.log', 'checks.jsonl', `${name}/..`, `x${name}x`]) {
      expect(logPath('/r', bad), bad).toBeNull()
    }
  })
})
