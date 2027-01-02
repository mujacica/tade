import {
  addSpend,
  markOf,
  noSpend,
  type PlanSource,
  planStandings,
  type Spend,
  type Todo,
  type TodoStage,
  type TodoWork,
} from '@tade/core'
import {
  ChannelSaid,
  MentionsSaid,
  type PlaceSaid,
  PlacesSaid,
  RecentThreadsSaid,
  type RootSaid,
  type ThreadLineSaid,
  type ThreadSaid,
  ThreadsSaid,
  ThreadViewSaid,
} from '@tade/protocol/threads'
import type {
  AgentIn,
  CheckRunIn,
  CheckTreeIn,
  Device,
  DocumentIn,
  IntakeIn,
  NoteIn,
  Place,
  ProjectIn,
  QueueIn,
  Reach,
  RunIn,
  RunStepIn,
  SnapshotInput,
  SourceIn,
  TaskIn,
  TreeAnswers,
  TreeKind,
  WorkIn,
  WorkPageOut,
} from '@tade/web'
import { BUDGET, documentRow, HERE, NOTHING, noWork, workOut } from '@tade/web'
import type { World } from '../../../../web/scripts/still.ts'
import { ableOn } from '../../../src/away.ts'
import { awayMenuOf } from '../../../src/away-menu.ts'
import { placeCollections } from '../../../src/away-there.ts'
import { menuItems, queueMenuItems } from '../../../src/panels/menu/state.ts'
import { confirmRemovePanel, removeQuestionOf } from '../../../src/panels/small/state.ts'
import type { GlanceHeld, ServerHeld, ServerLine } from '../../../src/servers.ts'
import { usagePage } from '../../../src/wire/web-plain-usage.ts'
import { todosSaid } from '../../../src/wire/web-todos.ts'
import { NOW } from './fixtures.ts'
import { spendWeek } from './spend.ts'

// The world the README's pictures of the away view are drawn against.
//
// **The same morning as the window's own pictures** (`fixtures.ts`): the same
// moment, the same three projects, the Stripe upgrade stopped at
// `npm i stripe@15`, the refunds agent at work and pagination out for review —
// so the page a phone opens and the window it reaches show one machine, not two.
// What the page needs that the window's scenarios never drew — a plan's steps,
// the checks' history, a request from outside, the conversation — is drawn here
// in the same story.
//
// Fixed data and nothing else: no clock, no git, no file. Each row is what the
// window would hand over, so the controls on it are `ableOn`'s and its mark is
// `markOf`'s rather than written by hand — a picture that offered a press the
// window would not is a picture of a page nobody has.

const ago = (minutes: number) => NOW - minutes * 60_000

/** Midnight before `NOW`, which is the period every figure on the page covers. */
const MIDNIGHT = Date.parse(new Date(NOW).toISOString().slice(0, 10))

/** Money a harness priced, per token. */
function priced(tokens: number, usd: number): Spend {
  return {
    ...noSpend(),
    input: Math.round(tokens * 0.1),
    output: Math.round(tokens * 0.15),
    cacheRead: Math.round(tokens * 0.75),
    tokens,
    usd,
    usdExact: usd,
    usdAtList: usd,
    hasCost: true,
  }
}

/** A plan's turns: every token counted, no money, and what list price would have said beside it. */
function onPlan(tokens: number, atList: number): Spend {
  return {
    ...noSpend(),
    input: Math.round(tokens * 0.1),
    output: Math.round(tokens * 0.15),
    cacheRead: Math.round(tokens * 0.75),
    tokens,
    usdAtList: atList,
    usdOnPlan: atList,
    tokensOnPlan: tokens,
    tokensUnpriced: tokens,
  }
}

/** Tokens nobody priced, which Tade prices off the published rate and marks as its own claim. */
function listed(tokens: number, usd: number): Spend {
  return { ...priced(tokens, usd), usdExact: 0, usdListed: usd }
}

type Agent = Omit<TaskIn, 'mark' | 'can' | 'cannot'>

/** One task, with the window's own mark and the window's own controls. */
export function task(over: Partial<Agent> & Pick<Agent, 'id' | 'state' | 'title'>): TaskIn {
  const made: Agent = {
    project: over.id.split('/')[0] ?? '',
    reason: { kind: 'clause', said: '' },
    stalled: false,
    parked: false,
    createdAt: ago(120),
    movedAt: ago(10),
    intent: '',
    branch: `tade/${over.id.split('/')[1] ?? ''}`,
    ahead: null,
    behind: null,
    dirty: null,
    workspace: 'worktree',
    shared: false,
    effort: '',
    done: 'said',
    produces: null,
    harness: 'pi',
    model: '',
    account: '',
    origin: { kind: 'you', name: 'you' },
    agents: 1,
    lanes: 1,
    question: false,
    approval: null,
    finished: false,
    queue: '',
    lane: 'running',
    starts: 1,
    spend: noSpend(),
    checks: { state: 'unknown', failed: [], missing: ['tests'], overridden: false },
    review: null,
    ...over,
  }
  const reason = made.reason.kind === 'clause' ? made.reason.said : ''
  const mark = markOf({
    state: made.state,
    reason,
    approval: made.approval,
    finished: made.finished ? {} : null,
    queued: made.queue === '' ? null : { state: { kind: 'waiting' } },
  })
  const { can, cannot } = ableOn({
    parked: made.parked,
    origin: made.origin.kind,
    approval: made.approval !== null,
    agents: made.agents,
    finished: made.finished,
    queue: made.queue,
    steering:
      made.harness === 'codex'
        ? { how: 'next-turn', why: '' }
        : made.agents === 0
          ? { how: null, why: 'no agent is running on it' }
          : { how: 'now', why: '' },
    lane: made.lane,
  })
  return { ...made, mark, can, cannot }
}

const PASS = { state: 'pass' as const, failed: [], missing: [], overridden: false }
const PR = (n: number, repo: string) => ({
  state: 'open' as const,
  url: `https://github.com/example/${repo}/pull/${n}`,
})

const TASKS: TaskIn[] = [
  task({
    id: 'checkout/stripe-v15',
    state: 'blocked',
    title: 'Upgrade Stripe to v15',
    intent: 'Upgrade stripe to v15. The webhook signature API changed, so fix constructEvent too.',
    reason: { kind: 'approval', tool: 'Bash', also: 0 },
    approval: { id: 'req_31', tool: 'Bash', sinceAt: ago(3), command: 'Bash: npm i stripe@15' },
    createdAt: ago(52),
    movedAt: ago(3),
    ahead: 3,
    dirty: 2,
    harness: 'claude-code',
    model: 'claude-opus-5',
    lanes: 2,
    spend: onPlan(880_000, 3.12),
    checks: { state: 'fail', failed: ['tests'], missing: [], overridden: false },
  }),
  task({
    id: 'checkout/refunds',
    state: 'working',
    title: 'Partial refunds from the order page',
    intent: 'Let support refund part of an order from the order page, with a reason.',
    reason: { kind: 'clause', said: 'editing src/refunds.ts' },
    createdAt: ago(95),
    movedAt: ago(1),
    since: ago(14),
    doing: { tool: 'Edit', about: 'src/refunds.ts', at: ago(1), ok: true },
    ahead: 1,
    dirty: 4,
    model: 'anthropic/claude-opus-5',
    spend: priced(460_000, 0.62),
  }),
  task({
    id: 'checkout/ledger-schema',
    state: 'review',
    title: 'Ledger tables for refunds',
    reason: { kind: 'clause', said: 'the ledger tables, with a migration and its test' },
    finished: true,
    effort: 'refund-ledger',
    origin: { kind: 'orchestrator', name: 'orchestrator' },
    createdAt: ago(170),
    movedAt: ago(64),
    ahead: 2,
    dirty: 0,
    model: 'anthropic/claude-sonnet-5',
    spend: priced(210_000, 0.41),
    checks: PASS,
    review: PR(418, 'checkout'),
  }),
  task({
    id: 'checkout/ledger-api',
    state: 'working',
    title: 'Ledger endpoints',
    reason: { kind: 'clause', said: 'writing the endpoints in src/ledger/' },
    effort: 'refund-ledger',
    origin: { kind: 'orchestrator', name: 'orchestrator' },
    createdAt: ago(170),
    movedAt: ago(2),
    since: ago(41),
    doing: { tool: 'Bash', about: 'pnpm vitest run src/ledger', at: ago(2), ok: null },
    ahead: 1,
    dirty: 6,
    model: 'openrouter/anthropic/claude-opus-5',
    spend: priced(412_000, 0.58),
    vitals: {
      model: 'openrouter/anthropic/claude-opus-5',
      thinking: null,
      context: { tokens: null, percent: null },
      account: null,
      worked: { ms: 874_000, unknown: false, since: ago(1) },
      tokens: null,
      row: {
        spend: { ...priced(412_000, 0.58), tokensOnPlan: 100_000 },
        run: { since: NOW - 252_000, until: null, stateSince: NOW - 252_000 },
      },
    },
  }),
  task({
    id: 'checkout/refund-flow',
    state: 'queued',
    title: 'Refund flow on the ledger',
    reason: { kind: 'clause', said: 'waiting on ledger-api' },
    effort: 'refund-ledger',
    origin: { kind: 'orchestrator', name: 'orchestrator' },
    createdAt: ago(170),
    movedAt: null,
    agents: 0,
    lanes: 0,
    lane: 'none',
    starts: 0,
    queue: 'waiting on ledger-api',
  }),
  task({
    id: 'checkout/refund-emails',
    state: 'queued',
    title: 'Email the customer when a refund lands',
    reason: { kind: 'clause', said: 'waiting on refund-flow' },
    effort: 'refund-ledger',
    origin: { kind: 'orchestrator', name: 'orchestrator' },
    createdAt: ago(170),
    movedAt: null,
    agents: 0,
    lanes: 0,
    lane: 'none',
    starts: 0,
    queue: 'waiting on refund-flow',
  }),
  task({
    id: 'search/pagination',
    state: 'review',
    title: 'Cursor pagination for /search',
    reason: { kind: 'clause', said: 'cursor pagination for /search, with tests' },
    finished: true,
    effort: 'search-speedup',
    createdAt: ago(240),
    movedAt: ago(38),
    ahead: 4,
    dirty: 0,
    model: 'anthropic/claude-sonnet-5',
    spend: priced(148_000, 0.2),
    checks: PASS,
    review: PR(207, 'search'),
  }),
  task({
    id: 'search/reindex',
    state: 'working',
    title: 'Reindex without downtime',
    reason: { kind: 'clause', said: 'rebuilding the index in batches of 5k' },
    effort: 'search-speedup',
    createdAt: ago(200),
    movedAt: ago(4),
    ahead: 2,
    dirty: 3,
    harness: 'codex',
    model: 'gpt-5.3-codex',
    account: 'work',
    spend: listed(620_000, 0.48),
  }),
  task({
    id: 'infra/backup-restore',
    state: 'failed',
    title: 'Restore test for the nightly backup',
    reason: { kind: 'clause', said: 'the restore test timed out twice' },
    createdAt: ago(300),
    movedAt: ago(26),
    ahead: 1,
    dirty: 1,
    lane: 'stopped',
    model: 'anthropic/claude-sonnet-5',
    spend: priced(96_000, 0.14),
    checks: { state: 'fail', failed: ['restore'], missing: [], overridden: false },
  }),
]

const PROJECTS: ProjectIn[] = ['checkout', 'search', 'infra'].map((name) => ({
  name,
  title: name[0]?.toUpperCase() + name.slice(1),
  open: true,
  changes: 1,
  can: [{ verb: 'close', how: 'now' }],
  cannot: [{ verb: 'open', why: 'it is open' }],
  watching: [],
}))

const QUEUE: QueueIn[] = [
  {
    task: 'checkout/refund-flow',
    project: 'checkout',
    state: { kind: 'waiting', on: ['checkout/ledger-api'] },
    order: null,
    waitsOn: [{ task: 'checkout/ledger-api', why: 'it calls what the endpoints return' }],
  },
  {
    task: 'checkout/refund-emails',
    project: 'checkout',
    state: { kind: 'waiting', on: ['checkout/refund-flow'] },
    order: null,
    waitsOn: [{ task: 'checkout/refund-flow', why: 'it emails what refund() returns' }],
  },
]

/** One step of a plan, out of the task it is. */
function step(id: string, layer: number, waits: RunStepIn['waits'] = []): RunStepIn {
  const made = TASKS.find((one) => one.id === id)
  if (made === undefined) throw new Error(`no task ${id} in the away page's world`)
  return {
    task: id,
    project: made.project,
    name: id.split('/')[1] ?? id,
    state: made.state,
    layer,
    waits,
    finished: made.finished,
    parked: made.parked,
    runs: made.starts,
    active: made.state === 'working',
    checks: made.checks.state,
    review: made.review?.state ?? null,
    usd: made.spend.usd,
  }
}

const RUNS: RunIn[] = [
  {
    run: 'refund-ledger',
    projects: ['checkout'],
    steps: [
      step('checkout/ledger-schema', 0),
      step('checkout/ledger-api', 1, [
        { task: 'checkout/ledger-schema', why: 'the endpoints follow the tables' },
      ]),
      step('checkout/refund-flow', 2, [
        { task: 'checkout/ledger-api', why: 'it calls what the endpoints return' },
      ]),
      step('checkout/refund-emails', 3, [
        { task: 'checkout/refund-flow', why: 'it emails what refund() returns' },
      ]),
    ],
    from: null,
    stamp: { name: 'build-a-feature', version: 2 },
    retries: 0,
  },
  {
    run: 'search-speedup',
    projects: ['search'],
    steps: [
      step('search/pagination', 0),
      step('search/reindex', 1, [
        { task: 'search/pagination', why: 'the reindex pages with the new cursor' },
      ]),
    ],
    from: null,
    stamp: null,
    retries: 0,
  },
]

/**
 * Which sign-ins' plans say how much is used: your own, which new agents run
 * as, and two accounts beside it — each named by the account, never the harness.
 */
const PLANS: PlanSource[] = [
  {
    harness: 'claude-code',
    account: null,
    can: 'while-working',
    pays: 'plan',
    why: 'reports it as one of its agents replies, so there is nothing to show until one has',
    said: {
      at: NOW - 6 * 60_000,
      windows: [
        { label: '5h', used: 78, resetsAt: NOW + 4_920_000 },
        { label: '7d', used: 31, resetsAt: NOW + 3 * 86_400_000 },
      ],
    },
    uses: { newAgents: true, projects: [] },
  },
  // A second sign-in of the same harness, which the orchestrator runs as: the
  // two must read as two, on every surface that names them.
  {
    harness: 'claude-code',
    account: 'personal',
    can: 'while-working',
    pays: 'plan',
    why: 'reports it as one of its agents replies, so there is nothing to show until one has',
    said: {
      at: NOW - 22 * 60_000,
      windows: [{ label: '7d', used: 93, resetsAt: NOW + 86_400_000 }],
    },
    uses: { newAgents: false, projects: [], orchestrator: true },
  },
  {
    harness: 'durable',
    account: 'work',
    can: 'while-working',
    pays: 'plan',
    why: 'says it as each turn ends, so nothing shows until an agent has worked',
    said: {
      at: NOW - 41 * 60_000,
      windows: [{ label: '5h', used: 12, resetsAt: NOW + 7_200_000 }],
    },
    uses: { newAgents: false, projects: [] },
  },
]

/** A tree's record: `at` is minutes before the moment. */
function ran(check: string, state: string, minutes: number, ms: number, by: string): CheckRunIn {
  return { check, state, required: true, at: ago(minutes), ms, by }
}

const CHECKS: CheckTreeIn[] = [
  {
    project: 'checkout',
    task: 'checkout/stripe-v15',
    runs: [
      ran('format', 'passed', 44, 2_100, 'checkout/stripe-v15'),
      ran('tests', 'passed', 43, 81_000, 'checkout/stripe-v15'),
      ran('format', 'passed', 21, 2_000, 'checkout/stripe-v15'),
      ran('tests', 'failed', 20, 77_000, 'checkout/stripe-v15'),
      ran('format', 'passed', 9, 2_200, 'checkout/stripe-v15'),
      ran('tests', 'failed', 8, 79_000, 'checkout/stripe-v15'),
    ],
  },
  {
    project: 'checkout',
    task: 'checkout/ledger-schema',
    runs: [
      ran('format', 'passed', 70, 1_900, 'checkout/ledger-schema'),
      ran('tests', 'passed', 69, 74_000, 'checkout/ledger-schema'),
    ],
  },
  {
    project: 'search',
    task: 'search/pagination',
    runs: [
      ran('lint', 'passed', 61, 6_000, 'search/pagination'),
      ran('tests', 'failed', 60, 40_000, 'search/pagination'),
      ran('lint', 'passed', 41, 6_100, 'search/pagination'),
      ran('tests', 'passed', 40, 38_000, 'search/pagination'),
    ],
  },
  {
    project: 'infra',
    task: 'infra/backup-restore',
    runs: [
      ran('restore', 'timed out', 58, 600_000, 'infra/backup-restore'),
      ran('restore', 'timed out', 30, 600_000, 'infra/backup-restore'),
    ],
  },
]

const NOTES: NoteIn[] = [
  {
    text: 'Push branches only. Never push to main, even when every check is green.',
    summary: 'Branches only, never main',
    scope: null,
    by: 'you',
    at: new Date(NOW - 2 * 86_400_000).toISOString(),
  },
  {
    text: 'Use the Stripe test-mode keys from the team vault; the live ones never go near an agent.',
    summary: 'Test-mode Stripe keys only',
    scope: 'checkout',
    by: 'you',
    at: new Date(ago(400)).toISOString(),
  },
  {
    text: 'Keep the v14 webhook handler until Friday, so old events still verify.',
    summary: 'Keep the v14 handler until Friday',
    scope: 'checkout/stripe-v15',
    by: 'voice',
    at: new Date(ago(48)).toISOString(),
  },
]

const INTAKE: IntakeIn[] = [
  {
    item: 'github:1402',
    source: 'github',
    externalId: '1402',
    project: 'search',
    state: 'proposed',
    because: 'search/github-1402 is parked, waiting for a person to approve it',
    grant: 'surfaces.intake.sources.github',
    stamp: { name: 'reproduce-and-fix', version: 3 },
    revision: new Date(ago(35)).toISOString(),
    taken: new Date(ago(34)).toISOString(),
    hash: 'sha256:4f1c9a0b7e2d',
    ref: 'example/search#1402',
    watch: 'intake.github',
    schedule: 'github-issues',
    mode: 'propose',
    attempts: 0,
    tries: 3,
    said: ['Tade has this'],
    unsent: [],
    tasks: ['search/github-1402'],
    work: [
      {
        task: 'search/github-1402',
        parked: true,
        started: false,
        finished: false,
        held: null,
        state: 'parked',
      },
    ],
    run: 'github-1402',
    at: ago(34),
    title: 'Search returns nothing for quoted phrases',
    who: 'octocat',
    url: 'https://github.com/example/search/issues/1402',
    material:
      'Searching for "red shoes" with the quotes returns no results; without them it works.',
    materialProblem: '',
    would: {
      starts: [
        {
          task: 'search/github-1402',
          project: 'search',
          workspace: 'worktree',
          done: 'said',
          produces: null,
          touches: ['src/query/'],
          after: [],
          parked: true,
        },
      ],
      grant: ['surfaces.intake.sources.github still allows it'],
      limits: ['search: has spent $0.68 of $20.00 today'],
      problems: [],
      warnings: [],
    },
  },
]

const SOURCES: SourceIn[] = [
  {
    source: 'github',
    state: 'found',
    because: 'the last look with github found one new issue',
    grant: 'surfaces.intake.sources.github',
    accept: true,
    reply: true,
    names: false,
    mode: 'propose',
    projects: ['search', 'checkout'],
    allowed: 2,
    watch: 'intake.github',
    schedule: 'github-issues',
    every: '10m',
    lookedAt: ago(4),
    workedAt: ago(4),
    found: 1,
    fresh: 1,
    left: 0,
    trouble: null,
    until: null,
    handed: 6,
  },
]

/** What the window holds of the agent waiting on you: its screen, and what it has done. */
const STRIPE: AgentIn = {
  activity: [
    { id: '908', at: ago(3), kind: 'asked', what: 'Bash', ok: null },
    { id: '907', at: ago(4), kind: 'used', what: 'Edit', ok: null },
    { id: '906', at: ago(6), kind: 'used', what: 'Read', ok: null },
    { id: '905', at: ago(8), kind: 'checked', what: 'tests', ok: false },
    { id: '904', at: ago(20), kind: 'checked', what: 'tests', ok: false },
    { id: '903', at: ago(31), kind: 'committed', what: '', ok: null },
    { id: '902', at: ago(43), kind: 'checked', what: 'tests', ok: true },
    { id: '901', at: ago(52), kind: 'started', what: '', ok: null },
  ],
  earlier: null,
  lane: {
    kind: 'read',
    at: NOW - 2_000,
    text: [
      '',
      '  ● Upgrading stripe to v15. The webhook signature API changed,',
      '    so src/webhooks.ts needs the new constructEvent signature.',
      '',
      '  ▸ Read src/webhooks.ts',
      '  ▸ Edit src/webhooks.ts  +12 −4',
      '  ▸ Edit test/webhooks.test.ts  +31 −9',
      '',
      '  ● The tests still pin stripe@14. Installing v15 before running',
      '    them again.',
      '',
      '  ? Allow bash: npm i stripe@15',
      '',
    ].join('\n'),
  },
  // Its conversation out of its harness's record: what it was told, the
  // tools it reached for, and what it said — the agent page draws it as
  // markdown, a call as a row that opens.
  conversation: {
    kind: 'read',
    before: null,
    rev: '3',
    turns: [
      {
        kind: 'sent',
        text: 'Upgrade **stripe** to v15 and keep the webhook tests green.',
        at: ago(52),
      },
      {
        kind: 'tool',
        id: 'toolu_read',
        tool: 'Read',
        input: { file_path: 'src/webhooks.ts' },
        ok: true,
        result: '',
        at: ago(6),
      },
      {
        kind: 'tool',
        id: 'toolu_edit',
        tool: 'Edit',
        input: {
          file_path: 'src/webhooks.ts',
          old_string: 'constructEvent(',
          new_string: 'constructEventAsync(',
        },
        ok: true,
        result: '',
        at: ago(4),
      },
      {
        kind: 'reply',
        text: [
          'The webhook signature API changed in v15:',
          '',
          '- `constructEvent` is now `constructEventAsync`',
          '- the tests still pin **stripe@14**',
          '',
          'Installing v15 before running them again.',
        ].join('\n'),
        at: ago(3),
      },
      {
        kind: 'tool',
        id: 'toolu_bash',
        tool: 'Bash',
        input: { command: 'npm i stripe@15', description: 'Install stripe v15' },
        ok: null,
        result: null,
        at: ago(3),
      },
    ],
  },
  known: [],
}

/** The same agent's own words, a page of them, as the window cleans and sends them. */
const STRIPE_SAID: readonly WorkIn[] = [
  {
    n: 1,
    kind: 'sent',
    text: 'Upgrade **stripe** to v15 and keep the webhook tests green.',
    images: [],
    at: ago(52),
  },
  {
    n: 2,
    kind: 'call',
    call: 'read',
    tool: 'Read',
    input: { file_path: 'src/webhooks.ts' },
    at: ago(6),
  },
  { n: 3, kind: 'result', call: 'read', ok: true, text: '84 lines', at: ago(6) },
  {
    n: 4,
    kind: 'call',
    call: 'edit',
    tool: 'Edit',
    input: { file_path: 'src/webhooks.ts' },
    at: ago(4),
  },
  { n: 5, kind: 'result', call: 'edit', ok: true, text: 'done', at: ago(4) },
  {
    n: 6,
    kind: 'reply',
    message: 'm1',
    text: [
      'The webhook signature API changed in v15:',
      '',
      '- `constructEvent` is now `constructEventAsync`',
      '- the tests still pin **stripe@14**',
      '',
      'Installing v15 before running them again.',
    ].join('\n'),
    part: null,
    at: ago(3),
  },
]

const STRIPE_WORK: WorkPageOut = {
  ...noWork('none'),
  why: null,
  record: 'stripe',
  next: STRIPE_SAID.length + 1,
  events: STRIPE_SAID.map((one) =>
    workOut(one, { known: [], places: { work: null, tade: null, home: null } }),
  ),
}

/** A device, paired a while ago: every paired device is the person's own. */
function device(id: string, label: string, pairedDaysAgo: number): Device {
  return {
    id,
    label,
    digest: '',
    host: 'localhost:7654',
    csrf: '',
    until: NOW + 30 * 86_400_000,
    pairedAt: NOW - pairedDaysAgo * 86_400_000,
    clear: false,
    from: '127.0.0.1',
    revoked: null,
    owner: false,
    passkey: null,
  }
}

export const DESK = device('dev_4e1d9b07', 'MacBook Air', 12)
export const PHONE = device('dev_9a2c6f31', 'iPhone', 9)

/**
 * A phone that reaches this machine from outside, at its public name: it made
 * a passkey when it paired, and its last login with it ran out an hour ago, so
 * the page it opens is the login and nothing else (`passkeyNeed`'s `use`).
 */
export const AWAY_PHONE: Device = {
  ...device('dev_c51e8a40', 'Pixel', 20),
  host: 'tade.example.com',
  from: '198.51.100.24',
  passkey: {
    id: 'cGl4ZWwtcGFzc2tleQ',
    key: '',
    alg: -7,
    counter: 41,
    synced: true,
    transports: ['internal', 'hybrid'],
    at: NOW - 20 * 86_400_000,
    proved: NOW - 13 * 3_600_000,
  },
}

/** An agent at the linked server, as that server listed it. */
function there(
  task: string,
  title: string,
  mark: Place['projects'][number]['agents'][number]['mark'],
  reason: string,
  movedMinutesAgo: number,
): Place['projects'][number]['agents'][number] {
  return {
    task,
    title,
    mark,
    reason,
    movedAt: ago(movedMinutesAgo),
    rev: `r-${task}`,
    queued: false,
    parked: false,
    can: mark === 'working' || mark === 'needs-you' ? ['park', 'stop'] : [],
    cannot: [],
  }
}

/**
 * The machine rail: this Mac, and the Tade Server it is linked to — a box that
 * runs the nightly work, with one agent there waiting on you. Its projects are
 * its own, so a server chosen on the rail is a different screen of work, not
 * this machine's again.
 */
const PLACES: readonly Place[] = [
  {
    id: HERE,
    name: 'Mac Studio',
    kind: 'this',
    state: 'live',
    asOf: null,
    said: null,
    inbox: null,
    rev: null,
    verbs: [],
    projects: [],
  },
  {
    id: 'build-box',
    name: 'build-box',
    kind: 'server',
    state: 'live',
    asOf: ago(0.2),
    said: null,
    inbox: 1,
    rev: 214,
    verbs: ['answer', 'park', 'stop'],
    projects: [
      {
        name: 'mobile',
        title: 'Mobile app',
        rev: 'p-mobile',
        can: [],
        cannot: [],
        agents: [
          there(
            'mobile/release-notes',
            'Draft the 4.2 release notes',
            'needs-you',
            'asks which of two changelogs to start from',
            6,
          ),
          there('mobile/flaky-e2e', 'Find why the login e2e test flakes', 'working', 'working', 2),
        ],
      },
      {
        name: 'nightly',
        title: 'Nightly builds',
        rev: 'p-nightly',
        can: [],
        cannot: [],
        agents: [there('nightly/bump-deps', 'Bump the minor dependencies', 'done', 'finished', 95)],
      },
    ],
    talk: [
      { who: 'person', text: 'what is build-box doing tonight?', at: ago(40) },
      {
        who: 'tade',
        text: 'The flaky login test in mobile, and the 4.2 release notes, which wait on you.',
        at: ago(39),
      },
    ],
  },
]

const GB = 1024 ** 3

/** A trail of looks for a sparkline: a morning's shape, five seconds apart. */
const trail = (base: number, swing: number) =>
  Array.from(
    { length: 36 },
    (_, at) => Math.round((base + swing * Math.sin(at / 4) + (at % 5) * 0.8) * 10) / 10,
  )

/** The machine's own figures: the Mac the page talks to, comfortable. */
const HERE_FIGURES = {
  at: new Date(NOW).toISOString(),
  cores: 10,
  cpu: 23,
  load: 3.18,
  memory: { used: 22.6 * GB, total: 32 * GB },
  tade: { cpu: 91, memory: 783 * 1024 ** 2, processes: 8 },
  disk: { free: 412 * GB, total: 994 * GB, volumes: 1 },
  trail: { cpu: trail(24, 9), memory: trail(68, 2) },
}

const TODAY = TASKS.reduce((sum, one) => {
  addSpend(sum, one.spend)
  return sum
}, noSpend())

function input(reach: Reach): SnapshotInput {
  return {
    host: HERE_FIGURES,
    spendToday: TODAY,
    lifetime: { epoch: '0f9e1c2a-0000-4000-8000-000000000000', rev: 1, openedAt: ago(180) },
    reach,
    projects: PROJECTS,
    tasks: TASKS,
    queue: QUEUE,
    findings: [
      {
        key: 'checkout/ledger-api@7c1e9f2:missing_tests',
        question: 'missing_tests',
        project: 'checkout',
        tasks: ['checkout/ledger-api'],
        at: ago(12),
        probability: 0.71,
        file: 'src/ledger/api.ts',
        stillThere: true,
        account: null,
        verdict: null,
      },
    ],
    notes: NOTES,
    plans: planStandings(PLANS, NOW),
    intake: INTAKE,
    sources: SOURCES,
    runs: RUNS,
    warnings: [],
    machineUpSince: ago(300),
    spendSince: MIDNIGHT,
    checks: CHECKS,
    places: PLACES,
    talk: {
      lines: [
        {
          id: `${new Date(ago(5)).toISOString()}#0`,
          at: ago(5),
          kind: 'asked',
          from: 'you',
          text: 'what needs me?',
          tool: '',
          outcome: '',
          call: null,
          streaming: false,
        },
        {
          id: `${new Date(ago(5)).toISOString()}#1`,
          at: ago(5),
          kind: 'tool',
          from: '',
          text: '',
          tool: 'tade_status',
          outcome: 'ok',
          call: { input: { project: 'payments' }, result: '' },
          streaming: false,
        },
        {
          id: `${new Date(ago(4)).toISOString()}#0`,
          at: ago(4),
          kind: 'reply',
          from: '',
          text: [
            '**stripe-v15** wants to run `npm i stripe@15`, which is the upgrade you asked for.',
            '',
            '- **ledger-api** is writing the endpoints',
            '- **refund-flow** starts when it is done',
          ].join('\n'),
          tool: '',
          outcome: '',
          call: null,
          streaming: false,
        },
      ],
      rev: 'c4',
      busy: false,
      whose: '',
      known: [],
      mine: true,
    },
  }
}

// This task has never started, so the machine also offers its configured size routes.
const REFUND_FLOW_MENU = awayMenuOf(queueMenuItems({ state: { kind: 'waiting' } }), {
  title: 'Refund flow on the ledger',
  offers: null,
  models: null,
  running: false,
  thinking: null,
  levels: [],
  accounts: null,
  budgetUsd: null,
  queued: {
    was: 'refund-flow-1',
    prompt: 'Wire refunds into the order page.',
    waits: ['checkout/ledger-api'],
  },
}).map((item) =>
  item.id !== 'queue-start'
    ? item
    : {
        ...item,
        startSizes: [
          { id: 'small', label: 'Small', note: 'claude-haiku-4-5', current: false, off: null },
          { id: 'medium', label: 'Medium', note: 'claude-sonnet-5', current: true, off: null },
          { id: 'large', label: 'Large', note: 'claude-opus-5', current: false, off: null },
        ],
      },
)

/**
 * The refunds agent's menu, as the window builds it: at work, nothing has said
 * it is finished, and its worktree has work that is not merged — so its Remove
 * asks, by the window's own rule (`removeQuestionOf`), and the picture of a
 * confirm is that question.
 */
const REFUNDS_MENU = awayMenuOf(menuItems({ lane: 'agent', state: 'working' }, 4), {
  title: 'Partial refunds from the order page',
  offers: null,
  models: null,
  running: true,
  thinking: null,
  levels: [],
  accounts: null,
  budgetUsd: null,
}).map((item) =>
  item.id !== 'remove'
    ? item
    : {
        ...item,
        remove: removeQuestionOf(
          confirmRemovePanel('checkout/refunds', null, {
            unfinished: { said: 'editing src/refunds.ts', running: true },
            work: {
              changes: [
                { path: 'src/refunds.ts', mark: 'M' },
                { path: 'src/orders.ts', mark: 'M' },
                { path: 'test/refunds.ts', mark: 'A' },
                { path: 'README.md', mark: 'M' },
              ],
              unique: true,
              branch: 'tade/refunds',
              base: 'main',
              problem: null,
            },
          }),
        ),
      },
)

/**
 * build-box, as this Mac holds it: what its stream and its own Tade's glance
 * said of its projects and agents — the same as its rail tile — folded by the
 * window's own fold (`placeCollections`), so choosing it draws its page by the
 * very components this Mac's is, as the window does.
 */
function buildBoxHeld(): ServerHeld {
  const box = PLACES.find((one) => one.id === 'build-box')
  const agents = (box?.projects ?? []).flatMap((project) => project.agents)
  const lines: ServerLine[] = agents.flatMap((agent, at) => [
    {
      seq: at * 2 + 1,
      ts: new Date((agent.movedAt ?? NOW) - 60_000).toISOString(),
      type: 'task_created',
      task: agent.task,
      detail: { title: agent.title ?? '' },
    },
    {
      seq: at * 2 + 2,
      ts: new Date(agent.movedAt ?? NOW).toISOString(),
      type:
        agent.mark === 'needs-you'
          ? 'permission_request'
          : agent.mark === 'done'
            ? 'task_done'
            : 'turn_started',
      task: agent.task,
      detail: {},
    },
  ])
  const glance: GlanceHeld = {
    projects: (box?.projects ?? []).map((project) => ({
      name: project.name,
      open: true,
      tasks: project.agents.length,
      wantsYou: project.agents.filter((one) => one.mark === 'needs-you').length,
      working: project.agents.filter((one) => one.mark === 'working').length,
      queued: 0,
      limit: null,
      paused: null,
      ...(project.rev ? { rev: project.rev } : {}),
    })),
    projectsMore: 0,
    tasks: agents
      .filter((one) => one.mark !== 'done')
      .map((agent) => ({
        task: agent.task,
        project: agent.task.split('/')[0] ?? '',
        title: agent.title,
        mark: agent.mark,
        reason: agent.reason,
        wantsYou: agent.mark === 'needs-you',
        question: agent.mark === 'needs-you',
        stalled: false,
        parked: agent.parked,
        checks: 'unknown' as const,
        approval: null,
        movedAt: agent.movedAt === null ? null : new Date(agent.movedAt).toISOString(),
        rev: agent.rev ?? 'r0',
      })),
    tasksMore: 0,
    queue: [],
    queueMore: 0,
  }
  return {
    name: 'build-box',
    link: 'live',
    said: null,
    asOf: NOW,
    lines,
    glance: { said: glance, at: NOW },
  }
}

const BUILD_BOX = buildBoxHeld()

/**
 * The Threads place (Amir, 28 Dec: "Channels only, one default #general"), as
 * `GET /api/threads` answers it: #general and the channels made, a channel's
 * threads from two projects, and a thread whose agent's question waits — held
 * to the protocol's own schemas, so the picture cannot draw a shape no machine sends.
 */
const iso = (minutes: number) => new Date(ago(minutes)).toISOString()
const channel = (name: string, over: Partial<PlaceSaid> = {}): PlaceSaid => ({
  key: `channel:${name}`,
  name,
  unread: 0,
  waiting: 0,
  threads: 0,
  muted: false,
  archived: false,
  pinned: false,
  follows: [],
  answers: { who: 'orchestrator', name: 'Tade', from: 'default' },
  unreadFollowed: 0,
  newest: null,
  rev: name,
  ...over,
})
/** What a thread's own agent runs on, as a laptop says it to a device that reads `threadModels`. */
const OPUS = {
  asked: null,
  model: 'claude-opus-5-5',
  label: 'Opus 5.5',
  account: null,
  thinking: null,
  from: 'default' as const,
  pending: false,
}
const threadOf = (key: string, over: Partial<ThreadSaid>): ThreadSaid => ({
  key,
  kind: key.slice(0, key.indexOf(':')) as ThreadSaid['kind'],
  home: 'channel:releases',
  linkedInto: [],
  project: null,
  title: key,
  task: null,
  subjects: [],
  last: null,
  unread: 0,
  waiting: 0,
  state: 'open',
  pinned: false,
  followed: false,
  muted: false,
  rev: key.slice(0, 60),
  ...over,
})
const STRIPE_THREAD = threadOf('task:checkout/stripe-v15', {
  project: 'checkout',
  task: 'checkout/stripe-v15',
  title: 'stripe-v15',
  waiting: 1,
  unread: 1,
  newReplies: 1,
  followed: true,
  state: 'waiting',
  last: {
    at: iso(2),
    by: 'agent',
    who: 'stripe-v15',
    says: 'Run npm i stripe@15 to pull in the new API?',
  },
  opening: { at: iso(30), by: 'you', says: 'Upgrade checkout to Stripe 15.' },
  replies: 3,
  messages: 4,
  with: { who: 'orchestrator', name: 'Tade' },
})
const RELEASES: ThreadSaid[] = [
  STRIPE_THREAD,
  threadOf('topic:release-2-4', {
    title: 'Release 2.4',
    pinned: true,
    unread: 2,
    newReplies: 2,
    followed: true,
    last: { at: iso(9), by: 'agent', who: 'Agent', says: 'Notes drafted; ledger-api lands first.' },
    opening: { at: iso(80), by: 'you', says: 'Draft the 2.4 release notes, ledger-api first.' },
    replies: 4,
    state: 'working',
    agent: { id: 'here/rel24', state: 'running', harness: 'durable', cwd: '~', since: iso(80) },
    model: OPUS,
    messages: 9,
    automations: 1,
  }),
  threadOf('finding:sentry.new-errors:4121', {
    project: 'checkout',
    title: 'Sentry: TypeError in refunds.ts',
    last: { at: iso(38), by: 'watch', says: '14 events in the last hour' },
    opening: { at: iso(95), by: 'watch', says: "TypeError: Cannot read 'amount' of undefined" },
    replies: 2,
  }),
  threadOf('task:search/reindex', {
    project: 'search',
    task: 'search/reindex',
    title: 'reindex',
    last: { at: iso(170), by: 'agent', says: 'Reindexed 2.1M documents, 0 errors.' },
    opening: { at: iso(240), by: 'orchestrator', says: 'Started reindex in search.' },
    replies: 1,
  }),
  threadOf('run:weekly-notes:2026-12-26', {
    project: 'checkout',
    title: 'Weekly notes · Fri 26 Dec',
    last: { at: iso(60 * 50), by: 'tade', says: '3 merged, 1 red check' },
    opening: { at: iso(60 * 50), by: 'tade', says: '3 merged, 1 red check' },
    replies: 0,
  }),
]
const THREAD_PLACES = PlacesSaid.parse({
  default: 'channel:general',
  pinned: [{ kind: 'thread', key: 'topic:release-2-4', title: 'Release 2.4' }],
  channels: [
    channel('general', {
      unread: 1,
      threads: 4,
      newest: {
        at: iso(41),
        by: 'orchestrator',
        who: 'Tade',
        says: 'Friday: the ledger report, and nothing else.',
      },
    }),
    channel('releases', {
      unread: 3,
      unreadFollowed: 2,
      waiting: 1,
      threads: RELEASES.length,
      newest: {
        at: iso(2),
        by: 'agent',
        who: 'stripe-v15',
        says: 'Run npm i stripe@15 to pull in the new API?',
      },
    }),
    channel('incidents', {
      unread: 1,
      threads: 2,
      newest: { at: iso(38), by: 'watch', who: 'Sentry', says: '14 events in the last hour' },
    }),
  ],
  archived: [],
  left: 0,
  unreadThreads: { followed: 2, unread: 2 },
  why: null,
})
const TADE_ID = { id: '@tade', name: 'Tade' }
const STRIPE_ID = { id: 'checkout/stripe-v15', name: 'stripe-v15' }
const REFUNDS_ID = { id: 'checkout/refunds', name: 'refunds' }
const rootOf = (thread: string, minutes: number, says: string, over: Partial<RootSaid> = {}) =>
  ({
    thread,
    title: says,
    by: 'you',
    who: 'You',
    at: iso(minutes),
    says,
    with: { who: 'orchestrator', name: 'Tade' },
    faces: [TADE_ID],
    replies: 1,
    replied: iso(minutes - 1),
    state: null,
    unread: false,
    followed: true,
    muted: false,
    pinned: false,
    rev: 'r',
    ...over,
  }) satisfies RootSaid
/** #releases as it was said: what a person typed, an automation's message, and what hangs under each. */
const RELEASE_ROOTS: RootSaid[] = [
  rootOf('topic:release-2-4', 96, 'Draft the 2.4 release notes, ledger-api first.', {
    with: { who: 'agent', name: 'Agent' },
    faces: [{ id: 'here/rel24', name: 'Agent' }],
    replies: 4,
    replied: iso(9),
    unread: true,
    newReplies: 2,
    pinned: true,
  }),
  rootOf('run:weekly-notes:2026-12-26', 74, 'Weekly notes: **3 merged**, 1 red check.', {
    by: 'agent',
    from: 'checkout/weekly-notes',
    who: 'weekly-notes',
    replies: 0,
    replied: null,
    faces: [],
  }),
  rootOf('topic:note', 52, 'note: ask finance about the annual Stripe price', {
    with: { who: 'nobody', name: 'Nobody' },
    faces: [],
    replies: 0,
    replied: null,
  }),
  rootOf('task:checkout/stripe-v15', 30, 'Upgrade checkout to Stripe 15.', {
    faces: [TADE_ID, STRIPE_ID],
    replies: 3,
    replied: iso(2),
    unread: true,
    newReplies: 1,
    state: { is: 'asks', who: null },
  }),
  rootOf('topic:refunds', 14, '@refunds does yours wait on the Stripe work?', {
    faces: [REFUNDS_ID],
    replied: iso(13),
  }),
]
const STRIPE_LINES: ThreadLineSaid[] = [
  {
    seq: 1,
    at: iso(30),
    by: 'you',
    who: 'You',
    kind: 'said',
    says: 'Upgrade checkout to Stripe 15.',
  },
  {
    seq: 2,
    at: iso(29),
    by: 'orchestrator',
    from: '@tade',
    who: 'Tade',
    kind: 'said',
    says: 'Started stripe-v15 in checkout. It will ask before it installs anything.',
    answers: 1,
  },
  {
    seq: 3,
    at: iso(29),
    by: 'tade',
    who: 'Tade',
    kind: 'notice',
    says: 'checkout/stripe-v15 was made here',
    task: 'checkout/stripe-v15',
    job: 'checkout/stripe-v15',
  },
  {
    seq: 4,
    at: iso(12),
    by: 'agent',
    from: 'checkout/stripe-v15',
    who: 'stripe-v15',
    kind: 'said',
    says: 'The webhook signature check moved to `stripe.webhooks.constructEventAsync`.',
  },
  {
    seq: 5,
    at: iso(2),
    by: 'agent',
    from: 'checkout/stripe-v15',
    who: 'stripe-v15',
    kind: 'card',
    says: 'Run npm i stripe@15 to pull in the new API?',
    card: { waiting: 'approval:checkout/stripe-v15:req_31', rev: 'req_31' },
    firstNew: true,
  },
]

function threadsRead(name: string, query: URLSearchParams): unknown {
  if (name === 'places') return THREAD_PLACES
  if (name === 'recent threads')
    return RecentThreadsSaid.parse({
      threads: RELEASES.slice(0, 3).map((thread) => ({
        thread,
        at: thread.last?.at,
        how: 'wrote',
      })),
      why: null,
    })
  if (name === 'threads') {
    const open = query.get('channel') ?? ''
    return ThreadsSaid.parse({
      channel: open,
      threads: open === 'channel:releases' ? RELEASES : [],
      left: 0,
      automations: [],
      why: null,
    })
  }
  if (name === 'channel') {
    const open = query.get('channel') ?? ''
    const roots = open === 'channel:releases' ? RELEASE_ROOTS : []
    return ChannelSaid.parse({ channel: open, roots, left: 0, before: null, why: null })
  }
  if (name === 'mentions') return MentionsSaid.parse({ who: [], left: 0, why: null })
  const thread = RELEASES.find((one) => one.key === query.get('thread')) ?? null
  return ThreadViewSaid.parse({
    thread,
    lines: thread === STRIPE_THREAD ? STRIPE_LINES : [],
    ...(thread === STRIPE_THREAD
      ? {
          unseen: { from: 5, upTo: 5 },
          asks: [],
          jobs: [
            {
              task: 'checkout/stripe-v15',
              title: 'stripe-v15',
              state: 'needs-you',
              model: 'Opus 5.5',
              at: iso(29),
            },
          ],
        }
      : {}),
    left: 0,
    agentWords: 'read',
    why: null,
  })
}

/** What checkout's agents wrote up, newest first, each already approved: none waits on the person. */
const DOCUMENTS: DocumentIn[] = [
  {
    task: 'checkout/stripe-v15',
    name: 'stripe-v15-changes.md',
    at: ago(44),
    state: 'written',
    bytes: 5_412,
    asked: 'Is this the right order to upgrade in?',
    summary: 'Three calls change. The webhook signature is the one that can break payments.',
    title: 'What Stripe v15 changes here',
    finished: false,
    followed: [],
    decided: { by: 'you', words: 'Yes, webhooks first.', at: ago(41), approved: true },
  },
  {
    task: 'checkout/ledger-schema',
    name: 'ledger-tables.md',
    at: ago(150),
    state: 'written',
    bytes: 7_980,
    asked: 'Two tables or one?',
    summary: 'Two tables: one line for each movement, and the refund it belongs to.',
    title: 'Ledger tables for refunds',
    finished: true,
    followed: ['checkout/ledger-api'],
    decided: { by: 'you', words: 'Two.', at: ago(146), approved: true },
  },
]

/** checkout's own folder: what the person has not committed in it, and what is at its top. */
const CHECKOUT_TREE: { [K in TreeKind]?: TreeAnswers[K] } = {
  changes: {
    tree: {
      project: 'checkout',
      task: '',
      shared: false,
      branch: 'main',
      base: '',
      head: '4b7e1d90c2a85f3661e0b9d7a4c8f2135e6d7a08',
    },
    files: [
      { path: '.env.example', was: '', what: 'changed', added: 2, removed: 0 },
      { path: 'README.md', was: '', what: 'changed', added: 9, removed: 4 },
      { path: 'src/webhooks.ts', was: '', what: 'changed', added: 14, removed: 3 },
    ],
    all: 3,
    added: 25,
    removed: 7,
    from: 0,
    why: null,
  },
  folder: {
    path: '',
    entries: [
      { name: 'migrations', what: 'folder', size: null },
      { name: 'public', what: 'folder', size: null },
      { name: 'src', what: 'folder', size: null },
      { name: 'test', what: 'folder', size: null },
      { name: '.env.example', what: 'file', size: 412 },
      { name: 'README.md', what: 'file', size: 3_208 },
      { name: 'package.json', what: 'file', size: 1_644 },
      { name: 'pnpm-lock.yaml', what: 'file', size: 148_203 },
      { name: 'tsconfig.json', what: 'file', size: 588 },
    ],
    all: 9,
    from: 0,
    why: null,
  },
}

/** One task's share of a to-do, in the story its row above tells. */
function workOn(task: string, stage: TodoStage): TodoWork {
  const made = TASKS.find((one) => one.id === task)
  if (made === undefined) throw new Error(`no task ${task} in the away page's world`)
  return {
    task,
    project: made.project,
    asked: made.intent,
    by: made.origin.name,
    at: new Date(made.createdAt).toISOString(),
    stage,
    finished:
      stage === 'finished'
        ? {
            at: new Date(made.movedAt ?? NOW).toISOString(),
            by: `agent:${task}`,
            summary: made.reason.kind === 'clause' ? made.reason.said : '',
          }
        : null,
    tested:
      made.checks.state === 'pass' ? 'passed' : made.checks.state === 'fail' ? 'failed' : null,
    reviewed: null,
    built: stage === 'finished',
  }
}

/** One thing the person asked for, and the work it came to. */
function todo(asked: string, minutes: number, work: TodoWork[], over: Partial<Todo> = {}): Todo {
  const project = work[0]?.project ?? ''
  return {
    id: work[0]?.task ?? '',
    kind: 'asked',
    asked,
    by: 'you',
    at: new Date(ago(minutes)).toISOString(),
    said: null,
    project,
    projects: [project],
    work,
    followUps: [],
    until: null,
    confirmed: null,
    ...over,
  }
}

const TODOS: Todo[] = [
  todo('Upgrade stripe to v15. The webhook signature API changed, so fix constructEvent too.', 52, [
    workOn('checkout/stripe-v15', 'working'),
  ]),
  todo('Let support refund part of an order from the order page, with a reason.', 95, [
    workOn('checkout/refunds', 'working'),
  ]),
  todo('Put every refund on a ledger, and email the customer when one lands.', 170, [
    workOn('checkout/ledger-schema', 'finished'),
    workOn('checkout/ledger-api', 'working'),
    workOn('checkout/refund-flow', 'asked'),
    workOn('checkout/refund-emails', 'asked'),
  ]),
  todo('Tell support when partial refunds are live', 90, [], {
    id: 'todo:support',
    kind: 'yours',
    project: 'checkout',
    projects: ['checkout'],
  }),
  todo('Make search faster, and keep it up while it reindexes.', 240, [
    workOn('search/pagination', 'finished'),
    workOn('search/reindex', 'working'),
  ]),
  todo('Prove the nightly backup can be restored.', 300, [
    workOn('infra/backup-restore', 'stopped'),
  ]),
]

export const PAGE_WORLD: World = {
  now: NOW,
  devices: [DESK, PHONE, AWAY_PHONE],
  input,
  placeInput: (place, reach) =>
    place !== 'build-box'
      ? null
      : {
          ...placeCollections(BUILD_BOX, NOW),
          plans: [],
          places: PLACES,
          reach,
          lifetime: { epoch: '0f9e1c2a-0000-4000-8000-000000000000', rev: 1, openedAt: ago(180) },
        },
  agent: (id) => (id === 'checkout/stripe-v15' ? STRIPE : null),
  work: (id) => (id === 'checkout/stripe-v15' ? STRIPE_WORK : null),
  threads: threadsRead,
  // Usage and money, read as the window's half reads it, over the Spend panel's week.
  plain: (page, wanted) => (page === 'usage' ? usagePage(wanted, spendWeek) : null),
  menus: {
    menu: async (id) =>
      id === 'checkout/refund-flow'
        ? { items: REFUND_FLOW_MENU }
        : id === 'checkout/refunds'
          ? { items: REFUNDS_MENU }
          : null,
  },
  // What a project's side says closed. Only checkout has anything of its own here.
  documents: ({ of }) => {
    const its = DOCUMENTS.filter((one) => of === '' || of === `p:${one.task.split('/')[0]}`)
    return {
      documents: its.map((one) => documentRow(one, BUDGET)),
      all: its.length,
      waiting: 0,
      from: 0,
      scopes: [],
      why: null,
    }
  },
  trees: {
    read: async (kind, wanted) => {
      const { project, task = '', path = '' } = wanted as Record<string, string | undefined>
      const here = project === 'checkout' && task === '' && path === ''
      return (here ? CHECKOUT_TREE[kind] : undefined) ?? NOTHING[kind]('none')
    },
  },
  todos: (item) => todosSaid(TODOS, null, NOW, [], item),
}
