import { readFileSync } from 'node:fs'
import { keepTail } from '@tade/checks-core'
import { describe, expect, it } from 'vitest'
import { failingTestsIn, narrowingCommand } from '../src/batch.ts'

// slopmmelier's full checks went red three times one night with Tade saying
// "test failed without naming a test that failed, so there is nothing to run
// again on its own": its `test` check is `bun test`, which names a file once,
// as a header, and ends with a recap of `(fail)` lines that name none. Here
// bun's own output (packages/checks/core/test/fixtures/bun/red.txt), with a
// few hundred passing files after the failures, is kept the way a run keeps it
// and handed to the narrowing.

const RED = readFileSync(
  new URL('../../checks/core/test/fixtures/bun/red.txt', import.meta.url),
  'utf8',
)

const TESTS = [
  'load/throwing.test.ts',
  'load/broken.test.ts',
  'other/after.test.ts',
  'other/afterallslow.test.ts',
  'other/afterall.test.ts',
  'other/all.test.ts',
  'pkg/test/a.test.ts',
  'pkg/test/hook.test.ts',
]

const CHECKS = [
  { id: 'test', title: 'test', run: 'bun run test', alone: true, minutes: 10, required: true },
  {
    id: 'related',
    title: 'related',
    run: 'bun run test:related',
    alone: false,
    minutes: 15,
    required: false,
    related: true,
  },
]

function failedRun(output: string) {
  const kept = keepTail(4_000)
  kept.add(output)
  const failing = kept.failing()
  return {
    id: 'c:test:here:1',
    check: 'test',
    commit: 'c',
    state: 'failed' as const,
    where: { kind: 'here' as const, runner: 'local', host: 'h' },
    required: true,
    startedAt: '2026-11-29T01:00:00.000Z',
    finishedAt: '2026-11-29T01:05:00.000Z',
    code: 1,
    summary: null,
    by: 'batch',
    tail: kept.text(),
    ...(failing.files.length > 0 ? { failing } : {}),
  }
}

describe('narrowing a red bun test batch', () => {
  it('runs again the test files bun failed in, unnamed hook failures included', () => {
    const at = RED.indexOf('\n1 tests skipped:')
    const passes = Array.from(
      { length: 250 },
      (_, i) => `other/p${i}.test.ts:\n(pass) passes number ${i} [0.03ms]\n`,
    ).join('\n')
    const run = failedRun(`${RED.slice(0, at)}\n${passes}${RED.slice(at)}`)
    expect(narrowingCommand(run, CHECKS)).toEqual({
      run: `bun run test:related ${TESTS.join(' ')}`,
      files: TESTS,
    })
    // From the tail alone too, as a record with no list of its own is read.
    expect(narrowingCommand({ ...run, failing: undefined }, CHECKS)).toEqual({
      run: `bun run test:related ${TESTS.join(' ')}`,
      files: TESTS,
    })
  })

  it('reads which tests failed again at a commit out of bun’s output', () => {
    expect(failingTestsIn(RED)).toEqual(TESTS)
  })
})
