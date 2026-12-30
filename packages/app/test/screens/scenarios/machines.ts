import { decisionBrief, IDLE_REASON, type Waiting } from '@tade/core/pure'
import type { Frame } from '../../../src/frame.ts'
import {
  goElsewhere,
  type Machine,
  type Machines,
  NO_DETAIL,
  type RemoteAgent,
  type RemoteTalk,
} from '../../../src/machines.ts'
import {
  type AppState,
  focusTask,
  initialState,
  pageOf,
  withProjects,
  withTasks,
  withTerminals,
} from '../../../src/model.ts'
import { menuPanel, projectsMenuItems } from '../../../src/panels/menu/state.ts'
import { forgetServerPanel } from '../../../src/panels/small/state.ts'
import { showTalk, talkSays, talkTab, talkTabsOf, talkTranscript } from '../../../src/talk-tab.ts'
import { frame, NOW, type Scenario, tasks } from './fixtures.ts'

// Linked Tade Servers' projects in this window: a tab per project under the
// name of the server it is on, the side listing a server project's agents
// with the marks and ages that server gave them, and what the window says
// while the link to one is down.
//
// The servers are drawn in the shapes `machines.ts` declares — text, marks
// this Tade knows, moments in this machine's clock — which `servers.ts` folds
// whatever a server sent; `test/servers.test.ts` is where what it sent is.

const MINUTE = 60_000

/** A remote agent as the fold leaves it. */
const agent = (over: Partial<RemoteAgent> & Pick<RemoteAgent, 'name' | 'mark'>): RemoteAgent => ({
  id: `tade/${over.name}`,
  title: null,
  counts: over.mark,
  queued: false,
  reason: '',
  movedAt: NOW - 4 * MINUTE,
  rev: 'r1',
  parked: false,
  can: [],
  cannot: [],
  ...over,
})

/** The VPS: two projects, one of them busy, and its link up. */
const vps = (over: Partial<Machine> = {}): Machine => ({
  name: 'vps',
  link: 'live',
  rev: 12,
  said: null,
  asOf: NOW - 3_000,
  heard: true,
  projects: [
    {
      name: 'tade',
      title: null,
      more: 0,
      rev: 'p1',
      can: ['close'],
      cannot: [],
      agents: [
        agent({
          name: 'intake-webhooks',
          title: 'Webhooks ring the doorbell',
          mark: 'needs-you',
          reason: 'wants approval: gh api',
          movedAt: NOW - 12 * MINUTE,
          can: ['park', 'steer', 'stop'],
        }),
        agent({
          name: 'remote-link',
          mark: 'working',
          reason: 'running the suite',
          movedAt: NOW - 2 * MINUTE,
          can: ['park', 'steer', 'stop'],
        }),
        agent({
          name: 'mirror-branches',
          mark: 'working',
          movedAt: NOW - 41 * MINUTE,
        }),
        agent({
          name: 'notes-shared',
          title: 'Notes are shared both ways',
          mark: 'done',
          reason: 'finished: set union, tombstones applied',
          movedAt: NOW - 95 * MINUTE,
        }),
        agent({
          name: 'linear-door',
          mark: 'stopped',
          counts: 'queued',
          queued: true,
          reason: 'waits on intake-webhooks',
          movedAt: NOW - 30 * MINUTE,
        }),
      ],
    },
    {
      name: 'web',
      title: null,
      more: 0,
      rev: 'p1',
      can: ['close'],
      cannot: [],
      agents: [agent({ name: 'og-images', mark: 'done', movedAt: NOW - 3 * 60 * MINUTE })],
    },
  ],
  talk: null,
  detail: NO_DETAIL,
  ...over,
})

/** A second remote, a box in the office nothing has been asked of yet. */
const lab: Machine = {
  name: 'lab',
  link: 'live',
  rev: 3,
  said: null,
  asOf: NOW - 9_000,
  heard: true,
  projects: [
    {
      name: 'firmware',
      title: null,
      more: 0,
      rev: 'p1',
      can: ['close'],
      cannot: [],
      agents: [],
    },
  ],
  talk: null,
  detail: NO_DETAIL,
}

const machines = (...remotes: Machine[]): Machines => ({ here: 'this Mac', remotes })

/** What was said to the VPS's orchestrator last night, as its stream carries it. */
const TALK: RemoteTalk = {
  lines: [
    {
      id: 'l0041',
      at: NOW - 13 * 60 * MINUTE,
      kind: 'asked',
      text: 'overnight: land the deps bump, and get the webhook doorbell as far as you can',
    },
    {
      id: 'l0043',
      at: NOW - 13 * 60 * MINUTE + 40_000,
      kind: 'reply',
      text: 'Planned both: the deps bump runs first, and intake-webhooks starts once it lands.',
    },
    {
      id: 'l0044',
      at: NOW - 9 * 60 * MINUTE,
      kind: 'tade',
      text: 'tade/deps-bump is done: its rule was met',
    },
  ],
  rev: 'b0',
  busy: false,
  more: 0,
}

/**
 * The VPS down since a train went into a tunnel: what it last said, eight
 * minutes ago — so every moment in it is eight minutes older too.
 */
const down = ((): Machine => {
  const was = vps()
  const older = (at: number | null) => (at === null ? null : at - 8 * MINUTE)
  return {
    ...was,
    link: 'down',
    said: 'timed out: nothing answered in 30s',
    asOf: older(was.asOf),
    projects: was.projects.map((project) => ({
      ...project,
      agents: project.agents.map((one) => ({ ...one, movedAt: older(one.movedAt) })),
    })),
  }
})()

/** The machines as other scenarios draw them: the VPS up, or down, and the lab box. */
export const elsewhere = { up: () => machines(vps(), lab), down: () => machines(down, lab) }

/** Two projects on this Mac, one agent waiting on you here. */
export const onThisMac = () =>
  focusTask(
    withTasks(withProjects(initialState(), ['checkout', 'search']), [
      ...tasks.slice(0, 2),
      { task: 'search/rankings', state: 'blocked', reason: IDLE_REASON },
    ]),
    'checkout/refunds',
  )

const wide = (over: Partial<Frame> = {}): Frame => frame({ width: 160, height: 34, ...over })

/** One thing waiting, as `waitingItems` would fold it. */
const waits = (
  over: Partial<Waiting> & Pick<Waiting, 'key' | 'kind' | 'project' | 'task' | 'says'>,
): Waiting => ({
  rev: 'r1',
  group: 'asks',
  owner: 'person',
  since: NOW - 10 * MINUTE,
  options: [],
  recommended: null,
  asked: null,
  seen: true,
  ...over,
})

/** The morning's Inbox, across this Mac and the VPS: what each surface counts and lists. */
export const INBOX: Waiting[] = [
  waits({
    key: 'approval:checkout/stripe-v15:r9',
    kind: 'approval',
    project: 'checkout',
    task: 'checkout/stripe-v15',
    says: 'allow Bash: npm i stripe@15',
    since: NOW - 2 * MINUTE,
    seen: false,
  }),
  waits({
    key: 'asked:q1',
    kind: 'asked',
    project: 'tade',
    task: 'tade/intake-webhooks',
    says: 'Register the webhook on acme/checkout now, or wait for the doorbell? Registering now means a test delivery reaches the watch today; waiting keeps the repository untouched until the doorbell lands.',
    options: ['Register it now', 'Wait for the doorbell'],
    recommended: 0,
    asked: 'q1',
    since: NOW - 14 * MINUTE,
    seen: false,
  }),
  waits({
    key: 'doc:search/rankings-audit:/r/audit.md',
    kind: 'document',
    group: 'decide',
    project: 'search',
    task: 'search/rankings-audit',
    says: 'The ranking cache never expires: fix it in place, or rebuild the index nightly?',
    brief:
      'Recommendation: Rebuild the index nightly.\nAccept approves and starts work waiting for approval; Reject records nothing follows.',
    since: NOW - 62 * MINUTE,
  }),
  waits({
    key: 'proposal:checkout/ledger-retry',
    kind: 'proposal',
    group: 'proposed',
    project: 'checkout',
    task: 'checkout/ledger-retry',
    says: 'Leftover: a refund retried after a timeout can post twice to the ledger.',
    since: NOW - 190 * MINUTE,
  }),
  waits({
    key: 'red:checkout/refunds',
    kind: 'red',
    group: 'red',
    project: 'checkout',
    task: 'checkout/refunds',
    says: 'tests failed at 4f2a91c: refunds.test.ts › partial refund rounds down',
    since: NOW - 25 * MINUTE,
  }),
]

/**
 * The orchestrator's own question whose first answer changes a setting
 * (`tade_ask` with `sets`): what pressing it changes is drawn under it. Only
 * the orchestrator's own carries one, so it is on no task.
 */
export const SETS_QUESTION: Waiting = waits({
  key: 'asked:q7',
  kind: 'asked',
  project: '',
  task: null,
  says: 'Two agents ran rm -rf on a build folder today. Hold risky commands for you from now on?',
  options: ['Hold them for me', 'Leave it at bypass'],
  recommended: 0,
  asked: 'q7',
  sets: [
    [
      {
        path: 'approvals.mode',
        value: 'policy',
        was: 'bypass',
        title: 'Approvals',
        reach: 'approvals decide what agents may do without asking you first',
      },
    ],
    [],
  ],
  since: NOW - 4 * MINUTE,
  seen: false,
})

/**
 * An approval this machine can keep a standing yes for: under `policy`, a
 * soft one, its tool not yet in `approvals.auto_allow` — so its card offers
 * Always allow with the exact change under it (`alwaysAllowChange`).
 */
export const ALWAYS_APPROVAL: Waiting = {
  ...(INBOX[0] as Waiting),
  always: {
    tool: 'Bash',
    change: {
      path: 'approvals.auto_allow',
      was: 'Read',
      value: 'Read Bash',
      title: 'Tools that never ask',
      reach: 'every Bash call runs without asking you, whatever it runs',
    },
  },
}

/** Standing in the Inbox, the question in front. */
const inInbox = (state: AppState): AppState => ({
  ...state,
  side: 'decisions',
  decision: 'asked:q1',
})

/** What the agent waiting on you there shows on its own screen, as the VPS read it. */
const DOORBELL = [
  '> wire the GitHub webhook to the doorbell, then prove a delivery wakes the watch',
  '',
  '● I will register the hook on acme/checkout and send a test delivery.',
  '',
  '● Bash(gh api repos/acme/checkout/hooks --method POST -f name=web …)',
  '',
  '  Do you want to proceed?',
  '  ❯ 1. Yes',
  '    2. Yes, and don’t ask again for gh api commands',
  '    3. No, and tell Claude what to do differently',
]

/** Looking at that agent there: its screen, read a few seconds ago. */
const looking = () =>
  goElsewhere(onThisMac(), { machine: 'vps', project: 'tade', agent: 'tade/intake-webhooks' })

export const MACHINE_SCREENS: Scenario[] = [
  {
    name: 'projects-on-two-machines',
    about:
      'Standing on this Mac, with two servers linked: the rail down the left is every machine, a ' +
      'letter in a box of its own colour, the bar on the one you stand on and under each box the ' +
      'most urgent thing there — `!` on the VPS says something waits on you on a machine you are ' +
      'not looking at. The tabs are this Mac’s, and the lower pane has its orchestrator and no ' +
      'other machine’s.',
    state: onThisMac(),
    frame: wide({ machines: machines(vps(), lab) }),
  },
  {
    name: 'a-project-on-another-machine',
    about:
      'Standing in tade on the VPS: the side lists its agents with the marks the VPS drew and how ' +
      'long ago each moved, its queued work under them, and the pane says where it is and how it ' +
      'stands. The keyboard is on the line you talk to Tade on, as in a project with no agents here.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
    frame: wide({ machines: machines(vps(), lab) }),
  },
  {
    name: 'a-machine-whose-link-is-down',
    about:
      'The link to the VPS is down: its name wears `○`, and so does its box down the rail, turned ' +
      'grey; the rows stay as it last said them with ' +
      'their ages as of then, the heading says `as of 13:52`, and the pane says why — never an ' +
      'empty list, which would read as nothing running on a machine whose agents are working.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
    frame: wide({ machines: machines(down, lab) }),
  },
  {
    name: 'machines-in-a-narrow-window',
    about:
      'Standing on the VPS in a narrow window: its tabs are the row, and every machine keeps its ' +
      'box down the rail — short of room the VPS folds its own tabs into its name, keeping the one ' +
      'you are standing in.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'web' }),
    frame: frame({ width: 100, height: 28, machines: machines(vps(), lab) }),
  },
  {
    name: 'an-agent-on-another-machine',
    about:
      'An agent on the VPS pressed down the side: the pane says what it is and how it stands there, ' +
      'offers what the VPS says may be asked of it — steer it, park it, stop it — and shows its ' +
      'conversation there, read-only, as the VPS last sent it.',
    state: looking(),
    frame: wide({
      machines: machines(vps(), lab),
      remoteScreen: {
        task: 'tade/intake-webhooks',
        lines: DOORBELL,
        at: NOW - 4_000,
        above: 0,
        why: null,
      },
    }),
  },
  {
    name: 'typing-into-an-agent-on-another-machine',
    about:
      'Enter on it: a terminal here that is the agent there, in front of the lower pane with the ' +
      'room to read it — `tade server attach`, which takes the keyboard of its lane on the VPS. ' +
      'Closing the tab ends the terminal, never the agent.',
    state: {
      ...withTerminals(looking(), [
        { id: 'remotes/vps/1', project: '', name: 'vps · intake-webhooks', agentThere: true },
      ]),
      bottom: 'remotes/vps/1',
      keyboard: 'terminal',
      bottomMode: 'max',
    },
    frame: wide({
      machines: machines(vps(), lab),
      terminal: { screen: ['', ...DOORBELL, '', '1'].join('\n') },
    }),
  },
  {
    name: 'another-machines-orchestrator',
    about:
      'Standing on the VPS, its orchestrator is the orchestrator: the one tab below, and the only ' +
      'one. On it, what was said to it last night and what the VPS told it since, and where a ' +
      'sentence typed here goes: to the orchestrator on the VPS.',
    state: {
      ...showTalk(goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }), talkTab('vps')),
      sizes: { stripHeight: 16 },
    },
    frame: wide({
      machines: machines(vps({ talk: TALK }), lab),
      talkTabs: talkTabsOf(machines(vps({ talk: TALK }), lab), [], NOW),
      talk: {
        machine: 'vps',
        transcript: talkTranscript(TALK, []),
        says: talkSays(vps({ talk: TALK }), false),
      },
    }),
  },
  {
    name: 'a-machines-projects',
    about:
      'A machine’s menu, from its box down the rail (a right-click) or its name along the top: its ' +
      'projects, each saying what its tab says, and choosing one stands in it.',
    state: {
      ...onThisMac(),
      panel: menuPanel({ kind: 'machine', machine: 'vps' }, 'vps', { row: 10, col: 3 }),
    },
    frame: wide({
      machines: machines(vps(), lab),
      panel: {
        items: projectsMenuItems([
          { project: 'tade', label: 'tade', says: '! ⠋2 ◌' },
          { project: 'web', label: 'web', says: '✓' },
        ]),
      },
    }),
  },
  {
    name: 'the-machine-rail-half-way',
    about:
      'The rail dragged out part of the way: each machine’s name beside its box and a line under ' +
      'it — how many projects it has, or how its link stands, `down · as of 13:52` — while the ' +
      'boxes stay in the columns they had at their narrowest.',
    state: {
      ...goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
      sizes: { railWidth: 20 },
    },
    frame: wide({ machines: machines(down, lab) }),
  },
  {
    name: 'the-machine-rail-all-the-way-out',
    about:
      'The rail all the way out (dragged, or the leader then `0`): every name whole, and on its row ' +
      'what is counted there — `!1 ⠋2` — so what waits where is read without standing on it.',
    state: { ...onThisMac(), sizes: { railWidth: 28 } },
    frame: wide({ machines: machines(vps(), lab) }),
  },
  {
    name: 'the-inbox',
    about:
      'The Inbox, the rail’s first tile: what waits on you on every machine, grouped, each item ' +
      'its agent and how long, and the project it is of. The question in front is read at a ' +
      'width a line can be read at: where it came from, what it asks, its answers numbered and ' +
      'apart with the one recommended in amber, a box under them for an answer in your own ' +
      'words, the doors in a group of their own, and handing it to Tade out of both — and what ' +
      'comes after it beside it.',
    state: inInbox(onThisMac()),
    frame: wide({ machines: machines(vps(), lab), waiting: INBOX }),
  },
  {
    name: 'an-inbox-answer-that-changes-a-setting',
    about:
      'The orchestrator asking whether to change a setting: under the answer that changes it, ' +
      'the setting by its own label, what it is and what it becomes, and what it reaches — ' +
      'so pressing it is your act with nothing hidden.',
    state: { ...inInbox(onThisMac()), decision: 'asked:q7' },
    frame: wide({ machines: machines(vps(), lab), waiting: [SETS_QUESTION, ...INBOX] }),
  },
  {
    name: 'an-inbox-answer-that-changed-a-setting',
    about:
      'The same question once Hold them for me is pressed and sent: over the next card, what ' +
      'it did — the answer and the setting by its label, bypass → policy — with Undo with Tade.',
    state: inInbox(onThisMac()),
    frame: wide({
      machines: machines(vps(), lab),
      waiting: INBOX,
      inboxHeld: {
        said: 'Tade: Hold them for me · Approvals: bypass → policy.',
        sending: false,
        until: NOW + MINUTE,
      },
    }),
  },
  {
    name: 'an-inbox-approval-to-always-allow',
    about:
      'An approval under policy approvals: Allow and Deny, and Always allow Bash, the one ' +
      'standing yes this machine keeps — under it the exact change to Tools that never ask, ' +
      'Read → Read Bash, and what it reaches. Nothing is written until it is pressed.',
    state: { ...inInbox(onThisMac()), decision: 'approval:checkout/stripe-v15:r9' },
    frame: wide({
      machines: machines(vps(), lab),
      waiting: [ALWAYS_APPROVAL, ...INBOX.slice(1)],
    }),
  },
  {
    name: 'an-inbox-approval-always-allowed',
    about:
      'Always allow Bash, pressed and sent: the call allowed, and Tools that never ask is ' +
      'Read Bash — said over the next card, so no Bash call asks again.',
    state: inInbox(onThisMac()),
    frame: wide({
      machines: machines(vps(), lab),
      waiting: INBOX.slice(1),
      inboxHeld: {
        said: 'checkout/stripe-v15: allowed Bash. Tools that never ask: Read → Read Bash.',
        sending: false,
        until: NOW + MINUTE,
      },
    }),
  },
  {
    name: 'the-inbox-document',
    about:
      'A document waiting in the Inbox: Tade’s short read of its recommendation and what the ' +
      'responses do, with Accept and Reject keyed beside the message box and Read it one press away.',
    state: { ...inInbox(onThisMac()), decision: 'doc:search/rankings-audit:/r/audit.md' },
    frame: wide({ machines: machines(vps(), lab), waiting: INBOX }),
  },
  {
    name: 'the-executive-summary-in-the-inbox',
    about:
      'A document decision that can be read in the Inbox without opening the file: what the audit found, the options and its recommendation.',
    state: { ...inInbox(onThisMac()), decision: 'doc:search/rankings-audit:/r/audit.md' },
    frame: wide({
      machines: machines(vps(), lab),
      waiting: INBOX.map((one) =>
        one.kind === 'document'
          ? {
              ...one,
              says: 'Which fix should follow the rankings audit?',
              group: 'asks',
              asked: 'rankings-decision',
              options: ['Fix cache expiry', 'Rebuild nightly'],
              recommended: 1,
              brief: decisionBrief(
                {
                  documentSummary:
                    'The ranking cache keeps serving expired results.\nFix expiry in place, or rebuild the index nightly.\nRecommend nightly rebuilds: they leave the live cache alone.',
                },
                ['Fix cache expiry', 'Rebuild nightly'],
              ),
            }
          : one,
      ),
    }),
  },
  {
    name: 'a-long-inbox-card-scrolled-to-its-last-answer',
    about:
      'A question whose summary is longer than the pane: the card scrolls like every other page, ' +
      'with a bar beside it, and the wheel, page down or the arrows read on to its last answer.',
    state: (() => {
      const state = { ...inInbox(onThisMac()), decision: 'doc:search/rankings-audit:/r/audit.md' }
      // Further than it goes: held at its end, as the wheel leaves it.
      return { ...state, page: { of: pageOf(state), offset: 999 } }
    })(),
    frame: wide({
      machines: machines(vps(), lab),
      waiting: INBOX.map((one) =>
        one.kind === 'document'
          ? {
              ...one,
              says: 'Which settings redesign: tidy only, five plain groups, or Tade as the front door?',
              group: 'asks',
              asked: 'settings-decision',
              options: ['A, tidy only', 'B, and remove the ten keys', 'C, Tade as the front door'],
              recommended: 1,
              brief: decisionBrief(
                {
                  documentSummary: [
                    '148 of 168 machine-wide settings were never changed.',
                    'Settings are duplicated across pages under different names.',
                    'A: tidy only. Remove the duplicates and add an Advanced fold.',
                    'B: A plus five groups shared by the window, Away and the server.',
                    'C: B, opened by an Ask Tade line. It costs a model turn.',
                    'Mock-ups for all three are in mockups/index.html.',
                  ].join('\n'),
                },
                ['A, tidy only', 'B, and remove the ten keys', 'C, Tade as the front door'],
              ),
            }
          : one,
      ),
    }),
  },
  {
    name: 'the-inbox-answered-in-your-own-words',
    about:
      'Answering the question in front in your own words, in the box under its answers and never ' +
      'a line elsewhere: it has the keyboard, grew a row for each line typed (shift+enter) and ' +
      'each it wrapped to, and says on its foot how to send.',
    state: inInbox(onThisMac()),
    frame: wide({
      machines: machines(vps(), lab),
      waiting: INBOX,
      inboxBox: {
        key: 'asked:q1',
        lines: [
          ' Neither yet: register it on a scratch repository first, so the test ',
          ' delivery proves the doorbell without touching acme/checkout.',
          ' Then wait for the doorbell there.\x1b_pi:c\x07\x1b_pi:fc\x07 \x1b_pi:/fc\x07',
        ],
        rules: ['─'.repeat(10), '─'.repeat(10)],
        caret: '',
        focused: true,
      },
    }),
  },
  {
    name: 'the-inbox-in-a-narrow-window',
    about:
      'The same Inbox in a narrow window: what comes after the question in front goes under it.',
    state: inInbox(onThisMac()),
    frame: frame({ width: 100, height: 40, machines: machines(vps(), lab), waiting: INBOX }),
  },
  {
    name: 'the-inbox-with-no-server',
    about:
      'One machine and something waiting: the rail is drawn for the Inbox alone, its count in a ' +
      'violet box, and this machine under it, the way back to its agents — with nothing waiting it is not drawn at all.',
    state: onThisMac(),
    frame: wide({ waiting: INBOX.slice(0, 3) }),
  },
  {
    name: 'the-inbox-as-something-arrives',
    about:
      'Something has just started waiting on you: the Inbox’s tile lifts to a pale violet and ' +
      'says `just now`, beating with its edge for a few seconds before it settles to the steady ' +
      'violet (`inboxAttention`) — and again, more softly, every few minutes it goes unseen.',
    state: onThisMac(),
    frame: wide({ waiting: INBOX.slice(0, 3), inboxPulse: { kind: 'arrival', bright: true } }),
  },
  {
    name: 'forgetting-a-server',
    about:
      'Forget on a server’s name, asked first: what goes is the link here, and nothing on the ' +
      'server — Keep it is where the keyboard starts.',
    state: { ...onThisMac(), panel: forgetServerPanel('vps') },
    frame: wide({ machines: machines(vps(), lab) }),
  },
]
