import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { failingFilesIn, readOutcome, summaryOf } from '../src/outcome.ts'
import { CUT_HEAD, keepTail, splitKept } from '../src/tail.ts'

// What `bun test` (1.3.14) printed in a scratch project, with the
// scratch directory written as /home/dev/proj and nothing else changed:
// `red` without an agent in the environment, as a batch runs it (every pass
// printed, and a recap of failures with no file at the end); `red-agent` with
// one (passes and the recap left out); `load` a file that could not be loaded;
// `green` a run that passed. The red runs hold a `(fail) (unnamed)` of each kind
// bun prints one for: an afterAll that threw, an afterAll that timed out, a
// beforeAll in a describe that timed out.
//
// slopmmelier's batch went red three times one night (b496950, ff79dba,
// 9d2d14e) with a 4,000-character tail ending in that recap, and nothing could
// be run again on its own because nothing said which file failed.

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/bun/${name}.txt`, import.meta.url), 'utf8')
const RED = fixture('red')
const AGENT = fixture('red-agent')
const LOAD = fixture('load')
const GREEN = fixture('green')

/** Every file the red run failed in, in the order bun printed them. */
const FAILED_FILES = [
  'load/throwing.test.ts',
  'load/broken.test.ts',
  'other/after.test.ts',
  'other/afterallslow.test.ts',
  'other/afterall.test.ts',
  'other/all.test.ts',
  'pkg/test/a.test.ts',
  'pkg/test/hook.test.ts',
]

/**
 * The red run as a big suite prints it: its failures mid-run, then a few
 * hundred passing files after them, then the recap — so the end alone, which
 * is all that was kept, holds no file. The passes are bun's own lines.
 */
const BIG = (() => {
  const at = RED.indexOf('\n1 tests skipped:')
  const passes = Array.from(
    { length: 250 },
    (_, i) => `other/p${i}.test.ts:\n(pass) passes number ${i} [0.03ms]\n`,
  ).join('\n')
  return `${RED.slice(0, at)}\n${passes}${RED.slice(at)}`
})()

function kept(text: string, room: number, chunk: number) {
  const tail = keepTail(room)
  for (let at = 0; at < text.length; at += chunk) tail.add(text.slice(at, at + chunk))
  return tail
}

describe('a bun test run, read back', () => {
  it('names every failure in the file whose header it was under, unnamed hooks too', () => {
    const outcome = readOutcome(RED, { places: 40 })
    expect(outcome.counts).toEqual([
      { label: 'passed', count: 100, tone: 'good' },
      { label: 'skipped', count: 1, tone: 'quiet' },
      { label: 'failed', count: 9, tone: 'bad' },
      { label: 'errors', count: 1, tone: 'quiet' },
    ])
    expect(outcome.places).toEqual([
      { path: 'load/throwing.test.ts', at: '2:75', note: 'after leak' },
      { path: 'load/broken.test.ts', at: null, note: '(unhandled error between tests)' },
      { path: 'other/after.test.ts', at: '2:53', note: 'fine itself' },
      { path: 'other/afterallslow.test.ts', at: null, note: '(unnamed)' },
      { path: 'other/afterall.test.ts', at: '2:51', note: '(unnamed)' },
      { path: 'other/all.test.ts', at: null, note: 'group > (unnamed)' },
      { path: 'pkg/test/a.test.ts', at: '4:62', note: 'adds > two and two' },
      { path: 'pkg/test/a.test.ts', at: '6:61', note: 'top level throws' },
      { path: 'pkg/test/hook.test.ts', at: null, note: 'never gets to run' },
    ])
    expect(summaryOf(RED)).toBe('100 passed · 1 skipped · 9 failed · 1 errors')
  })

  it('reads the same failures with an agent in the environment, where bun prints less', () => {
    expect(AGENT).not.toContain('(pass)')
    expect(AGENT).not.toContain('tests failed:')
    expect(readOutcome(AGENT, { places: 40 }).places).toEqual(
      readOutcome(RED, { places: 40 }).places,
    )
    expect(failingFilesIn(AGENT)).toEqual(FAILED_FILES)
  })

  it('names a file that could not be loaded', () => {
    expect(failingFilesIn(LOAD)).toEqual(['load/throwing.test.ts', 'load/broken.test.ts'])
  })

  it('reads a green run without inventing a failure', () => {
    const outcome = readOutcome(GREEN)
    expect(outcome.counts).toEqual([
      { label: 'passed', count: 12, tone: 'good' },
      { label: 'skipped', count: 1, tone: 'quiet' },
      { label: 'failed', count: 0, tone: 'bad' },
    ])
    expect(outcome.places).toEqual([])
    expect(failingFilesIn(GREEN)).toEqual([])
    expect(keepTail(4_000).failing()).toEqual({ files: [], more: 0 })
  })

  it('names no file from the recap alone, which says none', () => {
    const recap = RED.slice(RED.indexOf('9 tests failed:'))
    expect(readOutcome(recap).places).toEqual([])
    expect(failingFilesIn(recap)).toEqual([])
  })
})

describe('the tail a bun run is kept as', () => {
  it('keeps every failure with its file and what it said, though only the end fits', () => {
    // The premise: the end alone names no file.
    expect(readOutcome(BIG.slice(-4_000)).places).toEqual([])
    const tail = kept(BIG, 4_000, 512)
    const text = tail.text()
    expect(text.length).toBeLessThanOrEqual(4_000)
    expect(text.startsWith(CUT_HEAD)).toBe(true)
    expect(text.endsWith('error: script "test" exited with code 1\n')).toBe(true)
    // Every failing file is a place, read from the tail alone.
    const places = readOutcome(text, { places: 40 }).places
    expect([...new Set(places.map((one) => one.path))]).toEqual(FAILED_FILES)
    // A hook's unnamed failure is kept under the file whose hook it was.
    expect(text).toContain(
      'other/afterallslow.test.ts:\n(fail) (unnamed)\n  ^ a beforeEach/afterEach hook timed out for this test.',
    )
    expect(text).toContain('other/afterall.test.ts:\nerror: after all broke\n(fail) (unnamed)')
    // And the expectation's diff, which was printed mid-run.
    expect(text).toContain(
      'pkg/test/a.test.ts:\nerror: expect(received).toEqual(expected)\n  {\n-   "a": 5,\n+   "a": 4,',
    )
    expect(text).toContain("error: Cannot find module './nowhere.ts'")
    // The record's list of failing files is all of them, from all it printed.
    expect(tail.failing()).toEqual({ files: FAILED_FILES, more: 0 })
  })

  it('keeps the same however the output arrived', () => {
    const one = kept(BIG, 4_000, BIG.length).text()
    expect(kept(BIG, 4_000, 7).text()).toBe(one)
    expect(kept(BIG, 4_000, 4_096).text()).toBe(one)
  })

  it('names each failure short, then counts, when what they said is more than the room', () => {
    const text = kept(BIG, 1_200, 512).text()
    expect(text.length).toBeLessThanOrEqual(1_200)
    const { named } = splitKept(text)
    expect(named).toMatch(/\[and \d+ more\]/)
    // The last failure is always said: the one nearest the end.
    expect(named).toContain('pkg/test/hook.test.ts:\n(fail) never gets to run')
  })

  it('keeps an output it cannot read as its end, as before', () => {
    const output = Array.from({ length: 400 }, (_, i) => `step ${i} went somewhere`).join('\n')
    const tail = kept(output, 1_000, 300)
    expect(tail.text()).toBe(output.slice(-1_000))
    expect(tail.failing()).toEqual({ files: [], more: 0 })
  })

  it('splits a kept tail into its failures and its end, and leaves an uncut one whole', () => {
    const text = kept(BIG, 4_000, 512).text()
    const { named, end } = splitKept(text)
    expect(named?.startsWith(CUT_HEAD)).toBe(true)
    expect(`${named}\n\n${end}`).toBe(text)
    expect(splitKept(GREEN)).toEqual({ named: null, end: GREEN })
  })
})
