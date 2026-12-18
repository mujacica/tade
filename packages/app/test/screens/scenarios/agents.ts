import { IDLE_REASON } from '@tade/core/pure'
import {
  emptyScreen,
  drawn as laneDrawn,
  frame as laneFrame,
  paintFor,
  signalled,
  withStatus,
} from '../../../../harnesses/durable/src/draw.ts'
import type { ActionsView, Frame, ListRowView } from '../../../src/frame.ts'
import {
  type AppState,
  focusTask,
  initialState,
  type TaskSnapshot,
  toggleCheck,
  toggleDone,
  toggleSection,
  viewActions,
  withProjects,
  withTasks,
} from '../../../src/model.ts'
import type { AgentOffers } from '../../../src/panels/menu/state.ts'
import { splitPane } from '../../../src/split.ts'
import { NOT_HERE } from '../../../src/view/actions.ts'
import {
  actions,
  base,
  check,
  finished,
  frame,
  green,
  NOW,
  running,
  type Scenario,
  unfinished,
} from './fixtures.ts'

// An agent, its screen, and what it has actually done.
//
// The ACTIONS page is most of this: the commits carrying its own trailer, what
// it changed, the review it is out for, and how the project's checks stand —
// green, red, running, read from CI, and never run at all.

/**
 * The reviews the forge last said were open, as the extension keeps them: a
 * number and a title over what the checks and the verdicts came to, and since
 * when each has been open.
 *
 * One list, drawn twice — down the side, and as the first of them on the
 * ACTIONS page of the agent whose task it names. Two lists would let the two
 * drawings disagree about what a review says, which is exactly what taking the
 * page's row apart out of the side's drawn title used to do.
 *
 * Four of them for three drawn: the last is open on another project, and the
 * side you are looking at is `checkout`'s. One poll serves every reader, so
 * what comes back is every project's — and the proof that the side narrows it
 * is that `#512` is in this list and not on the screen, with the heading
 * counting three rather than four.
 */
const REVIEWS: readonly ListRowView[] = [
  {
    section: 'review.open',
    id: 'github.com/acme/checkout#418',
    label: '#418',
    title: 'stripe v15',
    note: 'acme/checkout  stripe-v15',
    project: 'checkout',
    marks: [{ text: 'draft', tone: 'quiet' }],
    figures: [
      { text: '✗ checks', tone: 'bad' },
      { text: 'review required', tone: 'quiet' },
    ],
    age: { since: NOW - 5 * 3_600_000, says: 'open' },
    links: [{ title: 'review #418', url: 'https://github.com/acme/checkout/pull/418' }],
    task: 'checkout/stripe-v15',
  },
  {
    section: 'review.open',
    id: 'github.com/acme/checkout#412',
    label: '#412',
    title: 'retry refunds once',
    note: 'acme/checkout  retry-refunds',
    project: 'checkout',
    marks: [
      { text: 'open', tone: 'quiet' },
      { text: 'ready', tone: 'good' },
    ],
    figures: [
      { text: '✓ checks', tone: 'good' },
      { text: 'approved', tone: 'good' },
    ],
    age: { since: NOW - 26 * 3_600_000, says: 'open' },
    links: [{ title: 'review #412', url: 'https://github.com/acme/checkout/pull/412' }],
  },
  {
    section: 'review.open',
    id: 'github.com/acme/checkout#77',
    label: '#77',
    title: 'bump zod',
    note: 'acme/checkout  bump-zod',
    project: 'checkout',
    marks: [
      { text: 'open', tone: 'quiet' },
      { text: 'you', tone: 'warning' },
    ],
    figures: [{ text: '⋯ checks', tone: 'quiet' }],
    age: { since: NOW - 40 * 60_000, says: 'open' },
    links: [{ title: 'review #77', url: 'https://github.com/acme/checkout/pull/77' }],
  },
  {
    section: 'review.open',
    id: 'github.com/acme/infra#512',
    label: '#512',
    title: 'rotate the deploy key',
    note: 'acme/infra  rotate-key',
    project: 'infra',
    marks: [{ text: 'open', tone: 'quiet' }],
    figures: [{ text: '✓ checks', tone: 'good' }],
    age: { since: NOW - 3 * 3_600_000, says: 'open' },
    links: [{ title: 'review #512', url: 'https://github.com/acme/infra/pull/512' }],
  },
]

/** An agent that has done nothing yet: the page says so, rather than looking green. */
function nothingYet(): ActionsView {
  return {
    ...actions(),
    branch: null,
    ahead: 0,
    dirty: 0,
    commit: null,
    mine: [],
    others: [],
    checks: [
      check('format', { run: 'pnpm exec biome ci .' }),
      check('types', { run: 'pnpm exec tsc --noEmit' }),
      check('tests', { run: 'pnpm vitest run', needs: ['types'] }),
    ],
    rollup: 'unknown',
    running: null,
  }
}

/**
 * Where the full checks are batched: the agent ran the commit hook and the
 * tests its change touches, and the full checks wait for the batch.
 */
function relatedOnly(): ActionsView {
  return {
    ...green(),
    checks: [
      check('pre-commit', {
        run: 'sh .githooks/pre-commit',
        state: 'passed',
        seconds: 5.2,
        at: NOW - 70_000,
      }),
      check('format', { run: 'pnpm exec biome ci .' }),
      check('types', { run: 'pnpm exec tsc --noEmit' }),
      check('tests', { run: 'node scripts/coverage.ts' }),
      check('related', {
        run: 'pnpm run test:related',
        state: 'passed',
        required: false,
        seconds: 41,
        at: NOW - 60_000,
        counts: [{ label: 'passed', count: 412, tone: 'good' }],
      }),
    ],
    rollup: 'unknown',
    pending: 'related tests passed, full run pending',
  }
}

/**
 * A project whose CI is mostly things this machine is not: two steps that run
 * here, three that do not, and two the reading could not place as checks at all.
 *
 * What runs here is the whole of the top of the page; the rest is one fold with
 * a count on it, and the reason for each row is inside it rather than printed at
 * anybody. One of them is a person's own answer rather than the reading's.
 */
function ciCannotRunHere(): ActionsView {
  return {
    ...green(),
    checks: [
      check('format', {
        run: 'pnpm exec biome ci .',
        state: 'passed',
        seconds: 2.4,
        at: NOW - 6 * 60_000,
        counts: [{ label: 'files checked', count: 493, tone: 'quiet' }],
      }),
      check('types', {
        run: 'pnpm exec tsc --noEmit',
        state: 'passed',
        seconds: 31,
        at: NOW - 60_000,
      }),
      check('integration', {
        run: 'pnpm vitest run test/integration',
        skip: 'its job needs service containers, which only CI has',
        required: false,
      }),
      check('e2e', {
        run: 'pnpm playwright test',
        skip: 'it uses something only the runner knows',
        required: false,
      }),
      check('coverage', {
        run: 'pnpm coverage',
        skip: 'you turned it off here',
        chosen: false,
        required: false,
      }),
    ],
    unread: [
      'release › publish is the action actions/setup-node@v4, which only the runner can run',
      'release › npm publish ships something rather than checking it',
    ],
    source: 'read from .github/workflows/ci.yml',
  }
}

/** The page with one check open on what it printed, scrolled to where it is. */
function openCheck(state: AppState, task: string, check: string, scroll = 0): AppState {
  return { ...toggleCheck(state, task, check), actionsScroll: scroll }
}

/**
 * A program that draws its own conversation on the alternate screen: every
 * row of it repainted in place, the scrollback its own and nobody else's.
 * What the window has of it is exactly this, and never a line more.
 */
const alternateScreen = [
  '╭──────────────────────────────────────────────────────────────╮',
  '│ ✻ Refund emails                                              │',
  '╰──────────────────────────────────────────────────────────────╯',
  '',
  '> the ledger is the only place a refund is final',
  '',
  '● I read src/refunds.ts and src/ledger.ts. The gateway call is',
  '  fire-and-forget, so a refund that fails there is still marked',
  '  refunded in our own table.',
  '  ⎿ Read src/refunds.ts (212 lines)',
  '  ⎿ Read src/ledger.ts (96 lines)',
  '',
  '● Moving the write behind the ledger’s acknowledgement.',
  '  ⎿ Edit src/refunds.ts  +18 −6',
  '',
  '╭──────────────────────────────────────────────────────────────╮',
  '│ >                                                            │',
  '╰──────────────────────────────────────────────────────────────╯',
  '  ? for shortcuts',
].join('\n')

/**
 * A morning's agents: one of every kind there is.
 *
 * Shared rather than written out per scenario, because seven screens are drawn
 * from it — the list itself, and an agent of it opened in turn
 * (`onEveryHarness`) — and the whole point of those is that the window
 * round them does not change. A list copied four times is a sidebar that quietly differs between
 * two pictures of the same window.
 */
const kinds: TaskSnapshot[] = [
  {
    task: 'checkout/agent-spend',
    state: 'working',
    title: 'Agent spend invisible because the spend manager filters by project',
    lane: 'checkout/agent-spend/agent',
  },
  {
    task: 'checkout/notes-design',
    state: 'blocked',
    reason: IDLE_REASON,
    title: 'Update notes panel to match the new agent rows',
    lane: 'checkout/notes-design/agent',
  },
  {
    task: 'checkout/stripe-v15',
    state: 'blocked',
    lane: 'checkout/stripe-v15/agent',
    waiting: true,
    approval: { tool: 'bash', summary: 'npm i stripe@15' },
  },
  { task: 'checkout/reload', state: 'failed', reason: 'agent exited with code 1' },
  {
    task: 'checkout/refunds',
    state: 'blocked',
    reason: IDLE_REASON,
    // Its agent said so: finished, not idle.
    finished: { by: 'agent', summary: 'Refunds charge once, with a test' },
  },
  { task: 'checkout/queue', state: 'queued' },
  { task: 'checkout/later', state: 'parked' },
]

/** The same morning's money, so every screen drawn from `kinds` agrees about it. */
const morning = {
  spend: {
    tokens: 900_000,
    usd: 1.9,
    hasCost: true,
    byTask: {
      'checkout/agent-spend': { tokens: 600_000, usd: 5.73 },
      'checkout/stripe-v15': { tokens: 300_000, usd: 1.26 },
    },
  },
}

// ── an agent's lane, as Pi Durable draws it ────────────────────────────────
//
// Every agent runs on Pi Durable, and its lane is Tade's own drawing of the
// conversation (`durable/src/draw.ts`). The screens below run that drawing over
// a turn rather than copy what it once looked like, so a picture cannot fall
// behind the lane. Each is drawn to the rows the pane actually has — nineteen,
// or fourteen where Tade's approval card takes the bottom of it — because a
// lane longer than its pane is a picture of a window with its first lines cut
// off.

/**
 * A durable lane drawn over one turn: what was asked, then what was said, at
 * `now` into it, the width of the pane `openOn` opens and `rows` high.
 */
function durableLane(
  asked: string,
  model: string,
  said: readonly [number, Parameters<typeof signalled>[1]][],
  now: number,
  rows = 19,
): string {
  let screen = withStatus(emptyScreen('/w'), { model })
  screen = laneDrawn(laneDrawn(screen, { kind: 'typed', text: asked }), {
    kind: 'you',
    text: asked,
  })
  for (const [at, one] of said) screen = signalled(screen, one, at)
  const { print, live } = laneFrame(
    { ...screen, framed: true, focused: false },
    89,
    rows,
    paintFor(true),
    now,
  )
  return [...print, ...live].join('\n')
}

/** The notes panel, its turn over and the agent waiting for what you say next. */
const durableOnNotes = durableLane(
  'the notes panel should read like the agent rows do now',
  'claude-opus-5',
  [
    [0, { type: 'turn_started' }],
    [
      3_000,
      {
        type: 'message',
        text: 'The rows went to two lines each in 4f2a1c9 — a name, and what it is doing. The notes panel is still one line and a date.',
      },
    ],
    [
      4_000,
      { type: 'tool_call', callId: '1', tool: 'read', input: { path: '/w/src/view/notes.ts' } },
    ],
    [5_000, { type: 'tool_result', callId: '1', ok: true, summary: '' }],
    [
      9_000,
      {
        type: 'tool_call',
        callId: '2',
        tool: 'edit',
        input: { path: '/w/src/view/notes.ts', oldText: 'a\nb', newText: 'a\nb\nc\nd\ne' },
      },
    ],
    [10_000, { type: 'tool_result', callId: '2', ok: true, summary: '' }],
    [
      14_000,
      {
        type: 'message',
        text: 'A note is two lines now, like an agent: its headline, then who said it and when.',
      },
    ],
    [15_000, { type: 'usage', input: 22_000, output: 1_400 }],
    [16_000, { type: 'idle' }],
  ],
  60_000,
)

/**
 * The stripe upgrade, held at the install it wants to run: the same command
 * Tade's approval card under it is holding for you to allow once or deny.
 */
const durableAsking = durableLane(
  'upgrade stripe to v15',
  'gpt-6-astra',
  [
    [0, { type: 'turn_started' }],
    [
      4_000,
      {
        type: 'message',
        text: 'The webhook signature API changed in v15: constructEvent takes the raw body and a header, not the parsed event.',
      },
    ],
    [
      5_000,
      { type: 'tool_call', callId: '1', tool: 'read', input: { path: '/w/src/webhooks.ts' } },
    ],
    [6_000, { type: 'tool_result', callId: '1', ok: true, summary: '' }],
    [
      12_000,
      {
        type: 'tool_call',
        callId: '2',
        tool: 'edit',
        input: { path: '/w/src/webhooks.ts', oldText: 'a\nb', newText: 'a\nb\nc\nd\ne\nf' },
      },
    ],
    [13_000, { type: 'tool_result', callId: '2', ok: true, summary: '' }],
    [
      20_000,
      { type: 'tool_call', callId: '3', tool: 'bash', input: { command: 'npm i stripe@15' } },
    ],
    [
      20_000,
      {
        type: 'permission_request',
        requestId: 'p1',
        tool: 'bash',
        input: { command: 'npm i stripe@15' },
        summary: 'npm i stripe@15',
      },
    ],
  ],
  30_000,
  14,
)

/** Refunds, which it finished: what it did and said, and the line to type on at rest. */
const durableFinished = durableLane(
  'a refund must reach the card exactly once, retries or not',
  'gpt-6-luna',
  [
    [0, { type: 'turn_started' }],
    [
      5_000,
      {
        type: 'message',
        text: 'A retry sent the refund again because the write came before the ledger said yes.',
      },
    ],
    [6_000, { type: 'tool_call', callId: '1', tool: 'read', input: { path: '/w/src/refunds.ts' } }],
    [7_000, { type: 'tool_result', callId: '1', ok: true, summary: '' }],
    [
      15_000,
      {
        type: 'tool_call',
        callId: '2',
        tool: 'edit',
        input: { path: '/w/src/refunds.ts', oldText: 'a\nb', newText: 'a\nb\nc\nd\ne\nf' },
      },
    ],
    [16_000, { type: 'tool_result', callId: '2', ok: true, summary: '' }],
    [
      25_000,
      {
        type: 'tool_call',
        callId: '3',
        tool: 'bash',
        input: { command: 'pnpm vitest run test/refunds.test.ts' },
      },
    ],
    [34_000, { type: 'tool_result', callId: '3', ok: true, summary: '11 passed' }],
    [
      38_000,
      {
        type: 'message',
        text: 'The write waits for the ledger’s acknowledgement now, and a test sends the same refund twice.',
      },
    ],
    [39_000, { type: 'usage', input: 31_000, output: 2_100 }],
    [41_000, { type: 'idle' }],
  ],
  120_000,
)

/**
 * Tade's own agent on Pi Durable, on webhook retries. Its lane is Tade's
 * drawing of the conversation, and this is that drawing (`durable/src/draw.ts`)
 * run over the turn rather than a copy of it, so the picture cannot fall behind
 * the lane: what you said on its band, its answers after `●`, the calls between
 * them folded to one line, what it is doing now and for how long, and the line
 * you type on with the status under it.
 */
export const durableOnRetries = ((): string => {
  const asked = 'retry a webhook that failed, with backoff, at most five times'
  let screen = withStatus(emptyScreen('/w'), { model: 'claude-opus-5-5' })
  screen = laneDrawn(laneDrawn(screen, { kind: 'typed', text: asked }), {
    kind: 'you',
    text: asked,
  })
  const said: [number, Parameters<typeof signalled>[1]][] = [
    [0, { type: 'turn_started' }],
    [
      6_000,
      {
        type: 'message',
        text: 'Failed deliveries are dropped after the first try. I will queue them with a delay that doubles, and stop at five.',
      },
    ],
    [
      7_000,
      {
        type: 'tool_call',
        callId: '1',
        tool: 'read',
        input: { path: '/w/src/webhooks/deliver.ts' },
      },
    ],
    [8_000, { type: 'tool_result', callId: '1', ok: true, summary: '214 lines' }],
    [
      20_000,
      {
        type: 'tool_call',
        callId: '2',
        tool: 'edit',
        input: {
          path: '/w/src/webhooks/deliver.ts',
          oldText: 'a\nb\nc',
          newText: 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl',
        },
      },
    ],
    [22_000, { type: 'tool_result', callId: '2', ok: true, summary: '' }],
    [
      30_000,
      {
        type: 'tool_call',
        callId: '3',
        tool: 'edit',
        input: { path: '/w/src/webhooks/queue.ts', oldText: 'x', newText: 'x\ny\nz\nw\nv\nu' },
      },
    ],
    [31_000, { type: 'tool_result', callId: '3', ok: true, summary: '' }],
    [
      40_000,
      {
        type: 'tool_call',
        callId: '4',
        tool: 'bash',
        input: { command: 'pnpm vitest run test/webhooks' },
      },
    ],
    [52_000, { type: 'tool_result', callId: '4', ok: true, summary: '14 passed' }],
    [
      60_000,
      {
        type: 'message',
        text: 'Retries are queued, back off from **30 seconds** and stop at five, and the fifth failure is written down rather than dropped.',
      },
    ],
    [61_000, { type: 'usage', input: 38_000, output: 2_400 }],
    [62_000, { type: 'context', tokens: 41_000, percent: 4 }],
    [
      64_000,
      {
        type: 'tool_call',
        callId: '5',
        tool: 'write',
        input: { path: '/w/test/webhooks/deliver.test.ts', content: 'a\n'.repeat(40) },
      },
    ],
  ]
  for (const [at, one] of said) screen = signalled(screen, one, at)
  // The pane's width and rows (`openOn`), at seventy seconds into the turn. In the window, which
  // says its model and context over it, and with the window's keyboard on the list beside it.
  const { print, live } = laneFrame(
    { ...screen, framed: true, focused: false },
    89,
    19,
    paintFor(true),
    70_000,
  )
  return [...print, ...live].join('\n')
})()

/**
 * The window's own agent, stripe-v15, as its Pi Durable lane draws it: what it was asked, what it
 * found, the calls folded to a line, and the install it wants to run held for Tade to allow — the
 * card the window draws over it. The real drawing (`durable/src/draw.ts`) run over the turn, at
 * the width of the window's pane less the bar down its right.
 */
export const durableOnStripe = ((): string => {
  const asked = 'upgrade stripe to v15 and fix whatever the upgrade breaks'
  let screen = withStatus(emptyScreen('/w'), { model: 'claude-opus-5' })
  screen = laneDrawn(laneDrawn(screen, { kind: 'typed', text: asked }), {
    kind: 'you',
    text: asked,
  })
  const said: [number, Parameters<typeof signalled>[1]][] = [
    [0, { type: 'turn_started' }],
    [
      4_000,
      {
        type: 'message',
        text: 'v15 changed how webhooks are signed: `src/webhooks.ts` needs the new `constructEvent`.',
      },
    ],
    [
      5_000,
      { type: 'tool_call', callId: '1', tool: 'read', input: { path: '/w/src/webhooks.ts' } },
    ],
    [6_000, { type: 'tool_result', callId: '1', ok: true, summary: '' }],
    [
      12_000,
      {
        type: 'tool_call',
        callId: '2',
        tool: 'edit',
        input: {
          path: '/w/src/webhooks.ts',
          oldText: 'a\nb\nc\nd',
          newText: 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl',
        },
      },
    ],
    [13_000, { type: 'tool_result', callId: '2', ok: true, summary: '' }],
    [
      20_000,
      { type: 'tool_call', callId: '3', tool: 'bash', input: { command: 'npm i stripe@15' } },
    ],
    [
      20_000,
      {
        type: 'permission_request',
        requestId: 'p1',
        tool: 'bash',
        input: { command: 'npm i stripe@15' },
        summary: 'npm i stripe@15',
      },
    ],
  ]
  for (const [at, one] of said) screen = signalled(screen, one, at)
  const { print, live } = laneFrame(
    { ...screen, framed: true, focused: false },
    87,
    19,
    paintFor(true),
    45_000,
  )
  return [...print, ...live].join('\n')
})()

/**
 * The morning with a lane to open on each kind of agent: `kinds`, its finished
 * agent still in its lane, and two more at work — with those first, where the
 * list has room for them. Every agent opened is drawn from this one list, so
 * the window round each is the same window.
 */
const refunds = kinds.find((one) => one.task === 'checkout/refunds')
const onEveryHarness: TaskSnapshot[] = [
  ...kinds.slice(0, 3),
  ...(refunds ? [{ ...refunds, lane: 'checkout/refunds/agent' }] : []),
  {
    task: 'checkout/receipts',
    state: 'working',
    title: 'Receipts print the tax rate of today, not of the order',
    lane: 'checkout/receipts/agent',
  },
  {
    task: 'checkout/webhook-retries',
    state: 'working',
    title: 'Retry failed webhooks with backoff',
    lane: 'checkout/webhook-retries/agent',
  },
  ...kinds.slice(3).filter((one) => one !== refunds),
]

/**
 * The window with one of `onEveryHarness` open on its lane.
 *
 * The state is the same window every time — the same seven agents, the same
 * folded sections, the same morning's money — and the only difference is which
 * row was clicked: `focusTask` marks it in the list and opens its lane in the
 * pane. `hover` is on that row too, because the pointer is where the click was.
 *
 * `route` is what the agent is configured to run and `vitals` is what its
 * harness says it is actually on, which are not the same string: Pi Durable is
 * told `claude-code/claude-opus-5` and reports `claude-opus-5`.
 */
function openOn(
  task: string,
  screen: string,
  on: {
    harness: string
    model: string
    reports: string
    provider: string
    credential: string
    context: number | null
    /** How hard it thinks, or null for a harness with no levels to choose. */
    thinking?: string | null
    /** What its harness lets a person ask of it; absent, everything is offered. */
    offers?: AgentOffers
    /** The sign-in it runs as, where its harness has said (`Frame['account']`). */
    account?: Frame['account']
  },
): Pick<Scenario, 'state' | 'frame'> {
  return {
    state: {
      ...focusTask(withTasks(withProjects(initialState(), ['checkout']), onEveryHarness), task),
      folded: ['changes', 'files', 'where'],
      hover: { kind: 'task', task },
    },
    frame: frame({
      ...morning,
      screen,
      route: {
        harness: on.harness,
        model: on.model,
        thinking: on.thinking === undefined ? 'high' : on.thinking,
        provider: on.provider,
        credential: on.credential,
      },
      vitals: {
        model: on.reports,
        thinking: on.thinking === undefined ? 'high' : on.thinking,
        contextPercent: on.context,
      },
      ...(on.offers ? { offers: on.offers } : {}),
      ...(on.account ? { account: on.account } : {}),
    }),
  }
}

export const AGENT_SCREENS: Scenario[] = [
  {
    name: 'what-an-agent-has-done',
    about:
      'The ACTIONS tab beside an agent’s screen: the commits that carry its own task’s trailer, kept apart from everybody else’s, with what each touched; what is changed and not committed, and whose that is; the review it is out for; and how the project’s own checks stand at the commit in hand — what each ran, how long it took, and what it counted. The tests are red, and the failing file is on the page. The REVIEWS section down the side is every review that is open, from the same poll.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({
      actions: {
        ...actions(),
        review: REVIEWS[0] ?? null,
      },
      lists: [
        { id: 'review.open', title: 'REVIEWS', problem: null, summarises: true, rows: REVIEWS },
      ],
    }),
  },
  {
    name: 'a-check-that-failed-opened',
    about:
      'The failing check opened where it is: what it ran, what it counted, the files it named, and the last of what it printed — read on the page rather than in the conversation, which is where you were going next anyway. The whole log is still one button away.',
    state: openCheck(viewActions(base(), 'checkout/stripe-v15'), 'checkout/stripe-v15', 'tests', 7),
    frame: frame({ actions: actions() }),
  },
  {
    name: 'an-agent-that-is-green',
    about:
      'The same page with everything green: three commits of its own, nothing outstanding, and every check passed — one of them carried over from the commit before, because the bytes it read are the bytes this commit holds. `unknown` never becomes green by silence, so a page that says green is a page where somebody ran them.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({ actions: green() }),
  },
  {
    name: 'checks-running-now',
    about:
      'A run watched as it goes: which check is running, how long it has been going, how many are done — written down by whoever started it, so an agent’s own run is watched the same way the button’s is.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({ actions: running() }),
  },
  {
    name: 'an-agent-with-nothing-yet',
    about:
      'An agent that has not committed anything yet: no commits of its own, nothing changed, and checks nobody has run — said as unknown, which is not the same as fine.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({ actions: nothingYet() }),
  },
  {
    name: 'checks-related-passed-full-pending',
    about:
      'Where the full checks are batched, an agent runs the commit hook and the tests its change touches before it commits, and the window runs the full checks once a batch, on HEAD. The related run is a look at a few tests and never the suite, so the heading says so in as many words — related tests passed, full run pending — and is not green until the full checks have run at this tree.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({ actions: relatedOnly() }),
  },
  {
    name: 'checks-read-from-ci',
    about:
      'What this project checks is read out of the workflow that runs on every change — nothing of Tade\u2019s is in the repository, and nothing had to be adopted. Two of the three run here and are the page; the third is a step CI runs and this machine cannot, which keeps its place behind the fold rather than a sentence on it, and is out of what a local run adds up to because a rollup is what ran here.',
    state: viewActions(base(), 'checkout/stripe-v15'),
    frame: frame({
      actions: {
        ...nothingYet(),
        checks: [
          check('format', { run: 'biome ci .' }),
          check('tests', { run: 'pnpm vitest run' }),
          check('integration', {
            run: 'pnpm vitest run test/integration',
            skip: 'cannot run here: its job needs service containers, which only CI has',
            required: false,
          }),
        ],
        source: 'read from .github/workflows/ci.yml',
      },
    }),
  },
  {
    name: 'checks-ci-cannot-run-here',
    about:
      'A project whose CI is mostly things this machine is not. What Tade runs here is the page; everything else is one fold, opened here, where each row says in a few words why it is not run — a job that needs service containers, a step that interpolates a secret, and one somebody turned off, which is the other reason and is a person’s. `run here` on any of them moves it across, and what it writes is one key in Tade’s own config under the project: nothing is ever put in the repository. The last two rows are steps the reading could not call checks at all, named because Tade checking less than CI does is only safe while it says so.',
    state: toggleSection(viewActions(base(), 'checkout/stripe-v15'), NOT_HERE, true),
    frame: frame({ actions: ciCannotRunHere() }),
  },
  {
    name: 'every-kind-of-agent',
    about:
      'One agent of each kind, told apart by shape as well as colour: working turns, idle, waiting on you, failed, finished, not running, parked. Each agent is a two-line tab — its name, and what it is doing — with room around it: long names end in …, the one you are on has an accent, and the one under the pointer is lit with its close and menu.',
    state: {
      ...focusTask(
        withTasks(withProjects(initialState(), ['checkout']), kinds),
        'checkout/notes-design',
      ),
      folded: ['changes', 'files', 'where'],
      hover: { kind: 'task', task: 'checkout/stripe-v15' },
    },
    frame: frame(morning),
  },
  {
    name: 'an-agent-on-an-account',
    about:
      'The same window with the idle agent clicked instead: its Pi Durable lane has finished its turn and waits at the line you type on. Along the top, beside its model, the account it runs as and what is left of that plan’s fullest window — a menu that moves it to another.',
    ...openOn('checkout/notes-design', durableOnNotes, {
      harness: 'durable',
      model: 'claude-code/claude-opus-5',
      reports: 'claude-opus-5',
      provider: 'claude-code',
      credential: 'signed in',
      context: 63,
      account: { label: '@personal', left: { percent: 62, window: '5h' }, movable: true },
    }),
  },
  {
    name: 'an-agent-asking-to-run-a-command',
    about:
      'The same window again with the agent that wants you clicked: the last thing in its lane is the command it asked to run — which is the command in Tade’s card under it, waiting for you to allow it once or deny it.',
    ...openOn('checkout/stripe-v15', durableAsking, {
      harness: 'durable',
      model: 'openai-codex/gpt-6-astra',
      reports: 'gpt-6-astra',
      provider: 'openai-codex',
      credential: 'signed in',
      context: 22,
      account: { label: 'default', left: { percent: 88, window: '7d' }, movable: true },
    }),
  },
  {
    name: 'an-agent-that-finished',
    about:
      'The same window with the finished agent clicked: what was asked, what it did and said, how long the turn took, and its line to type on at rest — on a ChatGPT plan rather than Claude, which the model along the top says.',
    ...openOn('checkout/refunds', durableFinished, {
      harness: 'durable',
      model: 'openai-codex/gpt-6-luna',
      reports: 'gpt-6-luna',
      provider: 'openai-codex',
      credential: 'signed in',
      context: 34,
    }),
  },
  {
    name: 'an-agent-on-pi-durable',
    about:
      'The same window with Tade’s own agent on Pi Durable clicked. Its lane is Tade’s drawing of the conversation: what you said, its answers, the calls between them folded to a line, what it is doing now and for how long, and the box you type in with what the window does not already say under it — its time and tokens.',
    ...openOn('checkout/webhook-retries', durableOnRetries, {
      harness: 'durable',
      model: 'claude-code/claude-opus-5-5',
      reports: 'claude-opus-5-5',
      provider: 'claude-code',
      credential: 'signed in',
      context: null,
    }),
  },
  {
    name: 'a-shell-beside-the-agent',
    about:
      'An agent and its shell side by side: a divider to drag, and on the shell’s half its name, swap, turn and close.',
    state: {
      ...splitPane(base(), 'checkout/stripe-v15', 'checkout/stripe-v15/shell', 'beside'),
      keyboard: 'pane',
    },
    // Both halves as a lane that size would really hold. A lane is resized to
    // the pane it is drawn in (`fitLane`), so a shell beside an agent has
    // about forty columns and has wrapped its own output to them — canning
    // the wide screen here would draw a window whose text runs off the edge,
    // which is a picture of a bug Tade does not have.
    frame: frame({
      screen: [
        '',
        '  ● Upgrading stripe to v15: the webhook',
        '    signature API changed.',
        '',
        '  ▸ Read src/webhooks.ts',
        '  ▸ Edit src/webhooks.ts  +12 −4',
        '  ▸ bash npm i stripe@15',
      ].join('\n'),
      splitScreen: [
        'checkout $ git diff --stat',
        ' src/webhooks.ts | 16 ++++++-----',
        ' 1 file changed, 12 insertions(+),',
        ' 4 deletions(-)',
        'checkout $ ',
      ].join('\n'),
    }),
  },
  {
    name: 'an-agent-not-running',
    about:
      'An agent that stopped before anything said it was finished: drawn as stopped, never as finished, and one button opens it again.',
    state: unfinished(focusTask(base(), 'search/pagination'), 'search/pagination'),
    frame: frame({ screen: '', changes: [] }),
  },
  {
    name: 'a-pane-that-scrolls-itself',
    about:
      'An agent whose program took the whole screen and answers the wheel itself: the column down its right is a dashed rule rather than a bar, because the window cannot say how much there is, how much is in view, or where in it you are — and a thumb drawn from numbers nobody has is the one thing worse than no thumb. It is not a handle either: nothing lights on it and nothing can be dragged.',
    state: focusTask(base(), 'checkout/refunds'),
    // What such a lane really reports: its screen is all there is — nothing
    // scrolled off was kept — so `lines` is the rows it was drawn in, and the
    // driver says the scrolling is the lane's. Kinder numbers here (a deep
    // scrollback the program does not have) would draw a bar that works in a
    // picture and never on a machine.
    frame: frame({
      screen: alternateScreen,
      paneScreen: { lines: 19, cursor: { back: 0, column: 2 }, scrolling: 'lane' },
      route: { harness: 'claude', model: 'claude-opus-5', provider: 'anthropic' },
      vitals: { model: 'claude-opus-5', thinking: 'high', contextPercent: 41 },
    }),
  },
  {
    name: 'an-agent-serving-a-page',
    about:
      'An agent whose lanes are serving a dev server: under GIT, each page it serves is a link that opens in the browser, and a link in the terminal’s own sense too. The pointer is on the first.',
    state: {
      ...toggleSection(toggleSection(base(), 'files'), 'changes'),
      hover: { kind: 'link', url: 'http://localhost:5173' },
    },
    frame: frame({
      where: {
        repo: '~/src/checkout',
        branch: 'tade/stripe-v15',
        base: 'main',
        worktree: '~/.tade/worktrees/checkout-stripe-v15',
        path: '/Users/me/.tade/worktrees/checkout-stripe-v15',
        servers: [5173, 6006],
      },
    }),
  },
  {
    name: 'the-finished-agents-hidden',
    about:
      'The AGENTS heading with two letters beside its +, each narrower than it: H, filled in here because the agents that have finished are hidden, and X, which closes them. The pointer is on the H.',
    state: {
      ...toggleDone(finished()),
      hover: { kind: 'action', name: 'toggle-done' },
    },
    frame: frame(),
  },
]
