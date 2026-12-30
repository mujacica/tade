import type { TadeEvent } from '@tade/core'
import {
  type ChannelOwner,
  placesFrom,
  TADE,
  ThreadFolder,
  threadArea,
  type Waiting,
  waitingThreads,
} from '@tade/core/pure'
import type { Frame, ThreadModelShown, ThreadsFacts } from '../../../src/frame.ts'
import { type AppState, type ScheduleView, showThreadTab } from '../../../src/model.ts'
import { bottomNewItems, menuPanel } from '../../../src/panels/menu/state.ts'
import { promptPanel } from '../../../src/panels/small/state.ts'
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

/**
 * A morning, as the mockup draws it (`tui.png`): #releases, a channel of the
 * person's, holding a pinned topic and threads filed from two projects — one
 * by hand, one by a follow rule — with an agent asking to push; a run of an
 * automation that posts there; and #incidents following Sentry findings.
 */
export const THREAD_LINES: TadeEvent[] = [
  line(0, 'place_made', null, { place: 'channel:releases', name: 'releases', by: 'you' }),
  line(1, 'place_made', null, { place: 'channel:incidents', name: 'incidents', by: 'you' }),
  line(2, 'place_follows', null, {
    place: 'channel:releases',
    rule: { kind: 'task', projects: ['tade', 'tade-mobile'], match: 'release-*' },
  }),
  line(3, 'place_follows', null, {
    place: 'channel:incidents',
    rule: { kind: 'finding', projects: [], match: 'sentry.new-errors:*' },
  }),
  line(4, 'place_pinned', null, { place: 'channel:releases' }),
  line(10, 'thread_started', null, {
    thread: 'topic:r060',
    home: 'channel:releases',
    title: 'Release 0.6.0',
    said: 'Cut 0.6.0 once the two agents land. Track it here.',
    by: 'you',
  }),
  line(11, 'place_pinned', null, { thread: 'topic:r060' }),
  line(12, 'conversation_attached', 'tade/release-0-6-0', {
    integration: 'tade',
    thread: 'topic:r060',
    place: 'channel:releases',
  }),
  line(12, 'task_created', 'tade/release-0-6-0', {
    intent_spoken: 'Tag tade 0.6.0 and push it',
    by: 'orchestrator',
  }),
  line(13, 'said_back', null, {
    text: 'release-0-6-0 in tade; linked it here.',
    thread: 'topic:r060',
  }),
  line(20, 'task_created', 'tade-mobile/mobile-0-1-0-testflight', {
    intent_spoken: 'Ship Tade Mobile 0.1.0 to TestFlight',
    by: 'orchestrator',
  }),
  line(30, 'thread_linked', null, {
    thread: 'task:tade-mobile/mobile-0-1-0-testflight',
    into: 'channel:releases',
  }),
  line(40, 'said', null, {
    text: '@mobile-0-1-0-testflight is the build up?',
    thread: 'topic:r060',
  }),
  line(41, 'said_back', null, {
    text: 'Yes: build 14 is in TestFlight.',
    thread: 'topic:r060',
  }),
  line(44, 'said', null, { text: '/every fri 16:00 post merged PRs here', thread: 'topic:r060' }),
  line(45, 'said_back', null, {
    text: 'Made Weekly release notes: posts a thread here each Friday.',
    thread: 'topic:r060',
  }),
  line(60, 'schedule_fired', null, {
    schedule: 'release-notes',
    due: new Date(NOW - 60 * MINUTE).toISOString(),
    ran: true,
    thread: 'run:release-notes:2026-09-13T13:00:00Z',
    home: 'channel:releases',
    title: 'Weekly release notes',
  }),
  line(80, 'task_done', 'tade-mobile/mobile-0-1-0-testflight', {
    by: 'agent',
    summary: 'Build 14 is in TestFlight.',
  }),
  line(90, 'watch_found', 'search/fix-typeerror', {
    schedule: 'sentry-search',
    watch: 'sentry.new-errors',
    key: 'SEARCH-4F2',
    title: 'TypeError: rank is undefined in ranking.ts',
    proposed: true,
  }),
  line(100, 'question_asked', 'tade/release-0-6-0', {
    id: 'q1',
    question: 'Wants to push to origin/main: git push --follow-tags origin main',
    options: ['Allow', 'Deny…', 'Always'],
    recommended: 0,
    by: 'agent',
    to: 'person',
  }),
  line(110, 'thread_seen', null, { thread: 'topic:r060', upTo: NOW - 78 * MINUTE }),
]

/** Ten questions the orchestrator put to the person about nothing: the Inbox's, never a thread each. */
export const ASKED_LINES: TadeEvent[] = Array.from({ length: 10 }, (_, i) =>
  line(112, 'question_asked', null, {
    id: `o${i}`,
    question: `Question ${i} from the orchestrator?`,
    options: ['yes', 'no'],
    by: 'orchestrator',
    to: 'person',
  }),
)

/**
 * A generic question that became a topic in #general with a thread agent in it
 * (THREADS-FLOW.md §3.1): the old chat, with a home and a title.
 */
export const FAN_LINES: TadeEvent[] = [
  line(70, 'thread_started', null, {
    thread: 'topic:d15c',
    home: 'channel:general',
    title: 'Disk space in Downloads',
    said: 'what is taking all the space in Downloads?',
    by: 'you',
  }),
  line(71, 'said_back', null, {
    text: '41 GB in 212 files older than a year, most of it .dmg installers.',
    thread: 'topic:d15c',
    author: 'agent',
  }),
  line(20, 'thread_started', null, {
    thread: 'topic:p1an',
    home: 'channel:general',
    title: 'Regal plan scrutiny',
    said: 'read the Regal plan and tell me what is weak in it',
    by: 'you',
  }),
  line(22, 'said', null, { text: 'ok, write it up as a one-pager', thread: 'topic:p1an' }),
  line(23, 'thread_seen', null, { thread: 'topic:p1an', upTo: NOW - 97 * MINUTE }),
  line(5, 'thread_started', null, {
    thread: 'topic:o1d0',
    home: 'channel:general',
    title: 'Harness for Junior',
    said: 'which harness should Junior run on?',
    by: 'you',
  }),
  line(6, 'thread_archived', null, { thread: 'topic:o1d0', by: 'tade', auto: true }),
  line(108, 'thread_started', null, {
    thread: 'topic:k7f2',
    home: 'channel:general',
    title: 'Fan noise on the laptop',
    said: 'why is my laptop’s fan going?',
    by: 'you',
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

/**
 * Several orchestrators: #northwind is that company's, its thread's agent could not start and
 * its orchestrator answered; #harbor's group is gone; the rest are Tade's.
 */
export const OWNED_LINES: TadeEvent[] = [
  line(60, 'place_made', null, {
    place: 'channel:northwind',
    name: 'northwind',
    owner: 'northwind',
  }),
  line(61, 'place_made', null, { place: 'channel:harbor', name: 'harbor', owner: 'harbor' }),
  line(113, 'thread_started', null, {
    thread: 'topic:1ive',
    home: 'channel:northwind',
    title: 'Where do you live',
    said: 'where do you live',
    by: 'you',
    with: 'northwind',
  }),
  line(114, 'thread_trouble', null, {
    thread: 'topic:1ive',
    why: 'nw-team is signed out',
    says: 'This thread’s own agent could not start: nw-team is signed out. Northwind is answering instead.',
    with: 'northwind',
  }),
  line(115, 'said_back', null, {
    text: 'With Northwind: I look after ledger, and hear of nothing else.',
    thread: 'topic:1ive',
    with: 'northwind',
  }),
]
/** Whom a channel may belong to there, as the window hands them beside the fold. */
export const OWNERS: ChannelOwner[] = [
  { id: TADE, name: 'Tade' },
  { id: 'northwind', name: 'Northwind' },
  { id: 'bluefin', name: 'Bluefin' },
  { id: 'harbor', name: 'Harbor', gone: true },
]
export function ownedFacts(): ThreadsFacts {
  const facts = threadsFacts(
    [...THREAD_LINES, ...FAN_LINES, ...OWNED_LINES],
    PROJECTS,
    RELEASE_WAITS,
  )
  const whose = new Map(facts.area.channels.map((one) => [one.key as string, one.owner ?? TADE]))
  return {
    ...facts,
    ...figures(),
    owners: {
      all: OWNERS,
      of: new Map(facts.fold.threads.map((one) => [one.key, whose.get(one.home) ?? TADE])),
    },
  }
}

/** What the window's Threads subject would hand the frame for these lines. */
export function threadsFacts(
  lines: readonly TadeEvent[],
  projects: readonly string[],
  waiting: readonly Waiting[],
): ThreadsFacts {
  const places = placesFrom(lines)
  const folder = new ThreadFolder(places, [
    { id: 'sentry-search', project: 'search', does: 'agent' },
    { id: 'release-notes', project: 'tade', name: 'Weekly release notes', does: 'ask' },
  ])
  for (const one of lines) folder.add(one)
  const fold = folder.finish({ places, projects, waiting, now: NOW })
  // When each was last looked at, as the window hands it beside the fold: what RECENT reads.
  const seen = new Map<string, number>()
  for (const [key, told] of places.threads) if (told.seenUpTo > 0) seen.set(key, told.seenUpTo)
  return { area: threadArea(fold, places), fold, links: waitingThreads(waiting, fold), seen }
}

const PROJECTS = ['tade', 'tade-mobile', 'search']

/** What waits on the person in this morning: the release agent asking to push, which the Inbox holds. */
export const RELEASE_WAITS: Waiting[] = [
  {
    ...(INBOX[1] as Waiting),
    key: 'asked:q1',
    project: 'tade',
    task: 'tade/release-0-6-0',
    says: 'Wants to push to origin/main: git push --follow-tags origin main',
    options: ['Allow', 'Deny…', 'Always'],
    recommended: 0,
    asked: 'q1',
  },
]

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
const tall = (over: Partial<Frame> = {}): Frame => frame({ width: 160, height: 46, ...over })
const facts = () => threadsFacts(THREAD_LINES, PROJECTS, RELEASE_WAITS)
const inThreads = (place: string | null, thread: string | null): AppState => ({
  ...onThisMac(),
  side: 'threads',
  threads: { place, thread },
})

/** The fan topic in the lower pane's Threads tab, its agent running in `~` and what it said. */
const fanFacts = (): ThreadsFacts => ({
  ...threadsFacts([...THREAD_LINES, ...FAN_LINES], PROJECTS, RELEASE_WAITS),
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
/** A thread long enough that its middle is folded: eighteen lines, turn about. */
const LONG_LINES: TadeEvent[] = [
  line(50, 'thread_started', null, {
    thread: 'topic:l0ng',
    home: 'channel:general',
    title: 'Which backup to keep',
    said: 'which of the two backups should I keep?',
    by: 'you',
  }),
  ...Array.from({ length: 17 }, (_, n) =>
    line(51 + n, n % 2 ? 'said' : 'said_back', null, {
      text: n % 2 ? `And check ${n}?` : `Check ${n} passed on both.`,
      thread: 'topic:l0ng',
    }),
  ),
  line(110, 'thread_seen', null, { thread: 'topic:l0ng', upTo: NOW }),
]
const longFacts = () =>
  threadsFacts([...THREAD_LINES, ...FAN_LINES, ...LONG_LINES], PROJECTS, RELEASE_WAITS)
/** What the window hands beside the fold: each topic's model and how its agent stands. */
const OPUS: ThreadModelShown = { label: 'Opus 5.5', from: 'default', account: null, pending: false }
const figures = (): Pick<ThreadsFacts, 'models' | 'agents' | 'doing'> => ({
  models: new Map<string, ThreadModelShown>([
    ['topic:k7f2', OPUS],
    ['topic:d15c', OPUS],
    ['topic:p1an', { ...OPUS, label: 'Mistral 5 flash', from: 'thread' }],
    ['topic:r060', OPUS],
    ['channel:general', OPUS],
    ['channel:releases', OPUS],
    ['draft', OPUS],
  ]),
  agents: new Map([
    ['topic:k7f2', 'working' as const],
    ['topic:d15c', 'idle' as const],
  ]),
  // The fan thread's agent mid-turn, in the agent rows' words (`threadDoingOf`).
  doing: new Map([
    ['topic:k7f2', 'Reading mds_stores.log'],
    ['topic:d15c', 'Idle'],
  ]),
})
/** Every thread, with the fan thread's agent reply and the figures beside the fold. */
const generalFacts = (): ThreadsFacts => ({ ...fanFacts(), ...figures() })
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
      'The Threads place, under the Inbox on the rail, with nothing chosen: THREADS and its count, ' +
      'PINNED, then CHANNELS — #general first, for what is nobody’s project — and #general’s ' +
      'threads down the middle. No section per project: a project is a filter on a channel.',
    state: inThreads(null, null),
    frame: wide({ threads: facts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-channel-holding-two-projects',
    about:
      'As the mockup draws it: #releases chosen, its threads down the middle — a pinned topic, ' +
      'tasks filed from tade and tade-mobile, an automation’s run — each with its kind and where ' +
      'it lives, who spoke last, its age and what is unread, the follow rule under them and the ' +
      'keys. On the right the pinned topic’s whole conversation, the agent’s push drawn once as ' +
      'a card with its numbered answers and also in Inbox.',
    state: inThreads('channel:releases', 'topic:r060'),
    frame: wide({ threads: facts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-question-in-its-thread',
    about:
      'A task filed in #releases by hand, open: what its agent said, and that its work is done — a ' +
      'task’s conversation is its agent’s, shown here only because it was filed.',
    state: inThreads('channel:releases', 'task:tade-mobile/mobile-0-1-0-testflight'),
    frame: wide({ threads: facts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-thread-agent-replying',
    about:
      'As §10 draws it: the side is RECENT — the threads you were last in — PINNED, then each ' +
      'channel a group with its unread, its order and +, its newest threads one line each ' +
      '(dot, title, age), + N more and a folded Archived. The open thread takes the rest: its ' +
      'title, channel, agent working and the model chip; its messages and when it began; the ' +
      'conversation with a ─ New ─ rule above what came since you looked, and what its agent is ' +
      'doing now, in the agent rows’ words.',
    state: {
      ...inThreads('channel:general', 'topic:k7f2'),
      threads: { place: 'channel:general', thread: 'topic:k7f2', since: NOW - 11 * MINUTE },
    },
    frame: tall({ threads: generalFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-long-thread-folded',
    about:
      'A thread read beside its channel, as Slack has it: #general’s threads with the open one ' +
      'lit, then the conversation. A long one opens with its middle folded to one row between ' +
      'its first message and its newest five; pressed, or o, it is all there, and folds again. ' +
      'wide, or w, gives it the whole pane.',
    state: {
      ...inThreads('channel:general', 'topic:l0ng'),
      threads: { place: 'channel:general', thread: 'topic:l0ng', opened: NOW },
    },
    frame: tall({ threads: longFacts() }),
  },
  {
    name: 'a-thread-on-the-whole-pane',
    about: 'The same thread, widened: the channel beside it is gone, and beside brings it back.',
    state: {
      ...inThreads('channel:general', 'topic:l0ng'),
      threads: { place: 'channel:general', thread: 'topic:l0ng', opened: NOW, wide: true },
    },
    frame: tall({ threads: longFacts() }),
  },
  {
    name: 'who-is-in-a-thread',
    about:
      'i on an open thread: who answers in it — its channel’s orchestrator, Tade’s own here — and ' +
      'every agent called from it, first seen first, each with how it stands now in the agent ' +
      'rows’ words: the release task made here, asking you. Each reply is said by its agent’s ' +
      'name, never a bare agent.',
    state: {
      ...inThreads('channel:releases', 'topic:r060'),
      threads: { place: 'channel:releases', thread: 'topic:r060', info: true },
    },
    frame: wide({
      threads: {
        ...ownedFacts(),
        called: new Map([['tade/release-0-6-0', 'needs-you']]),
      },
      waiting: RELEASE_WAITS,
    }),
  },
  {
    name: 'a-new-thread-draft',
    about:
      'n in Threads: a new thread is a draft on this face alone — a ✎ New thread row at the top ' +
      'of its channel, an empty page saying the first send starts it and names it, and its model ' +
      'chip. Nothing is in the journal until something is sent; leaving it drops it.',
    state: {
      ...inThreads('channel:general', null),
      threads: { place: 'channel:general', thread: null, draft: { place: 'channel:general' } },
      dictation: '',
    },
    frame: tall({ threads: generalFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-channel-page-sorted',
    about:
      'A channel opened by its name: every live thread with three lines — dot, title, when; who ' +
      'spoke last; its agent, model, messages and what asks you — sorted by name (s cycles recent, ' +
      'unread, newest, a–z, said in the heading), Archived opened under it down the side.',
    state: {
      ...inThreads('channel:general', null),
      threads: {
        place: 'channel:general',
        thread: null,
        sorts: { 'channel:general': 'name' },
      },
      opened: ['threads-archived:channel:general'],
    },
    frame: tall({ threads: generalFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-channels-automations',
    about:
      '#releases’ Autos (`a`): the schedules that post there — a weekly ask whose every run is a ' +
      'thread of its own here, and a paused one — each with Pause and Run now, and Every… and ' +
      'Watch… to make one that posts here, as /every and /watch do.',
    state: {
      ...inThreads('channel:releases', null),
      threads: { place: 'channel:releases', thread: null, automations: true },
    },
    frame: wide({ threads: facts(), waiting: RELEASE_WAITS, schedules: AUTOMATIONS }),
  },
  {
    name: 'channels-by-company',
    about:
      'Several orchestrators: each heads the channels that are its, by its letter on its colour, ' +
      'with a + that makes one there — Bluefin has none yet, and Harbor’s group is gone, so nobody ' +
      'answers there. RECENT says whose each thread is. The open thread says who answers in it, ' +
      'why its own agent could not start, and the answer is under the company’s name.',
    state: inThreads('channel:northwind', 'topic:1ive'),
    frame: tall({ threads: ownedFacts(), waiting: RELEASE_WAITS, threadAsks: 'Northwind' }),
  },
  {
    name: 'a-channel-made-for-a-company',
    about:
      'Making a channel where there are several orchestrators asks whose it is: its name says ' +
      'Northwind, so Northwind is picked, and tab or a click picks another.',
    state: {
      ...inThreads('channel:northwind', null),
      panel: {
        ...promptPanel('channel-new', 'New channel', 'NAME', 'northwind-refunds'),
        owners: OWNERS.filter((one) => !one.gone),
      },
    },
    frame: tall({ threads: ownedFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'the-inbox-linking-to-threads',
    about:
      'The Inbox with each row saying where its card is in the threads — its home, and the ' +
      'channels it is linked into — and Open in thread on the card.',
    state: { ...onThisMac(), side: 'decisions', decision: 'asked:q1' },
    frame: wide({ threads: facts(), waiting: RELEASE_WAITS }),
  },
]
