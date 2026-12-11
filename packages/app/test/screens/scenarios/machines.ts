import { IDLE_REASON } from '@tade/core/pure'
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
  focusTask,
  initialState,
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
      'This Mac’s two projects first, then each remote under its own name: the VPS with tade, ' +
      'where an agent wants you and two are working, and web, which is done — and the lab box, ' +
      'where nothing has been asked of firmware yet. Each tab carries the marks its own machine ' +
      'gave its agents, so two projects called tade are never two tabs nobody can tell apart.',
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
      'The link to the VPS is down: its name wears `○`, the rows stay as it last said them with ' +
      'their ages as of then, the heading says `as of 13:52`, and the pane says why — never an ' +
      'empty list, which would read as nothing running on a machine whose agents are working.',
    state: goElsewhere(onThisMac(), { machine: 'vps', project: 'tade' }),
    frame: wide({ machines: machines(down, lab) }),
  },
  {
    name: 'machines-in-a-narrow-window',
    about:
      'No room for every tab: each remote folds its projects into its name — `vps ⋯2 !` says two ' +
      'projects and the most urgent mark among them — before any tab of this Mac’s goes in the `⋯`, ' +
      'and the project you are standing in keeps its tab wherever it is.',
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
      'The laptop opened: beside this Mac’s orchestrator, a tab for the VPS’s. On it, what was ' +
      'said to it last night and what the VPS told it since, and where a sentence typed here ' +
      'goes: to the orchestrator on the VPS.',
    state: { ...showTalk(onThisMac(), talkTab('vps')), sizes: { stripHeight: 16 } },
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
      'A machine’s name opened: its projects, each saying what its tab says, and choosing one ' +
      'stands in it.',
    state: {
      ...onThisMac(),
      panel: menuPanel({ kind: 'machine', machine: 'vps' }, 'vps', { row: 1, col: 61 }),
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
    name: 'forgetting-a-server',
    about:
      'Forget on a server’s name, asked first: what goes is the link here, and nothing on the ' +
      'server — Keep it is where the keyboard starts.',
    state: { ...onThisMac(), panel: forgetServerPanel('vps') },
    frame: wide({ machines: machines(vps(), lab) }),
  },
]
