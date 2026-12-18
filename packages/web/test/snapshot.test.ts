import { IDLE_REASON, type PlanStanding } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { deltaBetween } from '../src/delta.ts'
import { BUDGET, type Budget, pageOf, textOf } from '../src/page.ts'
import { reasonOf, snapshotOf, wantsYou } from '../src/snapshot.ts'
import { finding, input, NOW, note, plan, project, queued, reach, task } from './fixtures.ts'

const budget = (over: Partial<Budget> = {}): Budget => ({ ...BUDGET, ...over })

describe('the projection', () => {
  it('is of the moment it was handed, and of the server’s own lifetime', () => {
    const snapshot = snapshotOf(input({ reach: reach() }), NOW)
    expect(snapshot.fresh.at).toBe('2026-10-08T14:30:00.000Z')
    expect(snapshot.fresh.epoch).toBe('7f3a9c21-0000-4000-8000-000000000000')
    expect(snapshot.fresh.rev).toBe(12)
    // **Status's own sentences, with anything shaped like a path taken out
    // of them.** A warning is the one metadata field this package does not
    // write — `collectStatus` composes `<project>: <its root>: <what git
    // said>` — so the projection's claim that it adds no path of its own is
    // kept here rather than inherited (`withoutPaths`, `fields.ts`). A
    // repository-relative name is not a path and stays.
    expect(snapshot.fresh.warnings).toEqual([
      'tmux is not installed, so no lane could be looked at',
      'sentry: …: fatal: not a git repository (or any of the parent directories): .git',
      '…: could not compare with main',
      'sentry/gone: no worktree of its own any more; its files are in …',
      '…: could not be read',
    ])
  })

  it('says how many more could not be read rather than carrying all of them', () => {
    // The freshness rides on every frame, so this is the one collection whose
    // budget is about what a connected phone pays for ever rather than about
    // what fits on a screen.
    const many = Array.from({ length: 25 }, (_, n) => `project-${n}: could not be read`)
    const snapshot = snapshotOf(input({ reach: reach(), warnings: many }), NOW)
    expect(snapshot.fresh.warnings).toHaveLength(10)
    expect(snapshot.fresh.warnings[8]).toBe('project-8: could not be read')
    expect(snapshot.fresh.warnings.at(-1)).toBe('and 16 more things could not be read')
  })

  it('says which device it is for', () => {
    const snapshot = snapshotOf(input({ reach: reach() }), NOW)
    expect(snapshot.you).toEqual({
      device: 'dev_7f3a9c21',
      // The conversation as it stands, and `mine` **false**: the collections
      // are built once for everybody and whoever knows this device's scopes
      // raises it (`inputFor`).
      talk: {
        rev: 'b0',
        busy: false,
        whose: null,
        since: null,
        mine: true,
        earlier: false,
        model: null,
      },
    })
  })

  it('carries `deriveState`’s clause as it was written', () => {
    expect(reasonOf({ kind: 'clause', said: 'turn ended with 3 uncommitted files' })).toBe(
      'turn ended with 3 uncommitted files',
    )
  })

  it('writes the approval clause the way `deriveState` writes it', () => {
    expect(reasonOf({ kind: 'approval', tool: 'Bash', also: 0 })).toBe('wants approval: Bash')
    expect(reasonOf({ kind: 'approval', tool: 'Write', also: 2 })).toBe(
      'wants approval: Write (+2 more)',
    )
  })

  it('derives no flag of its own: wants-you is the window’s mark', () => {
    // The window's rule (`markOf`) decided, and the row carries its answer: a
    // decision waiting is *wants you*; an agent idle at its prompt, work in
    // review and work already finished are not.
    const marks = ['working', 'idle', 'needs-you', 'failed', 'done', 'stopped', 'parked'] as const
    expect(marks.filter((mark) => wantsYou({ mark }))).toEqual(['needs-you'])
    const done = snapshotOf(
      input({
        tasks: [
          task({ state: 'blocked', reason: { kind: 'clause', said: IDLE_REASON }, finished: true }),
        ],
      }),
      NOW,
    ).tasks[0]
    expect(done?.mark).toBe('done')
    expect(done?.wantsYou).toBe(false)
  })

  it('splits a task’s name out of its id, so a phone need not', () => {
    const snapshot = snapshotOf(input({ reach: reach() }), NOW)
    expect(snapshot.tasks.map((one) => one.name)).toContain('away-projection')
  })

  it('sorts every collection by its own stable id', () => {
    const snapshot = snapshotOf(input({ reach: reach() }), NOW)
    expect(snapshot.tasks.map((one) => one.id)).toEqual([
      'sentry/away-projection',
      'sentry/blocked',
      'sentry/pasted',
      'tade/window',
    ])
    expect(snapshot.projects.map((one) => one.name)).toEqual(['sentry', 'tade'])
  })

  it('counts each project’s tasks, and how many of them are here', () => {
    const snapshot = snapshotOf(input({ reach: reach() }), NOW)
    const sentry = snapshot.projects.find((one) => one.name === 'sentry')
    // `queued` is what its queue holds: the fixture's one queued item.
    expect(sentry?.counts).toEqual({ tasks: 3, shown: 3, wantsYou: 1, working: 2, queued: 1 })
  })

  it('counts what a project’s queue holds as its queued work, parked included', () => {
    // Parked queued work is `parked` to `deriveState` but still in its queue,
    // which is how a closed project's is counted (every task file with
    // `start`).
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        tasks: [
          task({ id: 'sentry/next', state: 'queued' }),
          task({ id: 'sentry/held', state: 'parked' }),
        ],
        queue: [
          queued({ task: 'sentry/next', state: { kind: 'ready' }, waitsOn: [] }),
          queued({
            task: 'sentry/held',
            state: { kind: 'paused', all: false, parked: true },
            waitsOn: [],
          }),
          queued({ task: 'tade/other', project: 'tade', state: { kind: 'ready' }, waitsOn: [] }),
        ],
      }),
      NOW,
    )
    const counts = (name: string) => snapshot.projects.find((one) => one.name === name)?.counts
    expect(counts('sentry')?.queued).toBe(2)
    expect(counts('tade')?.queued).toBe(1)
  })

  it('turns a scheduled queue hold into a moment, not a duration', () => {
    const at = Date.parse('2026-10-09T09:00:00.000Z')
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        queue: [
          {
            task: 'sentry/later',
            project: 'sentry',
            state: { kind: 'scheduled', at },
            order: 3,
            waitsOn: [],
          },
        ],
      }),
      NOW,
    )
    expect(snapshot.queue[0]?.state).toEqual({ kind: 'scheduled', at: '2026-10-09T09:00:00.000Z' })
    expect(snapshot.queue[0]?.order).toBe(3)
  })

  it('counts the files a collision is about and never names them', () => {
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        queue: [
          {
            task: 'sentry/later',
            project: 'sentry',
            state: {
              kind: 'held',
              on: null,
              because: 'work going on now has changed 3 of the files it is planned to change',
              changed: 3,
              by: ['sentry/away-projection'],
            },
            order: null,
            waitsOn: [],
          },
        ],
      }),
      NOW,
    )
    const state = snapshot.queue[0]?.state
    expect(state?.kind).toBe('held')
    expect(state && 'changed' in state ? state.changed : null).toBe(3)
  })

  it('sorts findings by their key and plans by harness and account', () => {
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        findings: [
          finding({ key: 'sentry/b:swallowed_error' }),
          finding({ key: 'sentry/a:path_traversal' }),
        ],
        plans: [
          plan({ harness: 'pi', account: null }),
          plan({ harness: 'claude-code', account: 'work@example.invalid' }),
        ],
      }),
      NOW,
    )
    expect(snapshot.findings.map((one) => one.key)).toEqual([
      'sentry/a:path_traversal',
      'sentry/b:swallowed_error',
    ])
    expect(snapshot.plans.map((one) => one.id)).toEqual(['claude-code/0', 'pi/0'])
  })

  it('chooses the newest notes when it cannot carry them all', () => {
    const many = Array.from({ length: 5 }, (_, n) =>
      note({ at: `2026-10-0${n + 1}T00:00:00.000Z`, text: `note ${n}` }),
    )
    const snapshot = snapshotOf(
      input({ reach: reach(), notes: many }),
      NOW,
      {},
      budget({ notes: 2 }),
    )
    expect(snapshot.notes.map((one) => one.text?.words)).toEqual(['note 3', 'note 4'])
    expect(snapshot.pages.notes.omitted).toBe(3)
  })

  it('says a queue pause and a park apart, being two holds and one answer', () => {
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        queue: [
          {
            task: 'sentry/a-parked',
            project: 'sentry',
            state: { kind: 'paused', all: false, parked: true },
            order: null,
            waitsOn: [],
          },
          {
            task: 'sentry/b-paused',
            project: 'sentry',
            state: { kind: 'paused', all: true, parked: false },
            order: null,
            waitsOn: [],
          },
        ],
      }),
      NOW,
    )
    expect(snapshot.queue.map((one) => one.state)).toEqual([
      { kind: 'paused', all: false, parked: true },
      { kind: 'paused', all: true, parked: false },
    ])
  })

  it('leaves a cursor on a cut findings list, so the rest can be asked for', () => {
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        findings: [finding({ key: 'sentry/a' }), finding({ key: 'sentry/b' })],
      }),
      NOW,
      {},
      budget({ findings: 1, plans: 1 }),
    )
    expect(snapshot.findings.map((one) => one.key)).toEqual(['sentry/a'])
    expect(snapshot.pages.findings.next).toBe('sentry/a')
  })

  it('sends only the findings with no verdict as rows, and counts the settled ones per question', () => {
    const decided = (was: 'confirmed' | 'false positive') => ({
      was,
      at: '2026-10-08T15:00:00.000Z',
    })
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        findings: [
          finding({ key: 'sentry/a:missing_test', question: 'missing_test' }),
          finding({
            key: 'sentry/b:missing_test',
            question: 'missing_test',
            verdict: decided('confirmed'),
          }),
          finding({
            key: 'sentry/c:missing_test',
            question: 'missing_test',
            verdict: decided('false positive'),
          }),
          finding({
            key: 'sentry/d:missing_test',
            question: 'missing_test',
            verdict: decided('false positive'),
          }),
          finding({ key: 'sentry/e:path_traversal', verdict: decided('confirmed') }),
        ],
      }),
      NOW,
    )
    expect(snapshot.findings.map((one) => one.key)).toEqual(['sentry/a:missing_test'])
    expect(snapshot.settled).toEqual([
      { question: 'missing_test', confirmed: 1, falsePositive: 2 },
      { question: 'path_traversal', confirmed: 1, falsePositive: 0 },
    ])
    // Every one is accounted for: a row, or a count an older receiver says was not sent.
    expect(snapshot.pages.findings).toMatchObject({ total: 5, omitted: 4, next: null })
  })

  it('says a plan window has no reset time rather than placing it at the epoch', () => {
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        plans: [
          {
            harness: 'pi',
            account: null,
            pays: 'plan',
            windows: [{ label: '7d', used: 10, resetsAt: 0 }],
            at: null,
            cannotTell: null,
          },
        ],
      }),
      NOW,
    )
    expect(snapshot.plans[0]?.windows[0]?.resetsAt).toBeNull()
    expect(snapshot.plans[0]?.at).toBeNull()
    expect(snapshot.plans[0]?.id).toBe('pi/0')
  })

  it('says a remembered reading and a window that started over, and takes both back in a delta', () => {
    const recalled = plan({
      remembered: true,
      reset: [{ label: '7d', resetAt: NOW - 2 * 3_600_000 }],
    })
    const was = snapshotOf(input({ reach: reach(), plans: [recalled] }), NOW)
    expect(was.plans[0]).toMatchObject({
      remembered: true,
      reset: [{ label: '7d', resetAt: new Date(NOW - 2 * 3_600_000).toISOString() }],
    })
    // A fresh reading says false and nothing reset, rather than leaving the
    // keys out: a delta never sends a key that went away, and a page would
    // keep drawing the old reading as remembered.
    const is = snapshotOf(input({ reach: reach(), plans: [plan()] }), NOW)
    expect(is.plans[0]).toMatchObject({ remembered: false, reset: [] })
    expect(deltaBetween(was, is)?.set.plans?.[is.plans[0]?.id ?? '']).toEqual({
      remembered: false,
      reset: [],
    })
  })

  it('says who runs as a sign-in, as the window says it', () => {
    const uses = (over: Partial<PlanStanding> = {}) =>
      snapshotOf(input({ reach: reach(), plans: [plan(over)] }), NOW, {}).plans[0]?.uses
    expect(uses()).toEqual({
      newAgents: true,
      projects: ['sentry', 'tade'],
      notShown: 0,
    })
    // Nobody said: null, never nobody.
    expect(uses({ uses: undefined })).toBeNull()
    expect(uses({ uses: { newAgents: false, projects: [] } })).toEqual({
      newAgents: false,
      projects: [],
      notShown: 0,
    }) // The orchestrator's sign-in says so; nobody else's says anything about it.
    expect(uses({ uses: { newAgents: false, projects: [], orchestrator: true } })).toEqual({
      newAgents: false,
      projects: [],
      notShown: 0,
      orchestrator: true,
    })
  })

  it('counts the projects past the budget rather than cutting them in silence', () => {
    const names = ['a', 'b', 'c']
    const snapshot = snapshotOf(
      input({
        reach: reach(),
        plans: [plan({ uses: { newAgents: false, projects: names } })],
      }),
      NOW,
      {},
      budget({ projects: 2 }),
    )
    expect(snapshot.plans[0]?.uses).toEqual({ newAgents: false, projects: ['a', 'b'], notShown: 1 })
  })
})

describe('the budget', () => {
  it('counts what it left out instead of going quiet about it', () => {
    const many = Array.from({ length: 9 }, (_, n) =>
      task({ id: `sentry/t${n}`, project: 'sentry' }),
    )
    const snapshot = snapshotOf(
      input({ reach: reach(), tasks: many, projects: [project()] }),
      NOW,
      {},
      budget({ tasks: 4, tasksPerProject: 9 }),
    )
    expect(snapshot.tasks).toHaveLength(4)
    expect(snapshot.pages.tasks).toEqual({
      total: 9,
      omitted: 5,
      next: 'sentry/t3',
      restarted: false,
    })
  })

  it('keeps one busy project from crowding out three quiet ones', () => {
    const tasks = [
      ...Array.from({ length: 8 }, (_, n) => task({ id: `sentry/t${n}`, project: 'sentry' })),
      task({ id: 'tade/window', project: 'tade' }),
    ]
    const snapshot = snapshotOf(
      input({ reach: reach(), tasks }),
      NOW,
      {},
      budget({ tasksPerProject: 2 }),
    )
    expect(snapshot.tasks.map((one) => one.id)).toEqual(['sentry/t0', 'sentry/t1', 'tade/window'])
    expect(snapshot.projects.find((one) => one.name === 'sentry')?.counts).toEqual({
      tasks: 8,
      shown: 2,
      wantsYou: 0,
      working: 8,
      queued: 1,
    })
  })

  it('counts the tasks it dropped for fairness among the ones it left out', () => {
    // The count has to be the real one. `pageOf` only ever sees what survived
    // the per-project cut, so taking its total would under-report by exactly
    // the number of tasks that were cut for fairness — and a page that says
    // "3 of 3" while six are missing is the failure the counts exist to stop.
    const tasks = Array.from({ length: 8 }, (_, n) =>
      task({ id: `sentry/t${n}`, project: 'sentry' }),
    )
    const snapshot = snapshotOf(
      input({ reach: reach(), tasks }),
      NOW,
      {},
      budget({ tasksPerProject: 2 }),
    )
    expect(snapshot.tasks).toHaveLength(2)
    expect(snapshot.pages.tasks).toMatchObject({ total: 8, omitted: 6 })
  })

  it('carries on from a cursor', () => {
    const many = Array.from({ length: 6 }, (_, n) =>
      task({ id: `sentry/t${n}`, project: 'sentry' }),
    )
    const snapshot = snapshotOf(
      input({ reach: reach(), tasks: many }),
      NOW,
      { tasks: 'sentry/t2' },
      budget({ tasks: 2 }),
    )
    expect(snapshot.tasks.map((one) => one.id)).toEqual(['sentry/t3', 'sentry/t4'])
    expect(snapshot.pages.tasks.next).toBe('sentry/t4')
  })

  it('says the list moved when a cursor names a row that has gone', () => {
    const page = pageOf(['a', 'b', 'c'], 2, (row) => row, 'gone')
    expect(page).toEqual({
      rows: ['a', 'b'],
      total: 3,
      omitted: 1,
      next: 'b',
      restarted: true,
    })
  })

  it('reaches the end with nothing to carry on from', () => {
    const page = pageOf(['a', 'b'], 5, (row) => row)
    expect(page).toEqual({ rows: ['a', 'b'], total: 2, omitted: 0, next: null, restarted: false })
  })

  it('cuts free text and says there is more, rather than writing an ellipsis', () => {
    expect(textOf('abcdef', 3)).toEqual({ words: 'abc', more: true })
    expect(textOf('abc', 3)).toEqual({ words: 'abc', more: false })
    expect(textOf('', 3)).toBeNull()
    expect(textOf(null, 3)).toBeNull()
  })
})

describe('whose subscription a plan is, on the page', () => {
  it('is sent where somebody asked who it is', () => {
    const row = (identity?: string) =>
      snapshotOf(input({ reach: reach(), plans: [plan({ identity })] }), NOW, {}).plans[0]
    expect(row('0123456789abcdef')?.identity).toBe('0123456789abcdef')
    expect(row()).not.toHaveProperty('identity')
  })
})
