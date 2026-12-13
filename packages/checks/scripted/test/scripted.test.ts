import type { Check, RunContext } from '@tade/checks-core'
import { testRunner } from '@tade/checks-core/conformance'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { makeScriptedRunner } from '../src/index.ts'

const check = (id: string, over: Partial<Check> = {}): Check => ({
  id,
  title: id,
  run: `echo ${id}`,
  alone: false,
  minutes: 1,
  required: true,
  ...over,
})

const CHECKS = {
  passes: check('passes'),
  fails: check('fails'),
  slow: check('slow', { minutes: 0.001 }),
  alone: check('alone', { alone: true }),
  lingers: check('lingers'),
}

testRunner(
  'scripted',
  () =>
    makeScriptedRunner({
      answers: {
        fails: { state: 'failed', tail: '8 failed', summary: '8 failed', code: 1 },
        slow: { ms: 5_000 },
        alone: { ms: 40 },
        lingers: { ms: 5_000 },
      },
      plan: [check('types'), check('tests', { needs: ['types'] })],
    }),
  {
    project: () => ({ name: 'demo', root: tmp('tade-scripted-') }),
    checks: CHECKS,
    missing: () => ({
      runner: makeScriptedRunner({ problem: 'install the thing and try again' }),
      project: { name: 'demo', root: tmp('tade-scripted-') },
    }),
  },
)

describe('a runner that answers from a table', () => {
  it('hands back the plan it was given, in the order needs imply', async () => {
    const runner = makeScriptedRunner({ plan: [check('types'), check('tests')] })
    const plan = await runner.plan(
      { name: 'demo', root: tmp('tade-scripted-') },
      { commit: 'abc', changed: [] },
    )
    expect(plan.map((one) => one.id)).toEqual(['types', 'tests'])
  })
})

describe('what a check needs', () => {
  const ctx = (seen: string[]): RunContext => ({
    commit: 'abc1234def',
    by: 'test',
    signal: new AbortController().signal,
    onRun: (run) => {
      seen.push(`${run.check} ${run.state}`)
    },
    onOutput: () => {},
  })

  it('waits for a need with room beside it, and skips what it failed', async () => {
    const runner = makeScriptedRunner({
      parallel: 2,
      answers: { types: { state: 'failed', ms: 20 } },
    })
    const seen: string[] = []
    const runs = await runner.run(
      { name: 'demo', root: tmp('tade-scripted-') },
      [check('types'), check('tests', { needs: ['types'] })],
      ctx(seen),
    )
    expect(runs.map((run) => [run.check, run.state])).toEqual([
      ['types', 'failed'],
      ['tests', 'skipped'],
    ])
    expect(runs[1]?.summary).toContain('types')
    expect(seen).not.toContain('tests running')
  })

  it('runs what it needs first, then it, when the need passed', async () => {
    const runner = makeScriptedRunner({ parallel: 2, answers: { types: { ms: 20 } } })
    const seen: string[] = []
    await runner.run(
      { name: 'demo', root: tmp('tade-scripted-') },
      [check('types'), check('tests', { needs: ['types'] })],
      ctx(seen),
    )
    expect(seen.filter((line) => !line.endsWith('queued'))).toEqual([
      'types running',
      'types passed',
      'tests running',
      'tests passed',
    ])
  })
})
