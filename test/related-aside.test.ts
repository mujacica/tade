import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  MOST_FILES,
  STANDS_ASIDE,
  standsAside,
  timeShare,
  tookFrom,
  tookFromRecord,
  tookOf,
  tookRecord,
} from '../scripts/related-aside.ts'

// When the tests a change touches are most of the suite, `pnpm test:related`
// stands aside for the full checks rather than run them under the related name
// (`scripts/related-aside.ts`).

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const tests = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => `packages/a/test/t${from + i}.test.ts`)

describe('the related tests stand aside', () => {
  it('for a file every test runs under', () => {
    const said = standsAside({
      all: 'pnpm-lock.yaml',
      related: tests(10),
      named: [],
      tests: tests(10),
    })
    expect(said).toMatch(/^pnpm-lock\.yaml is something every test runs under/)
    expect(said).toContain('the full checks judge this change')
  })

  it('for a change that reaches more than half the suite, and not for half', () => {
    const named = ['packages/core/src/index.ts']
    expect(standsAside({ all: undefined, related: tests(51), named, tests: tests(100) })).toBe(
      '51 of 100 test files are reached through what changed, more than half the suite: the related tests stand aside, and the full checks judge this change (CI runs them).',
    )
    expect(standsAside({ all: undefined, related: tests(50), named, tests: tests(100) })).toBeNull()
  })

  it('for more files than run here without a person asking, however small a share', () => {
    const named = ['packages/core/src/index.ts']
    const suite = tests(MOST_FILES * 10)
    const reach = (n: number) =>
      standsAside({ all: undefined, related: tests(n), named, tests: suite })
    expect(reach(MOST_FILES)).toBeNull()
    expect(reach(MOST_FILES + 1)).toContain(`more than the ${MOST_FILES} run here`)
  })

  it('never for the tests somebody named, which is how a red batch is narrowed', () => {
    // 80 failing tests handed back by name, and three more that read one of them.
    const failing = tests(80)
    const related = [...failing, ...tests(3, 80)]
    expect(standsAside({ all: undefined, related, named: failing, tests: tests(100) })).toBeNull()
  })

  // 849843b3: 344 of 1,091 files, and 87% of the suite's time. Here: a third
  // of the files, which took nine tenths of it.
  it('for a third of the files that took most of the suite’s time', () => {
    const suite = tests(90)
    const heavy = suite.slice(0, 30)
    const took = new Map(suite.map((test) => [test, heavy.includes(test) ? 9_000 : 500]))
    const named = ['packages/checks/core/src/read.ts']
    expect(standsAside({ all: undefined, related: heavy, named, tests: suite, took })).toBe(
      "30 of 90 test files are reached through what changed, and they took 90% of the suite's time when they last ran, more than a fifth of it: the related tests stand aside, and the full checks judge this change (CI runs them).",
    )
    // The same third, when it is the quick end, runs.
    const light = suite.slice(30, 60)
    expect(standsAside({ all: undefined, related: light, named, tests: suite, took })).toBeNull()
    // And with no record of time, the files alone decide, as they always did.
    expect(standsAside({ all: undefined, related: heavy, named, tests: suite })).toBeNull()
  })

  it('never weighs the tests somebody named, whatever they took', () => {
    const suite = tests(10)
    const took = new Map(suite.map((test, i) => [test, i === 0 ? 100_000 : 10]))
    const first = suite.slice(0, 1)
    expect(
      standsAside({ all: undefined, related: first, named: first, tests: suite, took }),
    ).toBeNull()
  })

  it('never for a suite with no tests in it', () => {
    expect(standsAside({ all: undefined, related: [], named: ['a.ts'], tests: [] })).toBeNull()
  })
})

describe('what the tests took', () => {
  it('weighs a file with no record at the mean of those with one', () => {
    const took = new Map([
      ['a', 100],
      ['b', 300],
    ])
    // c weighs 200: a, b and c are 600, and c is a third of it.
    expect(timeShare(['c'], ['a', 'b', 'c'], took)).toBeCloseTo(1 / 3)
  })

  it('is no answer where nothing is recorded, rather than nought', () => {
    expect(timeShare(['a'], ['a', 'b'], undefined)).toBeNull()
    expect(timeShare(['a'], ['a', 'b'], new Map())).toBeNull()
    expect(timeShare(['a'], ['a', 'b'], new Map([['a', 0]]))).toBeNull()
  })

  it('reads vitest’s results cache, and nothing that is not in its shape', () => {
    const cache = JSON.stringify({
      version: 1,
      projects: {
        '': {
          files: {
            'test/a.test.ts': { failed: false, duration: 1200.5 },
            'test/b.test.ts': { failed: true, duration: 'slow' },
            'test/c.test.ts': null,
          },
        },
      },
    })
    expect([...tookFrom([cache, '{ not json', 'null', '{"projects":3}'])]).toEqual([
      ['test/a.test.ts', 1200.5],
    ])
  })

  // A box is a fresh checkout and has no results cache, so the time rule
  // weighed nothing there: a change reaching the suite's heaviest tenth ran
  // 37 minutes. The committed record is what it weighs by instead.
  it('weighs by the committed record where vitest has recorded nothing here', () => {
    const suite = tests(90)
    const heavy = suite.slice(0, 30)
    const record = tookRecord(
      {
        testResults: suite.map((test) => ({
          name: join(ROOT, test),
          startTime: 1_000,
          endTime: 1_000 + (heavy.includes(test) ? 9_000 : 500),
        })),
      },
      ROOT,
    )
    const took = tookOf([], record)
    expect(standsAside({ all: undefined, related: heavy, named: [], tests: suite, took })).toMatch(
      /took 90% of the suite's time when they last ran/,
    )
    // vitest's own record here wins whole, never mixed with another machine's.
    const cache = JSON.stringify({ projects: { '': { files: { [suite[0]!]: { duration: 5 } } } } })
    expect([...tookOf([cache], record)]).toEqual([[suite[0], 5]])
    expect(tookOf([], undefined).size).toBe(0)
  })

  it('writes the record sorted, in whole milliseconds, and leaves out what was not timed', () => {
    const record = tookRecord(
      {
        testResults: [
          { name: join(ROOT, 'test/b.test.ts'), startTime: 10, endTime: 1_210.6 },
          { name: join(ROOT, 'test/a.test.ts'), startTime: 0, endTime: 40 },
          { name: join(ROOT, 'test/c.test.ts'), startTime: 5 },
          { startTime: 0, endTime: 1 },
        ],
      },
      ROOT,
    )
    expect(record).toBe('{\n  "test/a.test.ts": 40,\n  "test/b.test.ts": 1201\n}\n')
    expect([...tookFromRecord(record)]).toEqual([
      ['test/a.test.ts', 40],
      ['test/b.test.ts', 1201],
    ])
    expect(tookRecord({}, ROOT)).toBe('{}\n')
  })

  it('reads nothing out of a record not in its shape', () => {
    for (const text of [undefined, '', '{ not json', 'null', '[1]', '7']) {
      expect(tookFromRecord(text).size).toBe(0)
    }
    expect([...tookFromRecord('{"a": 3, "b": "slow", "c": -1, "d": null}')]).toEqual([['a', 3]])
  })
})

describe('pnpm test:related here', () => {
  it('stands aside for the lockfile with exit 77, its reason the last thing it says', () => {
    const ran = spawnSync(process.execPath, ['scripts/related.ts', 'pnpm-lock.yaml'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, INIT_CWD: ROOT },
      timeout: 60_000,
    })
    expect(ran.status).toBe(STANDS_ASIDE)
    const lines = ran.stdout.trim().split('\n')
    expect(lines.at(-1)).toMatch(/^pnpm-lock\.yaml is something every test runs under/)
    // Nothing ran: no vitest output at all.
    expect(ran.stdout).not.toMatch(/Test Files/)
  })

  it('is no failure before a push, where CI judges it, and says no test ran', () => {
    const ran = spawnSync(
      process.execPath,
      ['scripts/related.ts', '--before-push', 'pnpm-lock.yaml'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        env: { ...process.env, INIT_CWD: ROOT },
        timeout: 60_000,
      },
    )
    expect(ran.status).toBe(0)
    expect(ran.stdout).toContain('is something every test runs under')
    expect(ran.stdout).toContain('No test ran here')
    expect(ran.stdout).not.toMatch(/Test Files/)
  })
})
