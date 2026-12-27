import type { TadeEvent } from '@tade/core'
import { placesFrom, ThreadFolder, threadArea, type Waiting, waitingThreads } from '@tade/core/pure'
import type { Frame, ThreadsFacts } from '../../../src/frame.ts'
import { type AppState, type ScheduleView, showThreadTab } from '../../../src/model.ts'
import { bottomNewItems, menuPanel } from '../../../src/panels/menu/state.ts'
import { frame, NOW, type Scenario } from './fixtures.ts'
import { INBOX, onThisMac } from './machines.ts'

// The Threads place (THREADS.md §3.1), drawn from journal lines folded by
// `@tade/core`'s own `ThreadFolder` — never a hand-built `Thread` — so the
// screen is what the window would draw from the same journal.

const MINUTE = 60_000
let seq = 0
const line = (
  minute: number,
  type: string,
  task: string | null,
  detail: Record<string, unknown>,
): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(NOW - (120 - minute) * MINUTE).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

/** A morning: a release channel following two projects, a pinned topic, a Sentry finding, a question. */
export const THREAD_LINES: TadeEvent[] = [
  line(0, 'place_made', null, { place: 'channel:releases', name: 'releases', by: 'you' }),
  line(1, 'place_made', null, { place: 'channel:incidents', name: 'incidents', by: 'you' }),
  line(2, 'place_follows', null, {
    place: 'channel:releases',
    rule: { kind: 'task', projects: ['checkout', 'search'], match: 'release-*' },
  }),
  line(3, 'place_follows', null, {
    place: 'channel:incidents',
    rule: { kind: 'finding', projects: [], match: 'sentry.new-errors:*' },
  }),
  line(10, 'thread_started', null, {
    thread: 'topic:r060',
    home: 'channel:releases',
    title: 'Release 0.6.0',
    said: 'Cut 0.6.0 once the two agents land. Track it here.',
    by: 'you',
  }),
  line(11, 'place_pinned', null, { thread: 'topic:r060' }),
  line(12, 'task_created', 'checkout/release-0-6-0', {
    intent_spoken: 'Tag checkout 0.6.0 and write its notes',
    by: 'orchestrator',
  }),
  line(14, 'said', null, { text: 'Is the stripe bump in it?', thread: 'topic:r060' }),
  line(15, 'said_back', null, {
    text: 'Yes: stripe-v15 merged at 09:40, so 0.6.0 carries it.',
    thread: 'topic:r060',
  }),
  line(20, 'task_created', 'tade/intake-webhooks', {
    intent_spoken: 'Wire the GitHub webhook to the doorbell',
    by: 'orchestrator',
  }),
  line(40, 'question_asked', 'tade/intake-webhooks', {
    id: 'q1',
    question: INBOX[1]?.says,
    options: ['Register it now', 'Wait for the doorbell'],
    recommended: 0,
    by: 'agent',
    to: 'person',
  }),
  line(50, 'watch_found', 'search/fix-typeerror', {
    schedule: 'sentry-search',
    watch: 'sentry.new-errors',
    key: 'SEARCH-4F2',
    title: 'TypeError: rank is undefined in ranking.ts',
    proposed: true,
  }),
  line(60, 'thread_linked', null, {
    thread: 'task:tade/intake-webhooks',
    into: 'channel:releases',
  }),
  line(70, 'thread_seen', null, { thread: 'topic:r060', upTo: NOW - 110 * MINUTE }),
]

/**
 * A generic question that became a topic in #tade-here with a thread agent in it
 * (THREADS-FLOW.md §3.1): the old chat, with a home and a title.
 */
export const FAN_LINES: TadeEvent[] = [
  line(108, 'thread_started', null, {
    thread: 'topic:k7f2',
    home: 'channel:tade-here',
    title: 'Fan noise',
    said: 'why is my laptop’s fan going?',
    by: 'orchestrator',
  }),
  line(108, 'said_back', null, {
    text: 'Window at 0.2 cores, agents idle. Something outside Tade. Started an agent here to look; it has no task and no project, and costs like any agent. Stop: tade_run_stop here/k7f2',
    thread: 'topic:k7f2',
  }),
  line(110, 'permission_request', 'here/k7f2', {
    summary: 'Wants to run sudo mdutil -i off ~/Library/Developer',
    tool: 'Bash',
  }),
]

/** What the window's Threads subject would hand the frame for these lines. */
export function threadsFacts(
  lines: readonly TadeEvent[],
  projects: readonly string[],
  waiting: readonly Waiting[],
): ThreadsFacts {
  const places = placesFrom(lines)
  const folder = new ThreadFolder(places, [
    { id: 'sentry-search', project: 'search', does: 'agent' },
  ])
  for (const one of lines) folder.add(one)
  const fold = folder.finish({ places, projects, waiting, now: NOW })
  return { area: threadArea(fold, places, projects), fold, links: waitingThreads(waiting, fold) }
}

const PROJECTS = ['checkout', 'search', 'tade']

/** Schedules as AUTOMATIONS has them: two posting into #releases, one plain, one watch. */
const AUTOMATIONS: ScheduleView[] = [
  {
    id: 'release-notes',
    name: 'Weekly release notes',
    project: 'checkout',
    said: 'every Friday at 4, post merged PRs here',
    kind: 'ask',
    does: 'asks the orchestrator',
    prompt: 'Summarise PRs merged this week in checkout and search',
    when: 'every Friday at 16:00',
    once: false,
    next: [NOW + 26 * 60 * MINUTE],
    paused: false,
    by: 'you',
    missed: 'once',
    runs: [],
    posts: { place: 'channel:releases', thread: 'new' },
  },
  {
    id: 'tag-check',
    name: 'Tags pushed',
    project: 'search',
    said: '',
    kind: 'ask',
    does: 'asks the orchestrator',
    prompt: 'Did every release tag reach origin?',
    when: 'every day at 09:00',
    once: false,
    next: [],
    paused: true,
    by: 'orchestrator',
    missed: 'skip',
    runs: [],
    posts: { place: 'channel:releases' },
  },
  {
    id: 'sentry-checkout',
    name: 'New Sentry errors',
    project: 'checkout',
    said: '',
    kind: 'watch',
    does: 'looks with sentry.new-errors, and proposes work on what it finds to the orchestrator',
    prompt: '',
    when: 'every hour',
    once: false,
    next: [NOW + 20 * MINUTE],
    paused: false,
    by: 'extension:sentry',
    missed: 'once',
    runs: [],
    watch: {
      id: 'sentry.new-errors',
      turnedOnBy: 'you',
      found: 'agent',
      most: 2,
      looks: [],
      findings: [],
    },
  },
]
const wide = (over: Partial<Frame> = {}): Frame => frame({ width: 160, height: 34, ...over })
const facts = () => threadsFacts(THREAD_LINES, PROJECTS, INBOX)
const inThreads = (place: string | null, thread: string | null): AppState => ({
  ...onThisMac(),
  side: 'threads',
  threads: { place, thread },
})

/** The fan topic in the lower pane's Threads tab, its agent running in `~` and what it said. */
const fanFacts = (): ThreadsFacts => ({
  ...threadsFacts([...THREAD_LINES, ...FAN_LINES], PROJECTS, INBOX),
  said: {
    thread: 'topic:k7f2',
    words: [
      {
        n: 1,
        at: NOW - 11 * MINUTE,
        says: 'mds_stores at 180% for 20 min: Spotlight is reindexing ~/Library/Developer. Exclude it?',
      },
    ],
  },
})
const fanTab = (): Partial<Frame> => ({
  threads: fanFacts(),
  waiting: INBOX,
  threadTab: {
    thread: 'topic:k7f2',
    agent: { agent: 'here/k7f2', state: 'running', since: NOW - 3 * MINUTE, cwd: '~' },
  },
})
const inFanTab = (): AppState => ({
  ...showThreadTab({ ...onThisMac(), project: 'tade' }, 'topic:k7f2'),
  dictation: null,
  bottomMode: 'max',
})

export const THREAD_SCREENS: Scenario[] = [
  {
    name: 'a-thread-in-the-lower-pane',
    about:
      'One Threads tab beside the orchestrator and the terminals, in place of a tab per chat: ' +
      'a generic question became a topic in #tade-here with a thread agent in it. Its head says ' +
      'the agent has no task, how long it has run and where, with Stop; its approval is a card ' +
      'in the thread, and a bare line steers the agent while @tade asks Tade.',
    state: inFanTab(),
    frame: wide(fanTab()),
  },
  {
    name: 'the-plus-under-the-tabs',
    about:
      'The `+` at the end of the lower pane’s tabs: New thread, New thread with an agent — what ' +
      '“open me a claude” is now — and a terminal. No chat per harness, and no picker to bring ' +
      'one back: a stopped agent’s thread is still in the list, and typing in it brings it back.',
    state: {
      ...inFanTab(),
      bottomMode: 'open',
      panel: menuPanel({ kind: 'bottom-new' }, 'Open below', { row: 23, col: 52 }),
    },
    frame: wide({ ...fanTab(), panel: { items: bottomNewItems() } }),
  },
  {
    name: 'a-stopped-agents-thread',
    about:
      'A thread whose agent stopped: the thread and its conversation stay, its head says typing ' +
      'brings the agent back, and Start agent does the same from its button.',
    state: inFanTab(),
    frame: wide({
      ...fanTab(),
      threadTab: { thread: 'topic:k7f2', agent: { agent: 'here/k7f2', state: 'stopped' } },
    }),
  },
  {
    name: 'threads-every-place',
    about:
      'The Threads place, under the Inbox on the rail: what you pinned, your channels with ' +
      '#tade-here, then a section per project, each with what is unread and what asks you in it.',
    state: inThreads(null, null),
    frame: wide({ threads: facts(), waiting: INBOX }),
  },
  {
    name: 'a-channel-holding-two-projects',
    about:
      '#releases: a pinned topic thread homed here, and task threads from two projects shown ' +
      'by a follow rule and by hand, each keeping its own project as its home. The topic is ' +
      'open: what you said in it, and Tade’s answer filed under it.',
    state: inThreads('channel:releases', 'topic:r060'),
    frame: wide({ threads: facts(), waiting: INBOX }),
  },
  {
    name: 'a-question-in-its-thread',
    about:
      'A task’s thread with its agent’s question drawn where it was asked: the same item the ' +
      'Inbox draws, opened from here to answer.',
    state: inThreads('project:tade', 'task:tade/intake-webhooks'),
    frame: wide({ threads: facts(), waiting: INBOX }),
  },
  {
    name: 'a-channels-automations',
    about:
      '#releases’ Automations (`a`): the schedules that post there — a weekly ask whose every ' +
      'run is a thread of its own here, and a paused one — each with Pause and Run now, and ' +
      'Every… and Watch… to make one that posts here, as /every and /watch do.',
    state: {
      ...inThreads('channel:releases', null),
      threads: { place: 'channel:releases', thread: null, automations: true },
    },
    frame: wide({ threads: facts(), waiting: INBOX, schedules: AUTOMATIONS }),
  },
  {
    name: 'a-sections-automations',
    about:
      'A project’s section’s Automations: every schedule of the project, a watch first, then ' +
      'what runs on a clock — the ones that post elsewhere say where.',
    state: {
      ...inThreads('project:checkout', null),
      threads: { place: 'project:checkout', thread: null, automations: true },
    },
    frame: wide({ threads: facts(), waiting: INBOX, schedules: AUTOMATIONS }),
  },
  {
    name: 'the-inbox-linking-to-threads',
    about:
      'The Inbox with each row saying where its card is in the threads — its home, and the ' +
      'channels it is linked into — and Open in thread on the card.',
    state: { ...onThisMac(), side: 'decisions', decision: 'asked:q1' },
    frame: wide({ threads: facts(), waiting: INBOX }),
  },
]
