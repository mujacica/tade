import { describe, expect, it } from 'vitest'
import {
  batchRunsFor,
  ConfigSchema,
  checksFor,
  checksTold,
  fullChecksOff,
  OVERRIDE_LIMIT_MS,
  overrideFor,
  overrideProblem,
  overridesFrom,
  runsBefore,
  type TadeEvent,
} from '../src/index.ts'

const NOW = Date.parse('2026-09-19T09:00:00Z')

const event = (over: Partial<TadeEvent> & { ts: string }): TadeEvent => ({
  seq: 0,
  type: 'tool_call',
  urgency: 'routine',
  task: null,
  lane: null,
  run: null,
  detail: {},
  ...over,
})

describe('when a project\u2019s checks run', () => {
  it('is the global rule, with the project\u2019s own answer over it', () => {
    const config = ConfigSchema.parse({
      checks: { before: 'push', on_red: 'tell', only: ['types'], parallel: 4, ci: false },
      projects: {
        shop: { root: '/src/shop', checks: { before: 'off' } },
        api: { root: '/src/api' },
      },
    })
    expect(config.projects.shop?.checks).toEqual({ before: 'off' })
    expect(checksFor(config, 'shop')).toEqual({ ...config.checks, before: 'off' })
    expect(checksFor(config, 'api')).toEqual(config.checks)
    expect(checksFor(config, null)).toEqual(config.checks)
  })

  it('runs before a push unless told otherwise', () => {
    const config = ConfigSchema.parse({})
    expect(runsBefore(checksFor(config, null), 'push')).toBe(true)
    expect(runsBefore(checksFor(config, null), 'commit')).toBe(false)
    expect(runsBefore({ ...checksFor(config, null), before: 'commit and push' }, 'commit')).toBe(
      true,
    )
    expect(runsBefore({ ...checksFor(config, null), before: 'off' }, 'push')).toBe(false)
  })
})

describe('overruling the rule', () => {
  const base = {
    by: 'agent' as const,
    askedFor: 'shop/refunds',
    scope: 'this task',
    task: 'shop/refunds',
    reason: 'the flaky PTY one',
  }

  it('needs a reason', () => {
    expect(overrideProblem({ ...base, reason: '  ' })).toMatch(/say why/)
    expect(overrideProblem(base)).toBeNull()
  })

  it('lets an agent overrule only its own work', () => {
    expect(overrideProblem({ ...base, scope: 'this project' })).toMatch(/its own task/)
    expect(overrideProblem({ ...base, askedFor: 'shop/other' })).toMatch(/shop\/other/)
    expect(overrideProblem({ ...base, by: 'orchestrator', scope: 'this project' })).toBeNull()
  })

  it('never lasts longer than four hours', () => {
    expect(overrideProblem({ ...base, forMs: OVERRIDE_LIMIT_MS + 1 })).toMatch(/four hours/)
    expect(overrideProblem({ ...base, forMs: OVERRIDE_LIMIT_MS })).toBeNull()
  })

  it('is read back out of the journal, not remembered', () => {
    const events = [
      event({
        ts: '2026-09-19T08:00:00Z',
        task: 'shop/refunds',
        detail: {
          tool: 'checks_override',
          caller: 'agent',
          input: { scope: 'this task', reason: 'flaky PTY timeout', hours: 1 },
        },
      }),
    ]
    const [override] = overridesFrom(events)
    expect(override).toMatchObject({
      task: 'shop/refunds',
      scope: 'this task',
      reason: 'flaky PTY timeout',
    })
    expect(overrideFor(events, { task: 'shop/refunds', project: 'shop', now: NOW })).not.toBeNull()
    // It ran out an hour ago.
    expect(
      overrideFor(events, { task: 'shop/refunds', project: 'shop', now: NOW + 3_600_000 }),
    ).toBeNull()
    // And it was never anybody else's.
    expect(overrideFor(events, { task: 'shop/other', project: 'shop', now: NOW })).toBeNull()
  })

  it('spends a "next push" on the first push after it', () => {
    const written = event({
      ts: '2026-09-19T08:00:00Z',
      task: 'shop/refunds',
      detail: { tool: 'checks_override', scope: 'next push', reason: 'CI is down', by: 'you' },
    })
    const at = { task: 'shop/refunds', project: 'shop', now: NOW }
    expect(overrideFor([written], at)).not.toBeNull()
    const pushed = event({
      ts: '2026-09-19T08:30:00Z',
      task: 'shop/refunds',
      detail: { tool: 'bash', command: 'git push origin HEAD' },
    })
    expect(overrideFor([written, pushed], at)).toBeNull()
  })

  it('takes the last one written, whatever came before it', () => {
    const first = event({
      ts: '2026-09-19T07:00:00Z',
      detail: {
        tool: 'checks_override',
        scope: 'this project',
        project: 'shop',
        reason: 'a',
        by: 'you',
      },
    })
    const second = event({
      ts: '2026-09-19T08:00:00Z',
      detail: {
        tool: 'checks_override',
        scope: 'this project',
        project: 'shop',
        reason: 'b',
        by: 'you',
      },
    })
    expect(overrideFor([first, second], { task: null, project: 'shop', now: NOW })?.reason).toBe(
      'b',
    )
  })
})

describe('what an agent is told about them', () => {
  const rule = ConfigSchema.parse({}).checks

  it('says the rule, the one command, and what a red check means', () => {
    const told = checksTold(rule, ['format', 'types', 'tests'], true)
    expect(told).toContain('`format`, `types`, `tests`')
    expect(told).toContain('checks_run before you push')
    expect(told).toContain('something to fix')
    expect(told).toContain('checks_override')
  })

  it('tells an agent where the full run is batched to commit on the hook and run the full checks once before a push', () => {
    const told = checksTold(rule, ['pre-commit', 'format', 'tests', 'related'], false, {
      related: 'related',
    })
    expect(told).toContain('`pre-commit`, `format`, `tests`, and the full run of them is batched')
    // `push`, the default, asks for no run before each commit: the hook is it.
    expect(told).toContain('Commit on the commit hook alone')
    expect(told).not.toContain('related: true')
    expect(told).toContain('do not run the full suite yourself until you push')
    // Leaving the machine is never batched.
    expect(told).toContain('Before you push, run the full checks once and have them green')
  })

  it('tells an agent to run the related checks before every commit only where checks.before names commit', () => {
    for (const before of ['commit', 'commit and push'] as const) {
      const each = ConfigSchema.parse({ checks: { before } }).checks
      const told = checksTold(each, ['pre-commit', 'format', 'tests', 'related'], false, {
        related: 'related',
      })
      expect(told).toContain(
        'Before you commit and call your work done, run checks_run with related: true',
      )
      expect(told).not.toContain('Commit on the commit hook alone')
      // A project with no related check still has the commit hook to run.
      expect(checksTold(each, ['pre-commit', 'tests'], false, { related: null })).toContain(
        'related: true — the commit hook.',
      )
    }
  })

  it('tells an agent where checks.before is off that CI is the full run, and claims no batch', () => {
    const off = ConfigSchema.parse({ checks: { before: 'off' } }).checks
    expect(batchRunsFor(off)).toBe(false)
    expect(batchRunsFor(rule)).toBe(true)
    const told = checksTold(off, ['pre-commit', 'format', 'tests', 'related'], true, {
      related: 'related',
    })
    expect(told).toContain("the full run of them is CI's: Tade runs no full checks on this machine")
    // Off names no commit, so a commit needs the hook and nothing more.
    expect(told).toContain('Commit on the commit hook alone')
    expect(told).not.toContain('related: true')
    expect(told).toContain('do not run the full suite yourself, before a push either')
    // Nothing promises a batch the window will not run, or a full run before a push.
    expect(told).not.toContain('once for every batch')
    expect(told).not.toContain('Before you push, run the full checks')
    expect(fullChecksOff('tade')).toBe(
      'The full checks are off for tade: CI runs them. Tade runs no batch on HEAD while checks.before is off.',
    )
  })

  it('tells a project that says nothing that nothing here invents a gate', () => {
    // Silence is the one thing this cannot convey: an agent told nothing reads
    // it as nothing to do. Tade reads a project's checks out of its own CI and
    // its own hook and will not make one up, so the agent is told to work out
    // what checking it means, and that its word is the only evidence there is.
    const told = checksTold(rule, [], true)
    expect(told).toContain('work out what checking it means')
    expect(told).toContain('what you ran and what it said')
    // No rule at all is still nothing to say: there is no project in hand.
    expect(checksTold(null, ['tests'], true)).toBeNull()
  })
})
