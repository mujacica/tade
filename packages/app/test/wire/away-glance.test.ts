import { noSpend } from '@tade/core'
import { GlanceJob, GlanceJobEnded, Glance as GlanceSchema } from '@tade/protocol/glance'
import { snapshotOf } from '@tade/web'
import type { PlanRow, Snapshot } from '@tade/web/protocol'
import type { SpendOut } from '@tade/web/spend-out'
import { describe, expect, it } from 'vitest'
import type { CheckView } from '../../src/frame.ts'
import type { GlanceHeld } from '../../src/servers.ts'
import {
  askedOf,
  checkRowsOf,
  elsewhereOf,
  figuresOf,
  footOf,
  glanceOf,
  inboxSaysOf,
  jobsOf,
  limitsOf,
  queuedOf,
  spendOf,
  talksOf,
  treesOf,
  waitingOf,
} from '../../src/wire/away-glance.ts'

// What a phone's machine pill and an iPad's machine card read off a glance:
// plan limits and today's spend, from the very rows the window's foot and the
// Desk's Usage draw. The rules that make it worth reading are the ones that
// keep it honest — unknown is never nought, and a plan is never money.

const spend = (over: Partial<SpendOut>): SpendOut => {
  const { input: _i, output: _o, cacheRead: _r, cacheWrite: _w, ...out } = noSpend()
  return { ...out, ...over } as SpendOut
}

describe('today’s spend on a glance', () => {
  it('is what keys billed, marked as it was come by, and nothing of a plan', () => {
    const said = spendOf(
      spend({
        usd: 1.25,
        usdExact: 1,
        usdEstimated: 0.25,
        hasCost: true,
        tokens: 9_000,
        tokensOnPlan: 4_000,
        usdOnPlan: 3.5,
        usdAtList: 4.75,
      }),
      '2026-12-27T00:00:00.000Z',
    )
    expect(said).toEqual({
      since: '2026-12-27T00:00:00.000Z',
      usd: 1.25,
      mark: '~',
      floor: false,
      tokens: 9_000,
      tokensOnPlan: 4_000,
    })
    // The subscription's 3.50 at list is in no field at all.
    expect(JSON.stringify(said)).not.toContain('3.5')
  })

  it('is null, never nought, where nothing worked or what worked could not be priced', () => {
    expect(spendOf(null, null)).toBeNull()
    expect(spendOf(spend({}), null)?.usd).toBeNull()
    // Per-token turns with no rate: nobody knows what they cost.
    expect(spendOf(spend({ tokens: 5_000, tokensUnpriced: 5_000 }), null)?.usd).toBeNull()
  })

  it('says the nought a plan-only day recorded, with its tokens beside it', () => {
    const said = spendOf(
      spend({ tokens: 8_000, tokensOnPlan: 8_000, tokensUnpriced: 8_000, usdOnPlan: 2 }),
      null,
    )
    expect(said).toMatchObject({ usd: 0, tokensOnPlan: 8_000, floor: false })
  })

  it('is a floor where some per-token turns had no rate', () => {
    const said = spendOf(
      spend({ usd: 0.5, usdListed: 0.5, hasCost: true, tokens: 6_000, tokensUnpriced: 2_000 }),
      null,
    )
    expect(said).toMatchObject({ usd: 0.5, mark: '≈', floor: true })
  })
})

describe('what the strip says, on a glance', () => {
  const plan = (over: Partial<PlanRow> & { id: string }): PlanRow => ({
    harness: 'claude-code',
    account: null,
    pays: 'plan',
    windows: [],
    at: null,
    cannotTell: null,
    remembered: false,
    reset: [],
    uses: null,
    ...over,
  })
  const snap = (over: Partial<Snapshot>): Snapshot =>
    ({ you: { device: 'here', talk: null }, plans: [], host: null, ...over }) as Snapshot

  it('says nothing it was not told as nought: no look, no day, no Jev, no model are null', () => {
    expect(footOf(snap({}), null)).toEqual({
      cpu: null,
      memory: null,
      disk: null,
      away: null,
      model: null,
      thinking: null,
      atList: null,
      plan: null,
      jev: null,
    })
    // A day that ran only on a key has no figure at list beyond what it says: none is none.
    expect(footOf(snap({ spendToday: spend({ tokens: 10 }) }), null).atList).toBeNull()
  })

  it('carries the tightest window of any plan, the strip’s model, and Jev’s counts as numbers', () => {
    const said = footOf(
      snap({
        plans: [
          plan({ id: 'claude-code/0', windows: [{ label: '7d', used: 21, resetsAt: null }] }),
          plan({
            id: 'codex/0',
            harness: 'codex',
            account: { words: 'work', more: false },
            windows: [{ label: '5h', used: 88, resetsAt: '2126-12-27T15:00:00.000Z' }],
            remembered: true,
          }),
          // A key is money, not a window: never the tightest.
          plan({
            id: 'openrouter/0',
            pays: 'per-token',
            windows: [{ label: 'x', used: 99, resetsAt: null }],
          }),
        ],
        spendToday: spend({ tokens: 10, usdAtList: 4.75, tokensAtListUnrated: 5 }),
        foot: [
          { extension: 'resources', text: 'tade 4%', tone: 'quiet' },
          { extension: 'jev', text: 'jev 12 read · 3 flagged $0.47', tone: 'quiet' },
        ],
      }),
      { away: { on: false, devices: 0 }, model: 'anthropic/claude-opus-5-5', thinking: 'high' },
    )
    expect(said.plan).toEqual({
      name: '@work',
      label: '5h',
      used: 88,
      resetsAt: '2126-12-27T15:00:00.000Z',
      remembered: true,
    })
    expect(said.model).toBe('claude-opus-5-5')
    expect(said.away).toEqual({ on: false, devices: 0 })
    expect(said.atList).toEqual({ usd: 4.75, floor: true })
    expect(said.jev).toEqual({
      reviews: 12,
      findings: 3,
      said: 'jev 12 read · 3 flagged $0.47',
      tone: 'quiet',
    })
    // An older Jev's bare `3/1` still reads as its counts.
    const older = footOf(
      snap({ foot: [{ extension: 'jev', text: 'jev 3/1', tone: 'quiet' }] }),
      null,
    )
    expect(older.jev).toMatchObject({ reviews: 3, findings: 1 })
    // A Jev line that does not say its counts keeps its words and no numbers.
    const trouble = footOf(
      snap({ foot: [{ extension: 'jev', text: 'jev a look failed', tone: 'warning' }] }),
      null,
    )
    expect(trouble.jev).toMatchObject({ reviews: null, findings: null, tone: 'warning' })
  })
})

describe('plan limits on a glance', () => {
  it('carry each window’s share and reset, and a sentence with no share where nobody could read it', () => {
    const limits = limitsOf([
      {
        id: 'claude-code/0',
        harness: 'claude-code',
        account: { words: 'work', more: false },
        pays: 'plan',
        windows: [{ label: '5h', used: 42, resetsAt: '2026-12-27T15:00:00.000Z' }],
        at: '2026-12-27T10:00:00.000Z',
        cannotTell: null,
        remembered: false,
        reset: [],
        uses: null,
      },
      {
        id: 'codex/0',
        harness: 'codex',
        account: null,
        pays: 'plan',
        windows: [],
        at: null,
        cannotTell: 'has not said how much of the plan is used yet',
        remembered: false,
        reset: [{ label: '7d', resetAt: '2026-12-26T00:00:00.000Z' }],
        uses: null,
      },
    ])
    expect(limits[0]).toMatchObject({
      account: 'work',
      windows: [{ label: '5h', used: 42, resetsAt: '2026-12-27T15:00:00.000Z' }],
      cannotTell: null,
    })
    expect(limits[1]).toMatchObject({ windows: [], cannotTell: expect.any(String) })
    expect(limits[1]?.reset).toEqual([{ label: '7d', resetAt: '2026-12-26T00:00:00.000Z' }])
    expect(
      GlanceSchema.parse({
        projects: [],
        projectsMore: 0,
        tasks: [],
        tasksMore: 0,
        queue: [],
        queueMore: 0,
        limits,
        limitsMore: 0,
      }).limits,
    ).toEqual(limits)
  })
})

const view = (over: Partial<CheckView> & { id: string }): CheckView => ({
  title: null,
  run: 'pnpm test',
  state: 'passed',
  required: true,
  skip: null,
  chosen: null,
  needs: [],
  summary: 'every test passed',
  seconds: 12.5,
  startedAt: null,
  at: Date.parse('2026-12-27T09:00:00Z'),
  commit: 'abc1234',
  carried: false,
  counts: [],
  places: [],
  more: 0,
  tail: ['the tail of what it printed, which stays at the machine'],
  ...over,
})

describe('a task’s checks as rows on a glance', () => {
  it('are the ACTIONS tab’s rows: where each comes from, how it went and when, and nothing it printed', () => {
    const rows = checkRowsOf({
      checks: [
        view({ id: 'pre-commit', kind: 'hook' }),
        view({
          id: 'related',
          kind: 'related',
          required: false,
          state: 'running',
          seconds: null,
          at: null,
          startedAt: Date.parse('2026-12-27T09:05:00Z'),
        }),
        view({ id: 'deploy', state: 'not run', skip: 'it deploys', at: null, seconds: null }),
        view({ id: 'odd', kind: 'ci', state: 'something new' }),
      ],
    } as never)
    expect(rows).toEqual([
      {
        id: 'pre-commit',
        kind: 'hook',
        title: null,
        state: 'passed',
        required: true,
        skip: null,
        at: '2026-12-27T09:00:00.000Z',
        seconds: 12.5,
        carried: false,
      },
      {
        id: 'related',
        kind: 'related',
        title: null,
        state: 'running',
        required: false,
        skip: null,
        // While it runs, when it started; how long is not said yet.
        at: '2026-12-27T09:05:00.000Z',
        seconds: null,
        carried: false,
      },
      // A view made before a check said where it comes from is CI's; one that never ran has no moment.
      expect.objectContaining({ id: 'deploy', kind: 'ci', state: 'not run', at: null }),
      // A state the protocol has no word for is not run, never passed.
      expect.objectContaining({ id: 'odd', state: 'not run' }),
    ])
    expect(JSON.stringify(rows)).not.toContain('pnpm test')
    expect(JSON.stringify(rows)).not.toContain('tail of what it printed')
  })
})

describe('a linked server’s tasks on a laptop’s glance', () => {
  const task = (over: Partial<GlanceHeld['tasks'][number]>): GlanceHeld['tasks'][number] => ({
    task: 'vrolta/build',
    project: 'vrolta',
    title: null,
    mark: 'working',
    reason: 'working',
    wantsYou: false,
    question: false,
    stalled: false,
    parked: false,
    checks: 'pass',
    approval: null,
    movedAt: '2026-12-27T09:00:00.000Z',
    rev: 'r1',
    ...over,
  })
  const held = (tasks: GlanceHeld['tasks']): GlanceHeld =>
    ({ projects: [], projectsMore: 0, tasks, tasksMore: 0, queue: [], queueMore: 0 }) as GlanceHeld

  it('are what its glance said, every field, on the place its tile is, what asks first', () => {
    const { rows, more } = elsewhereOf({
      elsewhere: () => [
        {
          place: 'ipax',
          said: held([
            task({ task: 'vrolta/quiet' }),
            task({ task: 'vrolta/asks', mark: 'needs-you', wantsYou: true, question: true }),
          ]),
        },
      ],
    })
    expect(more).toBe(0)
    expect(rows.map((one) => one.task)).toEqual(['vrolta/asks', 'vrolta/quiet'])
    expect(rows[0]).toMatchObject({
      machine: 'ipax',
      question: true,
      stalled: false,
      checks: 'pass',
    })
    expect(rows[0]).not.toHaveProperty('partial')
  })

  it('are none where nothing is linked, and cut and counted past what one glance carries', () => {
    expect(elsewhereOf({})).toEqual({ rows: [], more: 0 })
    const many = Array.from({ length: 230 }, (_, n) => task({ task: `vrolta/t-${n}` }))
    const { rows, more } = elsewhereOf({ elsewhere: () => [{ place: 'ipax', said: held(many) }] })
    expect(rows).toHaveLength(200)
    expect(more).toBe(30)
  })
})

describe('what the Inbox says of each row on a glance', () => {
  const item = (over: Record<string, unknown>) => ({
    key: 'blocked:tade/one',
    rev: 'r',
    kind: 'blocked',
    group: 'asks',
    owner: 'person',
    project: 'tade',
    task: 'tade/one',
    doc: null,
    since: null,
    says: { words: 'turn ended on a question', more: false },
    options: [],
    recommended: null,
    asked: null,
    seen: false,
    ...over,
  })
  const snapshot = {
    inbox: {
      waiting: [
        item({}),
        item({
          key: 'approval:tade/two:a1',
          kind: 'approval',
          task: 'tade/two',
          says: { words: 'allow git push', more: false },
        }),
        item({
          key: 'doc:tade/three:/h/plan.md',
          kind: 'document',
          group: 'decide',
          task: 'tade/three',
          doc: 'plan.md',
          says: { words: 'Which way: A or B?', more: false },
        }),
        // With Tade, or a question on the task: not the row's own words.
        item({ key: 'blocked:tade/four', task: 'tade/four', owner: 'orchestrator' }),
        item({ key: 'asked:q1', kind: 'asked', task: 'tade/five', asked: 'q1' }),
      ],
      answered: [],
    },
  } as never
  it('are the Inbox fold’s own words, by task row and by document, the person’s alone', () => {
    const says = inboxSaysOf(snapshot)
    expect(says.task('tade/one')).toBe('turn ended on a question')
    expect(says.task('tade/two')).toBe('allow git push')
    expect(says.document('tade/three', 'plan.md')).toBe('Which way: A or B?')
    expect(says.task('tade/three')).toBeUndefined()
    expect(says.task('tade/four')).toBeUndefined()
    expect(says.task('tade/five')).toBeUndefined()
    expect(inboxSaysOf({} as never).task('tade/one')).toBeUndefined()
  })
})

describe('what each option of a question changes, on a glance', () => {
  const sets = [
    {
      was: 'open:0a1b2c3d',
      changes: [{ path: 'agents.commit', says: 'Commit: ask → auto', reach: 'every new agent' }],
    },
    { was: 'open', changes: [] },
  ]
  const item = (over: Record<string, unknown>) => ({
    key: 'asked:q1',
    rev: 'r',
    kind: 'asked',
    group: 'asks',
    owner: 'person',
    project: 'tade',
    task: null,
    doc: null,
    since: 1_000,
    says: { words: 'Commit on their own?', more: false },
    options: ['Yes', 'No'],
    recommended: 0,
    asked: 'q1',
    seen: false,
    ...over,
  })
  it('carries the Inbox row’s changes and the revision a press on each option is answered at', () => {
    const [one] = askedOf({ inbox: { waiting: [item({ sets })], answered: [] } } as never)
    expect(one?.sets).toEqual(sets)
    expect(GlanceSchema.shape.asked.unwrap().element.parse(one)).toEqual(one)
  })
  it('says none where no option changes anything, which is not an empty list', () => {
    const [one] = askedOf({ inbox: { waiting: [item({})], answered: [] } } as never)
    expect(one).not.toHaveProperty('sets')
  })
})

describe('the whole Inbox on a glance', () => {
  const row = (over: Record<string, unknown>) => ({
    key: 'asked:q1',
    rev: 'r1',
    kind: 'asked',
    group: 'asks',
    owner: 'person',
    project: 'tade',
    task: null,
    doc: null,
    since: 1_000,
    says: { words: 'Commit on their own?', more: false },
    options: ['Yes', 'No'],
    recommended: 0,
    asked: 'q1',
    seen: false,
    handed: null,
    back: false,
    later: null,
    returned: false,
    ...over,
  })
  const snapshot = (waiting: unknown[]) =>
    ({
      projects: [
        {
          name: 'tade',
          desk: { clocks: [{ id: 'sentry-new-errors', rev: 'c3' }] },
        },
      ],
      inbox: { waiting, answered: [] },
    }) as never

  it('is every row of the fold, each with its group, whose it is, and the window’s presses', () => {
    const said = waitingOf(
      snapshot([
        row({}),
        row({
          key: 'leftovers:tade/plan',
          rev: '412',
          kind: 'proposal',
          group: 'tade',
          owner: 'orchestrator',
          task: 'tade/plan',
          says: { words: 'it left 2 things: a flaky test, and 1 more', more: false },
          options: [],
          recommended: null,
          asked: null,
        }),
        row({
          key: 'capped:sentry-new-errors',
          rev: '9',
          kind: 'held',
          group: 'stuck',
          options: [],
          recommended: null,
          asked: null,
          says: { words: 'Sentry is paused at its hourly cap', more: false },
        }),
        row({
          key: 'proposal:tade/next',
          kind: 'proposal',
          group: 'proposed',
          owner: 'later',
          options: [],
          recommended: null,
          asked: null,
          later: { at: 2_000, until: null },
        }),
        row({
          key: 'doc:tade/plan:plan.md',
          kind: 'document',
          group: 'decide',
          options: [],
          recommended: null,
          asked: null,
          doc: 'plan.md',
          brief: { words: 'Picks B over A.', more: false },
          seen: true,
        }),
      ]),
    )
    expect(said?.waitingMore).toBe(0)
    const rows = said?.waiting ?? []
    expect(rows.map((one) => [one.sort, one.group, one.owner, one.answers])).toEqual([
      ['item', 'asks', 'person', ['Yes', 'No']],
      ['leftovers', 'tade', 'orchestrator', ['Start each', 'Leave all']],
      ['capped', 'stuck', 'person', ['Resume']],
      ['proposal', 'proposed', 'later', ['Start', 'Leave']],
      ['item', 'decide', 'person', ['Accept', 'Reject']],
    ])
    // A capped watch says the revision `clock` resumes it at, off its project's own schedule row.
    expect(rows[2]?.clock).toEqual({ id: 'sentry-new-errors', was: 'c3' })
    expect(rows[3]?.later).toEqual({ at: new Date(2_000).toISOString(), until: null })
    expect(rows[4]).toMatchObject({ brief: 'Picks B over A.', seen: true, doc: 'plan.md' })
    for (const one of rows)
      expect(GlanceSchema.shape.waiting.unwrap().element.parse(one)).toEqual(one)
  })

  it('says the document a question is about, and leaves out a name too long to open', () => {
    const about = { task: 'tade/plan', name: 'plan.md' }
    const long = { task: 'tade/plan', name: `${'x'.repeat(300)}.md` }
    const said = waitingOf(snapshot([row({ about }), row({ about: long }), row({})]))
    expect(said?.waiting.map((one) => one.about)).toEqual([about, undefined, undefined])
  })

  it('is absent where the snapshot carries no Inbox, which is not "nothing waits"', () => {
    expect(waitingOf({ projects: [] } as never)).toBeNull()
  })

  it('counts a row the protocol would refuse, rather than costing the Inbox', () => {
    const said = waitingOf(snapshot([row({}), row({ key: '' })]))
    expect(said?.waiting).toHaveLength(1)
    expect(said?.waitingMore).toBe(1)
  })
})

describe('the orchestrators a glance lists', () => {
  it('are the page’s own, each project a name a glance takes, and past the most counted', () => {
    const many = Array.from({ length: 70 }, (_, at) => `p${at}`)
    const talks = talksOf([
      {
        id: null,
        name: 'Tade',
        busy: false,
        last: null,
        fresh: false,
        projects: ['app', 'Not A Name'],
      },
      { id: 'acme', name: 'A'.repeat(200), busy: true, last: 1, fresh: true, projects: many },
    ])
    expect(talks[0]).toEqual({
      id: null,
      name: 'Tade',
      busy: false,
      fresh: false,
      projects: ['app'],
      projectsMore: 0,
    })
    expect(talks[1]?.name.length).toBeLessThanOrEqual(80)
    expect(talks[1]?.projects).toHaveLength(64)
    expect(talks[1]?.projectsMore).toBe(6)
    const glance = {
      projects: [],
      projectsMore: 0,
      tasks: [],
      tasksMore: 0,
      queue: [],
      queueMore: 0,
      talks,
    }
    expect(GlanceSchema.safeParse(glance).success).toBe(true)
  })
})

describe('what the window’s agent row and SMART QUEUE say, for a device (`figures`)', () => {
  const task = (id: string, over: Record<string, unknown> = {}) =>
    ({
      id,
      project: 'tree',
      mark: 'working',
      state: 'working',
      reason: 'agent running',
      stalled: false,
      parked: false,
      approval: null,
      question: false,
      review: null,
      doing: { tool: 'Bash', about: 'pnpm test', at: '2026-12-28T10:00:00.000Z', ok: null },
      intent: null,
      origin: { kind: 'orchestrator', name: 'orchestrator' },
      ...over,
    }) as unknown as Snapshot['tasks'][number]

  it('carries tokens, money, worked time and the row’s own doing words, and none where none was said', () => {
    const working = task('tree/schema', {
      sizeChange: 'medium → large',
      vitals: {
        worked: { ms: 934_000, unknown: false, since: '2026-12-28T10:00:00.000Z' },
        row: { spend: spend({ tokens: 4_100_000, usd: 0.62, usdExact: 0.62 }), run: null },
      },
    })
    const said = figuresOf(working)
    expect(said).toMatchObject({
      tokens: 4_100_000,
      usd: { n: 0.62, mark: '' },
      worked: { ms: 934_000, since: '2026-12-28T10:00:00.000Z', floor: false },
      size: 'medium → large',
    })
    expect(said.doing).toBe('Running the tests')
    // A wait on CI is its own word, never hidden under the tool it ran last.
    expect(figuresOf(task('tree/w', { reason: 'waiting on CI' })).doing).toBe('Waiting on CI')
    // Nothing said is null, never nought.
    expect(figuresOf(task('tree/new', { doing: null }))).toMatchObject({
      tokens: null,
      usd: null,
      worked: null,
    })
  })

  it('places each queued piece in the window’s tree: what it hangs from, how deep, how many ahead', () => {
    const waits = (task: string, on: string[]) =>
      ({
        task,
        project: 'tree',
        state: { kind: 'waiting', on },
        order: null,
        place: 0,
        waitsOn: on.map((one) => ({ task: one, why: null })),
      }) as unknown as Snapshot['queue'][number]
    const snapshot = {
      tasks: [
        task('tree/api', { intent: { words: 'Build the API\nand more', more: false } }),
        task('tree/client', { origin: { kind: 'you', name: 'you' } }),
      ],
      queue: [waits('tree/client', ['tree/api']), waits('tree/api', ['tree/schema', 'tree/db'])],
    } as unknown as Snapshot
    const trees = treesOf(snapshot)
    expect(trees.get('tree/api')).toEqual({
      parent: null,
      depth: 1,
      ahead: 2,
      by: { kind: 'orchestrator', name: 'orchestrator' },
      told: 'Build the API',
      at: 0,
    })
    expect(trees.get('tree/client')).toMatchObject({
      parent: 'tree/api',
      depth: 2,
      told: null,
      at: 1,
    })
    expect(trees.get('tree/client')?.by.kind).toBe('you')
  })

  it('says when each queued piece was made and as whom, and leaves both out where not said', () => {
    const at = '2026-12-30T10:00:00.000Z'
    const madeAt = Date.parse(at)
    const row = {
      task: 'tree/client',
      project: 'tree',
      // Finished and not yet approved: it still holds, so it is not said to be over.
      state: { kind: 'waiting', on: ['tree/plan'], approval: ['tree/plan'] },
      order: null,
      place: 0,
      waitsOn: [
        { task: 'tree/api', why: null, finishedAt: at },
        { task: 'tree/plan', why: null, finishedAt: at },
        { task: 'tree/db', why: null, finishedAt: null },
      ],
      needs: ['xcode'],
      notBefore: null,
      runs: { size: 'large', model: 'claude-opus-5-5' },
      rev: 'w1',
    } as unknown as Snapshot['queue'][number]
    expect(queuedOf(row, undefined, { createdAt: madeAt, persona: 'implementer' }).page).toEqual({
      madeAt,
      persona: 'implementer',
      finished: [{ task: 'tree/api', at }],
      needs: ['xcode'],
      notBefore: null,
      runs: { size: 'large', model: 'claude-opus-5-5' },
      rev: 'w1',
    })
    const noPersona = queuedOf(row, undefined, { createdAt: madeAt }).page
    expect(noPersona).toMatchObject({ madeAt })
    expect(noPersona).not.toHaveProperty('persona')
    expect(queuedOf(row).page).not.toHaveProperty('madeAt')
  })

  it('reads when and as whom beside the wire rows that carry neither', () => {
    const madeAt = Date.parse('2026-12-30T10:00:00.000Z')
    const snapshot = snapshotOf(
      {
        lifetime: { epoch: 'e', rev: 0, openedAt: 0 },
        reach: { device: 'd' },
        projects: [],
        tasks: [],
        queue: [
          {
            task: 'tree/client',
            project: 'tree',
            state: { kind: 'ready' },
            order: null,
            place: 0,
            waitsOn: [],
            rev: 'w1',
          },
        ],
        findings: null,
        notes: [],
        intake: [],
        sources: [],
        runs: [],
        talk: null,
        plans: [],
        warnings: [],
        machineUpSince: null,
        spendSince: null,
        checks: null,
      },
      madeAt,
    )
    const withFacts = glanceOf(snapshot, {
      queuedTasks: () => [{ id: 'tree/client', createdAt: madeAt, persona: 'implementer' }],
    })
    if (typeof withFacts === 'string') throw new Error(withFacts)
    expect(withFacts.queue[0]?.page).toMatchObject({ madeAt, persona: 'implementer' })
    const withoutFacts = glanceOf(snapshot)
    if (typeof withoutFacts === 'string') throw new Error(withoutFacts)
    expect(withoutFacts.queue[0]?.page).toBeDefined()
    expect(withoutFacts.queue[0]?.page).not.toHaveProperty('madeAt')
    expect(withoutFacts.queue[0]?.page).not.toHaveProperty('persona')
  })
})

describe('what the orchestrator left in the background, on a glance', () => {
  it('carries each running job’s last line and the jobs that ended, off the rows the page draws', () => {
    const at = '2026-12-30T11:50:00.000Z'
    const said = jobsOf({
      background: [
        {
          id: 'j-aaaaaa',
          what: 'pnpm test',
          kind: 'command',
          at,
          limit: 1800,
          last: '✓ 41 passed',
        },
        { id: 'j-bbbbbb', what: 'Find the disk hog', kind: 'helper', at },
      ],
      backgroundEnded: [
        {
          id: 'j-cccccc',
          what: 'typecheck',
          kind: 'command',
          at,
          endedAt: '2026-12-30T11:53:00.000Z',
          how: 'finished',
          said: 'exit 0',
          last: 'done',
        },
      ],
    } as unknown as Snapshot)
    expect(said.jobs).toEqual([
      // With its limit in seconds, so a device says `6m of 30m` as the page's foot does.
      { id: 'j-aaaaaa', what: 'pnpm test', kind: 'command', at, last: '✓ 41 passed', limit: 1800 },
      { id: 'j-bbbbbb', what: 'Find the disk hog', kind: 'helper', at },
    ])
    expect(said.jobsEnded).toEqual([
      {
        id: 'j-cccccc',
        what: 'typecheck',
        kind: 'command',
        at,
        endedAt: '2026-12-30T11:53:00.000Z',
        how: 'finished',
        said: 'exit 0',
      },
    ])
    // Every row the glance's own schema takes, so a device reading `jobsDetail` is never refused.
    expect(GlanceJob.array().safeParse(said.jobs).success).toBe(true)
    expect(GlanceJobEnded.array().safeParse(said.jobsEnded).success).toBe(true)
    // An older Tade's snapshot says neither, which is not "none".
    expect(jobsOf({} as Snapshot)).toEqual({})
  })
})
