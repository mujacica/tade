import { IDLE_REASON, type JobShown, noRuntime } from '@tade/core/pure'
import type { JobRead } from '@tade/web'
import {
  focusTask,
  initialState,
  setDictation,
  type TaskSnapshot,
  toggleSection,
  withProjects,
  withTasks,
  withTerminals,
} from '../../../src/model.ts'
import { backgroundPanel } from '../../../src/panels/background/state.ts'
import {
  imageMenuItems,
  menuPanel,
  projectMenuItems,
  projectsMenuItems,
} from '../../../src/panels/menu/state.ts'
import { findPanel, keysPanel, notePanel } from '../../../src/panels/small/state.ts'
import {
  emptyTranscript,
  fromThinker,
  problem,
  type Transcript,
  tadeDid,
  thinking,
  threadAsked,
  youSaid,
} from '../../../src/transcript.ts'
import { readKey, scrollKey } from '../../../src/view/approval.ts'
import { teamItems } from '../../../src/wire/orchestrators.ts'
import { durableOnStripe } from './agents.ts'
import { agentScreen, base, frame, NOW, nowAt, type Scenario, tasks, utcDate } from './fixtures.ts'

/**
 * Standing on an agent whose screen is quiet, which is where you are whenever
 * you are reading the conversation: focus is never nowhere in a project that
 * has agents in it (`refocus`), so a scenario that put it nowhere to keep the
 * pane out of the way was drawing a window nobody can be in.
 */
const quietPane = () => focusTask(base(), 'checkout/refunds')

/** A project with nothing started in it: its own checkout, its files, no spend. */
const emptyProjectFrame = frame({
  screen: '',
  changes: [],
  notes: [],
  base: null,
  where: {
    repo: '~/src/checkout',
    branch: 'main',
    base: null,
    worktree: null,
    path: '/Users/me/src/checkout',
  },
  files: [
    { path: 'src', name: 'src', depth: 0, folder: true, open: false },
    { path: 'test', name: 'test', depth: 0, folder: true, open: false },
    { path: 'package.json', name: 'package.json', depth: 0, folder: false, open: false },
    { path: 'README.md', name: 'README.md', depth: 0, folder: false, open: false },
  ],
  // Nothing counted and nothing run, and Tade has looked: a day with no bill
  // and no figure to give, so the strip draws no cost for it (`costToday`).
  spend: { tokens: 0, usd: 0, hasCost: false, byTask: {}, runtime: noRuntime() },
})

// The window itself: the side, the middle, the terminals along the bottom,
// and the line you talk to Tade on.
//
// What is here is the chrome rather than any one subject — where the panes
// are, what the pointer lights, what a first open looks like, and what the
// window does with no room.

/**
 * Four projects in four different states: one with agents at work, one whose
 * agent went quiet without anybody saying it was finished, one holding queued
 * work somebody has to decide about, and one where everything asked for is
 * done. What the tabs along the top are for.
 */
const inFourProjects = () =>
  withTasks(withProjects(initialState(), ['checkout', 'search', 'infra', 'docs']), FOUR_PROJECTS)

const FOUR_PROJECTS: TaskSnapshot[] = [
  ...tasks.slice(0, 2),
  { task: 'search/rankings', state: 'blocked', reason: IDLE_REASON },
  {
    task: 'infra/rotate-keys',
    state: 'queued',
    by: 'orchestrator',
    queued: {
      state: {
        kind: 'held',
        on: 'infra/bump-node',
        because: 'infra/bump-node failed: the image no longer builds',
      },
      after: [{ task: 'infra/bump-node', why: 'both change the Dockerfile' }],
      prompt: 'Rotate the deploy keys and put the new ones in the secret store.',
      touches: ['deploy/'],
      at: null,
    },
  },
  {
    task: 'infra/tidy-logs',
    state: 'queued',
    by: 'orchestrator',
    queued: {
      state: { kind: 'waiting', on: ['infra/rotate-keys'] },
      after: [{ task: 'infra/rotate-keys', why: 'it writes the log shipper’s key' }],
      prompt: 'Drop the log lines nobody reads.',
      touches: ['deploy/logs.ts'],
      at: null,
    },
  },
  {
    task: 'infra/prune-images',
    state: 'queued',
    queued: {
      state: { kind: 'ready' },
      after: [],
      prompt: 'Prune the images nothing runs any more.',
      touches: [],
      at: null,
    },
  },
  { task: 'docs/api-reference', state: 'merged' },
  {
    task: 'docs/readme-pictures',
    state: 'blocked',
    reason: IDLE_REASON,
    finished: { by: 'agent', summary: 'The pictures are redrawn and committed' },
  },
]

/**
 * The same four projects with eight more opened beside them, which is more
 * than any ordinary terminal has room for. Nothing has been asked of the eight:
 * what these screens are about is the row, not what is in them.
 */
const inTwelveProjects = () =>
  withTasks(
    withProjects(initialState(), [
      'checkout',
      'search',
      'infra',
      'docs',
      'payments',
      'billing',
      'identity',
      'mobile',
      'analytics',
      'platform',
      'ledger',
      'webhooks',
    ]),
    [
      ...FOUR_PROJECTS,
      // The twelfth, and the one with no room: an agent waiting on a decision
      // in a project whose tab is in the `⋯`. The whole claim of a tab is that
      // this says so wherever you are standing, so the `⋯` carries it.
      {
        task: 'webhooks/signing-keys',
        state: 'blocked',
        lane: 'webhooks/signing-keys/agent',
        waiting: true,
        approval: { tool: 'bash', summary: 'openssl genpkey -algorithm ed25519' },
      },
    ],
  )

/** An agent, and a command of it that no card shows at once. */
const LONG_ASK = [
  'checkout/stripe-v15',
  {
    tool: 'bash',
    summary: `for path in \\\n${Array.from(
      { length: 40 },
      (_, n) => `  packages/billing/src/webhooks/handler-${n}.ts`,
    ).join(' \\\n')}; do sed -i 's/constructEvent/constructEventAsync/' "$path"; done`,
    id: 'req-40',
  },
] as const

const askingAtLength = () => {
  const state = base()
  const [task, approval] = LONG_ASK
  return {
    ...state,
    panes: state.panes.map((pane) => (pane.task === task ? { ...pane, approval } : pane)),
  }
}

const BACKGROUND_JOBS: JobShown[] = [
  {
    id: 'j-4c1e9a',
    kind: 'command',
    what: 'Watch tade CI on 46b3b4202',
    at: NOW - 6 * 60_000,
    limit: 1_800,
    outcome: 'running',
    ended: null,
    last: 'checks: 3 of 5 done · types ✓ · tests running',
  },
  {
    id: 'j-7d20b3',
    kind: 'helper',
    what: 'Find what fills the disk',
    at: NOW - 95_000,
    limit: null,
    outcome: 'running',
    ended: null,
    last: '',
  },
  {
    id: 'j-0a93f2',
    kind: 'command',
    what: 'typecheck harbor-web',
    at: NOW - 14 * 60_000,
    limit: 1_800,
    outcome: 'ok',
    ended: { at: NOW - 11 * 60_000, how: 'finished', said: 'exit 0' },
    last: 'Found 0 errors.',
  },
  {
    id: 'j-5b71ce',
    kind: 'command',
    what: 'pnpm test in parcel-api',
    at: NOW - 52 * 60_000,
    limit: 1_800,
    outcome: 'stopped',
    ended: {
      at: NOW - 22 * 60_000,
      how: 'stopped',
      said: 'stopped: past its time limit of 30m',
    },
    last: '✓ 380 passed · 12 left',
  },
]

/** One of them opened, as `jobOut` hands it over. */
const jobRead = (at: number, over: Partial<JobRead>): JobRead => {
  const job = BACKGROUND_JOBS[at] as JobShown
  return {
    id: job.id,
    kind: job.kind,
    what: job.what,
    command: null,
    asked: null,
    cwd: null,
    thread: null,
    at: new Date(job.at).toISOString(),
    limit: job.limit,
    ended: null,
    out: null,
    ...over,
  }
}
const jobOpened = (job: JobRead, text = '', open = '', from = 0) => ({
  state: {
    ...quietPane(),
    panel: { ...backgroundPanel(), chosen: job.id, open: job.id, following: true },
  },
  frame: frame({
    screen: '',
    now: NOW,
    background: 2,
    panel: {
      backgroundShown: BACKGROUND_JOBS,
      backgroundOpen: {
        id: job.id,
        job,
        parts: text === '' ? [] : [{ from, next: from + text.length, text }],
        open,
        problem: null,
      },
    },
  }),
})
const printed = (says: 'words' | 'gone') => ({
  says,
  text: '',
  open: '',
  from: 0,
  next: 0,
  more: false,
})

export const WINDOW_SCREENS: Scenario[] = [
  {
    name: 'watching-an-agent',
    about:
      'The window with an agent waiting on an approval, its changes, spend and the talk key. The bar down the right of the sidebar and of the agent says where in each you are, and the block on the agent’s screen is where what you type would land.',
    state: base(),
    frame: frame({
      screen: durableOnStripe,
      // On the lane's own line to type on, two rows above its foot.
      paneScreen: { lines: 180, cursor: { back: 2, column: 2 } },
    }),
  },
  {
    name: 'a-long-command-to-approve',
    about:
      'An agent waiting on a command longer than its card: the card scrolls, says how much is left ' +
      'to read and how, and offers only Deny until all of it has been on the screen.',
    state: askingAtLength(),
    frame: frame(),
  },
  {
    name: 'a-long-command-read-to-its-end',
    about: 'The same card, scrolled to its end with everything before it read: Allow is there.',
    state: { ...askingAtLength(), card: { of: scrollKey(...LONG_ASK), offset: 9_999 } },
    frame: frame({ cardRead: { of: readKey(...LONG_ASK), upto: LONG_ASK[1].summary.length } }),
  },
  {
    name: 'pointing-at-a-button',
    about: 'The pointer over Open project: hover is drawn, not left to the terminal.',
    state: { ...base(), hover: { kind: 'action', name: 'open-project' } },
    frame: frame(),
  },
  {
    name: 'pointing-at-a-note',
    about:
      'The pointer over a note: it lights as a tab, a second line where its words run on, with its forget and menu at the end.',
    state: {
      ...base(),
      folded: ['changes', 'files', 'where'],
      hover: {
        kind: 'note',
        at: '2026-09-03T09:00:00.000Z',
        text: 'refunds go through the ledger service, never the gateway',
      },
    },
    frame: frame(),
  },
  {
    name: 'a-note-read-whole',
    about:
      'A note clicked in the side opens on its own page: the headline it was given, what it is about, who said it when — and its words, to change, copy, forget or write a headline for from there.',
    state: {
      ...base(),
      folded: ['changes', 'files', 'where'],
      panel: notePanel(
        {
          at: '2026-09-03T09:00:00.000Z',
          summary: 'Refunds via the ledger',
          scope: 'checkout/refunds',
          by: 'orchestrator',
        },
        'refunds go through the ledger service, never the gateway',
      ),
    },
    frame: frame({ date: utcDate }),
  },
  {
    name: 'pointing-at-a-file',
    about: 'The pointer over a file in FILES: its row is shaded, so the click is plain.',
    state: { ...base(), hover: { kind: 'file', path: 'src/webhooks.ts' } },
    frame: frame(),
  },
  {
    name: 'two-terminals-split',
    about: 'Two terminals in the bottom panel, one below the other, the lower one typed into.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
        { id: 'checkout/terminals/2', project: 'checkout', name: 'server' },
      ]),
      bottom: 'checkout/terminals/1',
      keyboard: 'terminal',
      terminalSplit: { lane: 'checkout/terminals/2', direction: 'below', ratio: 0.5 },
      splitFocus: true,
      sizes: { stripHeight: 14 },
    },
    frame: frame({
      terminal: { screen: '~/src/checkout (main) $ pnpm test --watch\n ✓ 48 tests', find: null },
      splitTerminal: {
        screen: '~/src/checkout (main) $ pnpm dev\n  ready on http://localhost:3000',
        find: null,
      },
    }),
  },
  {
    name: 'terminals',
    about:
      'Terminals along the bottom: a tab each beside the orchestrator, the one in front typed ' +
      'into. Every tab carries its close and its menu, pointed at or not.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
        { id: 'checkout/terminals/2', project: 'checkout', name: 'server' },
      ]),
      bottom: 'checkout/terminals/1',
      keyboard: 'terminal',
    },
    frame: frame({
      terminal: {
        screen: [
          '~/src/checkout (main) $ pnpm test src/webhooks',
          '',
          ' ✓ src/webhooks.test.ts (12 tests) 48ms',
          ' ✗ refunds once when the webhook retries',
          '   AssertionError: expected 2 charges to be 1',
          '',
          '~/src/checkout (main) $ ',
        ].join('\n'),
        // Where the shell left its cursor, and how far back the lane reads:
        // the block you type at, and the bar that says where you are.
        view: { lines: 240, cursor: { back: 0, column: 24 } },
      },
    }),
  },
  {
    name: 'a-press-answered',
    about:
      'A press that worked, said for a moment in the rule over the foot, and the orchestrator ' +
      'answering behind a terminal: a mark on its tab where its turning mark goes.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
      ]),
      bottom: 'checkout/terminals/1',
      keyboard: 'terminal',
    },
    frame: frame({
      flash: 'copied ~/src/checkout/src/webhooks.ts',
      unread: true,
      terminal: { screen: '~/src/checkout (main) $ ' },
    }),
  },
  {
    name: 'reading-back-a-terminal',
    about:
      'A terminal scrolled back through what it printed: the bar on the right says how far back, and the foot of it offers the newest line again.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
      ]),
      bottom: 'checkout/terminals/1',
      keyboard: 'terminal',
      terminalScroll: 120,
    },
    frame: frame({
      terminal: {
        screen: [
          ' ✓ src/ledger.test.ts (4 tests) 12ms',
          ' ✓ src/refunds.test.ts (9 tests) 31ms',
          ' ✓ src/webhooks.test.ts (12 tests) 48ms',
          ' ✗ charges once when the webhook retries',
          '   AssertionError: expected 2 charges to be 1',
        ].join('\n'),
        view: { lines: 240, cursor: { back: 0, column: 24 } },
      },
    }),
  },
  {
    name: 'finding-in-a-terminal',
    about:
      "Find in a terminal: its scrollback, the line found lit, and the box on the panel's edge.",
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
      ]),
      bottom: 'checkout/terminals/1',
      panel: findPanel('checkout/terminals/1', 'assert', 0),
    },
    frame: frame({
      panel: { found: 2, terminalName: 'tests' },
      terminal: {
        screen: '',
        find: {
          query: 'assert',
          line: 6,
          lines: [
            '$ pnpm test',
            ' ✓ src/ledger.test.ts (4 tests)',
            ' ✗ charges once',
            '   AssertionError: expected 2 charges to be 1',
            ' ✓ src/webhooks.test.ts (12 tests)',
            ' ✗ refunds once when the webhook retries',
            '   AssertionError: expected 2 refunds to be 1',
            '$ ',
          ],
        },
      },
    }),
  },
  {
    name: 'bottom-panel-folded',
    about: 'The bottom panel folded to its tabs, giving the agent the height.',
    state: { ...base(), bottomMode: 'min' },
    frame: frame(),
  },
  {
    name: 'dragging-the-sidebar',
    about: 'A divider under the pointer lights up; dragged, the sidebar follows.',
    state: { ...base(), resizing: 'sidebar', sizes: { sidebarWidth: 40 } },
    frame: frame({ layout: { sidebarWidth: 40 } }),
  },
  {
    name: 'every-section-open',
    about: 'Notes unfolded too, as they are after a click on the heading.',
    state: toggleSection(base(), 'notes'),
    frame: frame(),
  },
  {
    name: 'a-scrolled-sidebar',
    about:
      'The sidebar read part-way down its list: the bar on its right is one solid thumb over a quiet track — as long as the share of the list in view, as far down as you have read, and the same cell every row of the way, so it reads as one object rather than a box per row.',
    state: { ...toggleSection(base(), 'notes'), scroll: 8 },
    frame: frame(),
  },

  {
    name: 'typing-to-tade',
    about: 'The orchestrator line, open and being typed into.',
    state: setDictation(quietPane(), 'what is going on with checkout'),
    frame: frame({ screen: '' }),
  },
  {
    name: 'orchestrator-at-work',
    about:
      'The conversation as it happens: what you said, each tool as it runs or fails with its reason, the answer arriving.',
    state: {
      ...quietPane(),
      sizes: { stripHeight: 16 },
      transcript: [
        (t: Transcript) => youSaid(t, 'run the webhook tests and tell me what broke', nowAt(0)),
        (t: Transcript) => thinking(t, nowAt(0)),
        (t: Transcript) =>
          fromThinker(t, { type: 'tool', id: '1', tool: 'tade_status', input: {} }, nowAt(1)),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'tool_done', id: '1', ok: true, text: '2 agents, 1 waiting' },
            nowAt(2),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool',
              id: '2',
              tool: 'tade_terminal_run',
              input: { terminal: 'tests', command: 'pnpm test src/webhooks' },
            },
            nowAt(3),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool_done',
              id: '2',
              ok: false,
              text: 'no terminal called tests is open in checkout: open one first, or name another',
            },
            nowAt(4),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool',
              id: '3',
              tool: 'tade_terminal_open',
              input: { project: 'checkout', name: 'tests' },
            },
            nowAt(5),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'delta', text: 'Opening a **tests** terminal first, then' },
            nowAt(6),
          ),
      ].reduce((t, step) => step(t), emptyTranscript()),
    },
    frame: frame({ screen: '', now: nowAt(1_300) }),
  },
  {
    name: 'orchestrator-background-jobs',
    about:
      'Two jobs the orchestrator left running so it could keep answering, counted in the strip ' +
      '(`⧗ 2 in background`, pressed for each with a Stop), and a third one ending: Tade tells it ' +
      'how, and it tells you where that leaves things.',
    state: {
      ...quietPane(),
      sizes: { stripHeight: 16 },
      transcript: [
        (t: Transcript) =>
          youSaid(t, 'typecheck harbor-web and run the parcel-api tests', nowAt(0, 1_000)),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool',
              id: '1',
              tool: 'tade_background',
              input: { act: 'start', what: 'typecheck harbor-web' },
            },
            nowAt(1, 1_000),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'tool_done', id: '1', ok: true, text: 'started background job j-0a93f2' },
            nowAt(2, 1_000),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'delta',
              text: 'Both are running in the background; I will say when each ends.',
            },
            nowAt(3, 1_000),
          ),
        (t: Transcript) => fromThinker(t, { type: 'idle' }, nowAt(4, 1_000)),
        (t: Transcript) =>
          tadeDid(
            t,
            'told the orchestrator: Your background job j-0a93f2 (typecheck harbor-web) ended after 3m: exit 0. It printed nothing.',
            nowAt(180, 1_000),
          ),
        (t: Transcript) => thinking(t, nowAt(181, 1_000)),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'delta',
              text: 'The harbor-web typecheck finished clean after 3 minutes. The parcel-api tests are still going.',
            },
            nowAt(182, 1_000),
          ),
        (t: Transcript) => fromThinker(t, { type: 'idle' }, nowAt(183, 1_000)),
      ].reduce((t, step) => step(t), emptyTranscript()),
    },
    frame: frame({ screen: '', now: nowAt(190_000), background: 2 }),
  },
  {
    name: 'background-jobs-open',
    about:
      'The strip’s `⧗ 2 in background` pressed: a modal in the middle with each job — what it is ' +
      'for, command or helper, how long against its limit, the last line it printed and a Stop — ' +
      'and those that ended lately with how. Escape closes it.',
    state: { ...quietPane(), panel: backgroundPanel() },
    frame: frame({
      screen: '',
      now: NOW,
      background: 2,
      panel: {
        backgroundShown: BACKGROUND_JOBS,
      },
    }),
  },
  {
    name: 'background-job-command',
    about:
      'A running command pressed in that list: the whole shell line, its folder, when it began and ' +
      'its limit, then what it printed, following its newest line, with Back and Stop.',
    ...jobOpened(
      jobRead(0, {
        command: 'gh run watch 18422907713 --exit-status --interval 10',
        cwd: '~/src/tade',
        out: printed('words'),
      }),
      [
        ...Array.from({ length: 24 }, (_, n) => `refreshing every 10s · look ${n + 1}`),
        'X main CI · 18422907713',
        '  ✓ lint in 41s',
        '  ✓ types in 1m12s',
        '',
      ].join('\n'),
      '  * tests running',
      4_096,
    ),
  },
  {
    name: 'background-job-ended',
    about: 'A command that was stopped, opened: how it ended, and its output no longer kept.',
    ...jobOpened(
      jobRead(3, {
        command: 'cd ../parcel-api && pnpm test --reporter=dot',
        cwd: '~/src/harbor-web',
        ended: {
          at: new Date(NOW - 22 * 60_000).toISOString(),
          how: 'stopped',
          said: 'stopped: past its time limit of 30m',
        },
        out: printed('gone'),
      }),
    ),
  },
  {
    name: 'background-job-helper',
    about:
      'A background helper opened: what it was asked, whole, and the way to its own thread, ' +
      'where its conversation is.',
    ...jobOpened(
      jobRead(1, {
        asked:
          'Find what fills the disk on this Mac. Look at the caches, the simulators and the build ' +
          'folders first, largest first.\n\nSay what is safe to remove and how much each gives ' +
          'back. Remove nothing.',
        thread: 'topic:k7f2',
      }),
    ),
  },
  {
    name: 'asked-in-threads',
    about:
      'What the orchestrator was asked in threads, in its own conversation: over the words, the ' +
      'channel, whether it began a thread or which it was, and who asked — a press opens it. What ' +
      'was typed to it here stands as it always did.',
    state: {
      ...quietPane(),
      sizes: { stripHeight: 16 },
      transcript: [
        (t: Transcript) => youSaid(t, 'what needs me?', nowAt(0)),
        (t: Transcript) =>
          fromThinker(t, { type: 'message', text: 'Nothing: both agents are working.' }, nowAt(4)),
        (t: Transcript) =>
          threadAsked(
            t,
            {
              text: 'is the 2.4 tag safe to cut today?',
              from: 'you',
              in: { key: 'topic:c0t24', channel: '#releases', title: null, fresh: true },
            },
            nowAt(60),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'message', text: 'Yes: CI is green on it, and nothing waits on review.' },
            nowAt(66),
          ),
        (t: Transcript) =>
          threadAsked(
            t,
            {
              text: 'and who tells support?',
              from: 'you',
              in: {
                key: 'topic:c0t24',
                channel: '#releases',
                title: 'Cutting the 2.4 tag',
                fresh: false,
              },
            },
            nowAt(120),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'message', text: 'Nobody yet. I can write them a note.' },
            nowAt(125),
          ),
      ].reduce((t, step) => step(t), emptyTranscript()),
    },
    frame: frame({ screen: '' }),
  },
  {
    name: 'a-setting-changed-on-your-words',
    about:
      'The orchestrator changing a setting because you asked for it by name: what you said, the ' +
      'settings it read, the change it made with your sentence passed along, and when it applies.',
    state: {
      ...quietPane(),
      sizes: { stripHeight: 16 },
      transcript: [
        (t: Transcript) =>
          youSaid(
            t,
            'turn approvals to policy, I want to see risky commands before they run',
            nowAt(0),
          ),
        (t: Transcript) => thinking(t, nowAt(0)),
        (t: Transcript) =>
          fromThinker(t, { type: 'tool', id: '1', tool: 'tade_settings', input: {} }, nowAt(1)),
        (t: Transcript) =>
          fromThinker(
            t,
            { type: 'tool_done', id: '1', ok: true, text: 'Approvals (approvals.mode): bypass' },
            nowAt(2),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool',
              id: '2',
              tool: 'tade_setting_change',
              input: {
                setting: 'approvals.mode',
                value: 'policy',
                said: 'turn approvals to policy',
              },
            },
            nowAt(3),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'tool_done',
              id: '2',
              ok: true,
              text: 'Saved. Approvals applies when Tade next starts.',
            },
            nowAt(4),
          ),
        (t: Transcript) =>
          fromThinker(
            t,
            {
              type: 'message',
              text: 'Approvals is **policy** now: from the next start, a risky command waits for you to allow it.',
            },
            nowAt(5),
          ),
        (t: Transcript) => fromThinker(t, { type: 'idle' }, nowAt(6)),
      ].reduce((t, step) => step(t), emptyTranscript()),
    },
    frame: frame({ screen: '', now: nowAt(6_000) }),
  },
  {
    name: 'orchestrator-did-not-start',
    about: 'The orchestrator failing to start, said where you would wait for it, with the reason.',
    state: {
      ...quietPane(),
      transcript: problem(
        youSaid(emptyTranscript(), 'where are we', nowAt(0)),
        'The orchestrator did not start: claude-opus-5 is not offered by anything you are signed in to (openrouter): pick one in Settings',
        nowAt(1),
      ),
    },
    frame: frame({ screen: '' }),
  },
  {
    name: 'dropping-a-screenshot',
    about:
      'A screenshot dropped on the window: who it is for, starting on whoever you were typing to.',
    state: {
      ...base(),
      panel: menuPanel(
        { kind: 'images', paths: ['/Users/me/Desktop/Screenshot 2026-09-14 at 09.12.33.png'] },
        'Screenshot 2026-09-14 at 09.12.33.png',
      ),
    },
    frame: frame({
      panel: {
        items: imageMenuItems({
          agents: [
            { task: 'checkout/refunds', name: 'refunds', running: true, focused: true },
            { task: 'checkout/stripe-v15', name: 'stripe-v15', running: false, focused: false },
          ],
          terminal: { id: 'checkout/terminals/1', name: 'tests' },
        }),
      },
    }),
  },
  {
    name: 'a-screenshot-attached',
    about: 'A picture waiting to go to the orchestrator with what you type next.',
    state: {
      ...setDictation(quietPane(), 'why does the refund button look like this'),
      attached: ['/var/folders/T/tade-clipboard-1.png'],
    },
    frame: frame({ screen: '' }),
  },
  {
    name: 'pointing-at-a-terminal-tab',
    about:
      "A terminal's tab under the pointer: the tab lights, and the close and menu that were " +
      'already beside it stay as they were, so no tab moves as the pointer crosses the row.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
        { id: 'checkout/terminals/2', project: 'checkout', name: 'server' },
      ]),
      hover: { kind: 'bottom-tab', tab: 'checkout/terminals/2' },
    },
    frame: frame(),
  },
  {
    name: 'pointing-at-a-terminal-tabs-close',
    about:
      "The pointer on a terminal tab's own close: the close is lit in the colour of what it " +
      'does and the tab is still lit behind it, because a tab and its buttons are one thing to ' +
      'point at.',
    state: {
      ...withTerminals(base(), [
        { id: 'checkout/terminals/1', project: 'checkout', name: 'tests' },
        { id: 'checkout/terminals/2', project: 'checkout', name: 'server' },
      ]),
      hover: { kind: 'action', name: 'close-terminal:checkout/terminals/2' },
    },
    frame: frame(),
  },
  {
    name: 'keys',
    about: 'The keys Tade keeps.',
    state: { ...base(), panel: keysPanel() },
    frame: frame(),
  },
  {
    name: 'changing-a-key-on-the-sheet',
    about: 'The keys sheet is where a key is changed: enter on one, then the key you want.',
    state: {
      ...base(),
      panel: {
        ...keysPanel('surfaces.window.keys.next_waiting'),
        capture: { path: 'surfaces.window.keys.next_waiting', key: 'ctrl+g' },
      },
    },
    frame: frame(),
  },
  {
    name: 'closing',
    about: 'Closing asks only when it would close terminals, and says agents keep working.',
    state: { ...base(), panel: { kind: 'quit', field: 'cancel', busy: false } },
    frame: frame({ panel: { running: 2 } }),
  },
  {
    name: 'updates-in-the-strip',
    about:
      'Two of the programs Tade runs could move forward: a chip in the strip says so, and ' +
      'pressing it runs their exact commands in a terminal in front of you.',
    state: base(),
    frame: frame({ updates: { behind: 2, running: null, reload: false } }),
  },
  {
    name: 'reload-into-a-new-tade',
    about:
      'Tade itself was updated: the window offers to reload into it, and says which terminals ' +
      'would close where they would not survive it — agents keep working.',
    state: {
      ...base(),
      panel: {
        kind: 'reload',
        field: 'cancel',
        busy: false,
        updated: { to: '1a2b3c4', survives: false },
      },
    },
    frame: frame({ panel: { running: 2 }, updates: { behind: 0, running: null, reload: true } }),
  },
  {
    name: 'another-project-needs-you',
    about:
      'An agent in a project you are not looking at wants approval: a toast, answerable where it is.',
    state: {
      ...focusTask(
        withTasks(withProjects(initialState(), ['checkout', 'search', 'infra']), [
          ...tasks.slice(1, 2),
          {
            task: 'search/pagination',
            state: 'blocked',
            lane: 'search/pagination/agent',
            waiting: true,
            approval: { tool: 'bash', summary: 'rm -rf node_modules && npm ci' },
          },
        ]),
        'checkout/refunds',
      ),
      toasts: [{ task: 'search/pagination', at: NOW - 12_000 }],
    },
    frame: frame(),
  },
  {
    name: 'what-each-project-is-doing',
    about:
      'Four projects, and each tab says what is happening in its own: checkout has an agent working ' +
      'and one waiting on you, search has an agent idle at its prompt with nobody having said it ' +
      'is done, infra has queued work held and two more waiting their turn, and docs is finished — ' +
      'which is the whole of "is everything I asked for done in there?", answered without going there. ' +
      'The figures at the right are everybody’s, and say so.',
    state: focusTask(inFourProjects(), 'checkout/refunds'),
    frame: frame({ width: 160, height: 34 }),
  },
  {
    name: 'a-projects-menu',
    about:
      "A project's own menu, opened from the `≡` on its tab: what it is called here, where its " +
      'tab sits, its settings, and closing it — which takes it out of the config and deletes ' +
      'nothing. Moving left is off because this is the first tab; closing is not, and says what ' +
      'it costs instead: the agent in there keeps working, where nothing draws it until the path ' +
      'is open again.',
    state: {
      ...focusTask(inFourProjects(), 'checkout/refunds'),
      panel: menuPanel({ kind: 'project', project: 'checkout' }, 'checkout', { row: 1, col: 14 }),
    },
    frame: frame({
      width: 160,
      height: 34,
      panel: { items: projectMenuItems({ running: 1, first: true, last: false }) },
    }),
  },
  {
    name: 'who-works-for-a-company',
    about:
      'Several orchestrators, a tab each at the foot, each with a ≡ beside its name: who works ' +
      'for it, the overview away draws beside its conversation, as a list — what is active first, ' +
      'each with its mark and where it stands. Choosing one opens that agent’s own menu: Open, ' +
      'Start or Stop, Remove and the rest.',
    state: {
      ...base(),
      panel: menuPanel({ kind: 'team', orchestrator: 'northwind' }, 'Northwind’s agents', {
        row: 23,
        col: 21,
        control: true,
      }),
    },
    frame: frame({
      orchestrators: [
        { id: 'tade', name: 'Tade', on: true, busy: false, fresh: false },
        { id: 'northwind', name: 'Northwind', on: false, busy: true, fresh: false },
      ],
      panel: { items: teamItems(base().panes, NOW) },
    }),
  },
  {
    name: 'projects-in-a-narrow-window',
    about:
      'The same four projects with no room for any of it: each tab keeps the one mark that matters ' +
      'most in it, and the total at the right goes, because a figure nobody can place is worse than ' +
      'no figure at all.',
    state: focusTask(inFourProjects(), 'checkout/refunds'),
    frame: frame({ width: 100, height: 28 }),
  },
  {
    name: 'more-projects-than-room',
    about:
      'Twelve projects and room for six: the ones arranged first keep a tab, each still saying ' +
      'what is happening in it, and the `⋯` beside them says how many have none and carries the ' +
      'most urgent mark of all of them. The row used to be cut off at the edge of the terminal ' +
      'here — the last tab half drawn, and the `+` and the talk key gone with it.',
    state: focusTask(inTwelveProjects(), 'checkout/refunds'),
    frame: frame({ width: 160, height: 34 }),
  },
  {
    name: 'the-projects-with-no-room',
    about:
      'The `⋯` opened: the four projects with no tab, each carrying what its tab would have said, ' +
      'and choosing one goes there. Which projects these are is the drawing’s answer — what fits is ' +
      'the only thing that knows — and `webhooks` is why the `⋯` itself says `!`.',
    state: {
      ...focusTask(inTwelveProjects(), 'checkout/refunds'),
      panel: menuPanel(
        { kind: 'projects', hidden: ['analytics', 'platform', 'ledger', 'webhooks'] },
        '4 more projects',
        { row: 1, col: 81 },
      ),
    },
    frame: frame({
      width: 160,
      height: 34,
      panel: {
        items: projectsMenuItems([
          { project: 'analytics', label: 'analytics', says: '' },
          { project: 'platform', label: 'platform', says: '' },
          { project: 'ledger', label: 'ledger', says: '' },
          { project: 'webhooks', label: 'webhooks', says: '!' },
        ]),
      },
    }),
  },

  {
    name: 'first-open',
    about:
      "A project and nothing running yet: the Tade mark, turning now and then, what to do next as buttons under it, and the orchestrator's line at the foot where it is on every other screen too.",
    state: withProjects(initialState(), ['checkout']),
    frame: emptyProjectFrame,
  },
  {
    name: 'an-emptied-project',
    about:
      'The last agent here was closed, and the window stayed: the same screen a project that has never had one shows, because an empty project is one state and not two.',
    // Closed through the door that closes them — `withTasks` without it —
    // rather than by writing the state out, so what a golden holds is what
    // closing the last agent actually leaves behind.
    state: withTasks(
      focusTask(
        withTasks(withProjects(initialState(), ['checkout']), [tasks[1] as TaskSnapshot]),
        'checkout/refunds',
      ),
      [],
    ),
    frame: emptyProjectFrame,
  },
  {
    name: 'an-empty-project-being-typed-into',
    about:
      "Asking for work with nothing running: the mark keeps its place and the line stays in the orchestrator's own pane, which is where it was before the project emptied.",
    state: setDictation(
      withProjects(initialState(), ['checkout']),
      'find out why the refund webhook retries twice',
    ),
    frame: {
      ...emptyProjectFrame,
      input: {
        lines: ['', ' find out why the refund webhook retries twice', ''],
      },
    },
  },
  {
    name: 'an-empty-project-in-a-short-window',
    about:
      'The same screen with no room: the mark gives ground, down to the one the project tabs sit beside, and the buttons, which are the only thing here a mouse can use, never do.',
    state: withProjects(initialState(), ['checkout']),
    frame: { ...emptyProjectFrame, width: 72, height: 18 },
  },
  {
    name: 'an-empty-project-in-a-narrow-window',
    about: 'And with no columns: the mark gets smaller before anything you could press goes.',
    state: withProjects(initialState(), ['checkout']),
    frame: { ...emptyProjectFrame, width: 64, height: 30 },
  },
  {
    name: 'pointing-at-a-link',
    about:
      'Links and file references on an agent screen are clickable, and underline under the pointer.',
    state: {
      ...base(),
      hover: { kind: 'link', url: 'https://docs.stripe.com/webhooks/signatures' },
    },
    frame: frame({
      screen: `${agentScreen}\n\n  See https://docs.stripe.com/webhooks/signatures — the failure is in src/webhooks.ts:42:7`,
    }),
  },
  {
    name: 'small-terminal',
    about: 'An 80×24 terminal: everything still fits, and nothing wraps.',
    state: base(),
    frame: frame({ width: 80, height: 24 }),
  },
  {
    name: 'buttons-that-want-you',
    about:
      'The bottom row with something to say: an extension that needs setting up, counted in a badge beside a button drawn exactly like Settings, and Settings under the pointer, a shade lighter.',
    state: { ...base(), hover: { kind: 'action', name: 'settings' } },
    frame: frame({ extensionsNeedYou: 1 }),
  },
]
