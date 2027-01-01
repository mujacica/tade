import type { TadeEvent } from '@tade/core'
import {
  type Askable,
  type ChannelOwner,
  NEW_AGENT,
  placesFrom,
  TADE,
  ThreadFolder,
  threadArea,
  type Waiting,
  waitingThreads,
} from '@tade/core/pure'
import type { Frame, ThreadModelShown, ThreadsFacts } from '../../../src/frame.ts'
import { type AppState, pageOf, type ScheduleView } from '../../../src/model.ts'
import { promptPanel } from '../../../src/panels/small/state.ts'
import { skinFor } from '../../../src/skin.ts'
import { frame, NOW, type Scenario } from './fixtures.ts'
import { INBOX, onThisMac } from './machines.ts'

// The Threads place (THREADS.md §3.1), drawn from journal lines folded by
// `@tade/core`'s own `ThreadFolder` — never a hand-built `Thread` — so the
// screen is what the window would draw from the same journal.

const MINUTE = 60_000
let seq = 0
export const line = (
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
 * A thread whose agent answered as Slack writes (#106) — `*bold*`, `<url|words>`, a bullet list and
 * a Markdown table — and which called a task from its line (#108): the person's `@` line drawn
 * once, as theirs, and the agent named as called.
 */
export const SLACK_LINES: TadeEvent[] = [
  line(100, 'thread_started', null, {
    thread: 'topic:s1ak',
    home: 'channel:general',
    title: 'Which tests are slow',
    said: 'which of our test files are slowest?',
    by: 'you',
  }),
  line(104, 'said_back', null, {
    text:
      '*Three* files take most of the time — see <https://ci.example/run/41|run 41>:\n' +
      '• `heart.test.ts` waits on a real git repo\n• `screens.test.ts` draws every scenario\n\n' +
      '| File | Seconds |\n|---|---|\n| heart.test.ts | 41 |\n| screens.test.ts | 18 |\n| live.test.ts | 9 |',
    thread: 'topic:s1ak',
    author: 'agent',
  }),
  line(106, 'said', null, {
    text: '@speed-up-heart-tests can you look at the first one?',
    thread: 'topic:s1ak',
    to: ['tade/speed-up-heart-tests'],
  }),
  line(106, 'task_created', 'tade/speed-up-heart-tests', {
    intent_spoken: 'Make heart.test.ts faster',
    by: 'orchestrator',
    thread: 'topic:s1ak',
  }),
]

/**
 * A morning in #general as Slack draws one: what the person typed there, each with what hangs
 * under it — answered by Tade, by a task's agent asked with `@`, a note nobody answers, an
 * automation's — and a fix whose agent works in the thread it was asked for in, with a question.
 */
export const STREAM_LINES: TadeEvent[] = [
  line(2, 'thread_started', null, {
    thread: 'topic:d15k',
    home: 'channel:general',
    title: 'Disk space in Downloads',
    said: 'what is eating my disk in ~/Downloads?',
    by: 'you',
    answerer: 'orchestrator',
    to: [TADE],
  }),
  line(4, 'said_back', null, {
    text: '41 GB in 212 files older than a year, most of it .dmg installers.',
    thread: 'topic:d15k',
    from: TADE,
  }),
  line(20, 'thread_started', null, {
    thread: 'topic:n0te',
    home: 'channel:general',
    title: 'Regal annual price',
    said: 'note: ask Regal about the annual price before Friday',
    by: 'you',
    answerer: 'nobody',
    to: [],
  }),
  line(60, 'thread_started', null, {
    thread: 'topic:l0gin',
    home: 'channel:general',
    title: 'Safari login fails',
    said: 'login fails on Safari since this morning, can you get it fixed?',
    by: 'you',
    answerer: 'orchestrator',
    to: [TADE],
  }),
  line(61, 'task_created', 'tade/login-safari', {
    intent_spoken: 'Keep SameSite on the session cookie',
    by: 'orchestrator',
  }),
  line(61, 'conversation_attached', 'tade/login-safari', {
    integration: 'tade',
    thread: 'topic:l0gin',
    place: 'channel:general',
    by: 'orchestrator',
  }),
  line(62, 'said_back', null, {
    text: 'The cookie lost `SameSite` in #612. I started an agent on it; it reports here.',
    thread: 'topic:l0gin',
    from: TADE,
  }),
  line(80, 'thread_started', null, {
    thread: 'topic:cache',
    home: 'channel:general',
    title: 'CI cache progress',
    said: '@ci-cache how far is the cache work?',
    by: 'you',
    answerer: 'tade/ci-cache',
    to: ['tade/ci-cache'],
  }),
  line(81, 'said_back', null, {
    text: 'Half way: restore works, save is slow on macOS.',
    thread: 'topic:cache',
    author: 'agent',
    from: 'tade/ci-cache',
  }),
  line(90, 'thread_seen', null, { thread: 'topic:d15k', upTo: NOW - 60 * MINUTE }),
  line(90, 'thread_seen', null, { thread: 'topic:cache', upTo: NOW - 30 * MINUTE }),
  line(90, 'thread_seen', null, { thread: 'topic:l0gin', upTo: NOW - 50 * MINUTE }),
  line(112, 'said_back', null, {
    text: 'I would keep the old cookie for one release: nobody notices.',
    thread: 'topic:l0gin',
    from: TADE,
  }),
  line(118, 'said', null, { text: 'ok, do that', thread: 'topic:l0gin', to: [TADE] }),
]
const streamFacts = (): ThreadsFacts => {
  const facts = threadsFacts([...THREAD_LINES, ...STREAM_LINES], PROJECTS, RELEASE_WAITS)
  return {
    ...facts,
    ...figures(),
    called: new Map([
      ['tade/login-safari', 'working'],
      ['tade/ci-cache', 'idle'],
      ['tade/release-0-6-0', 'needs-you'],
    ]),
    jobs: new Map([
      ['tade/login-safari', { title: null, doing: 'Running the tests', model: 'Opus 5.5' }],
    ]),
    thinking: true,
  }
}
/** Who can be asked in the login thread, as the window hands them once an `@` is typed. */
export const ASKABLE: Askable[] = [
  {
    id: 'tade/login-safari',
    says: 'login-safari',
    kind: 'agent',
    project: 'tade',
    state: 'working',
    inThread: true,
    why: null,
  },
  {
    id: TADE,
    says: 'tade',
    kind: 'orchestrator',
    project: null,
    state: null,
    inThread: true,
    why: null,
  },
  {
    id: NEW_AGENT,
    name: 'A new agent',
    says: 'agent',
    kind: 'agent',
    project: null,
    state: null,
    inThread: false,
    why: null,
  },
  {
    id: 'tade/ci-cache',
    says: 'ci-cache',
    kind: 'agent',
    project: 'tade',
    state: 'idle',
    inThread: false,
    why: null,
  },
].map((one) => ({ name: one.says, ...one }) as Askable)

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
  // When each was last looked at, as the window hands it beside the fold.
  const seen = new Map<string, number>()
  for (const [key, told] of places.threads)
    if (told.lookedAt !== undefined) seen.set(key, told.lookedAt)
  return { area: threadArea(fold, places), fold, links: waitingThreads(waiting, fold), seen }
}

export const PROJECTS = ['tade', 'tade-mobile', 'search']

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
export const AUTOMATIONS: ScheduleView[] = [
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
export const inThreads = (place: string | null, thread: string | null): AppState => ({
  ...onThisMac(),
  side: 'threads',
  threads: { place, thread },
})

/** The fan topic, and what its agent said. */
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
/** A thread longer than its room: eighteen lines, turn about. */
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
/** The fan thread pinned, so a channel's list draws a pinned thread first. */
const PIN_FAN: TadeEvent[] = [line(112, 'place_pinned', null, { thread: 'topic:k7f2' })]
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
/**
 * Two days in #general as a chat client draws them: a question from yesterday, what an agent said
 * since you looked (NEW), and the thread under the question — an answer with a quote, a link and a
 * name in it, a check that failed, the CI that passed, and the work finished.
 */
export const DAYS_LINES: TadeEvent[] = [
  line(-1300, 'thread_started', null, {
    thread: 'topic:cook1e',
    home: 'channel:general',
    title: 'Safari login fails',
    said: 'login fails on Safari since this morning, can you get it fixed? https://status.example/login',
    by: 'you',
    answerer: 'orchestrator',
    to: [TADE],
  }),
  line(-1290, 'conversation_attached', 'tade/login-safari', {
    integration: 'tade',
    thread: 'topic:cook1e',
    place: 'channel:general',
    by: 'orchestrator',
  }),
  line(-1280, 'said_back', null, {
    text: '@login-safari has it. The browser says:\n\n> This Set-Cookie was blocked: it has no SameSite.\n\nSee [the run](https://ci.example/run/41), then `cookies.ts`.',
    thread: 'topic:cook1e',
    from: TADE,
  }),
  line(20, 'check_ran', 'tade/login-safari', {
    check: 'tests',
    state: 'failed',
    by: 'tade/login-safari',
  }),
  line(40, 'ci_settled', 'tade/login-safari', { state: 'passed' }),
  line(50, 'said', null, {
    text: '@login-safari is it in the release?',
    thread: 'topic:cook1e',
    to: ['tade/login-safari'],
  }),
  line(52, 'said_back', null, {
    text: 'Yes: it is on main, and goes out with 0.6.0.',
    thread: 'topic:cook1e',
    author: 'agent',
    from: 'tade/login-safari',
  }),
  line(60, 'thread_seen', null, { thread: 'topic:cook1e', upTo: NOW - 75 * MINUTE }),
  line(90, 'thread_started', null, {
    thread: 'topic:n0tes',
    home: 'channel:general',
    title: 'Release notes',
    said: 'Release notes for the week, from **14 merged PRs**: https://notes.example/0-6-0',
    by: 'agent',
  }),
  line(91, 'said_back', null, {
    text: 'Read them; the login fix is missing.',
    thread: 'topic:n0tes',
    from: TADE,
  }),
]
/** A white terminal that says so, as Terminal's light profiles do. */
const LIGHT = skinFor({ TERM: 'xterm-ghostty', COLORTERM: 'truecolor' }, true, {
  ground: { r: 255, g: 255, b: 255 },
  text: { r: 28, g: 28, b: 28 },
})
const WIDTHS = [
  ['narrow', 100],
  ['usual', 150],
  ['wide', 210],
] as const
/** That channel and that thread at the three widths, on a dark ground and on a white one. */
const DAYS: Scenario[] = WIDTHS.flatMap(([size, width]) =>
  (['dark', 'light'] as const).map((ground) => ({
    name: `two-days-in-a-channel-${size}-${ground}`,
    about:
      'A channel over two days with NEW where what you have not seen begins, and its thread: the ' +
      'first message, its replies row, a quote, a failed check and a pass behind their bars, ' +
      `links and names coloured. ${width} columns, ${ground}${size === 'narrow' ? ', the thread in its channel’s place' : ''}.`,
    state: {
      ...inThreads('channel:general', 'topic:cook1e'),
      threads: {
        place: 'channel:general',
        thread: 'topic:cook1e',
        since: NOW - 75 * MINUTE,
        ...(size === 'narrow' ? {} : { line: 'channel' as const }),
      },
    },
    frame: frame({
      width,
      height: 48,
      threads: {
        ...threadsFacts([...THREAD_LINES, ...DAYS_LINES], PROJECTS, RELEASE_WAITS),
        ...figures(),
        called: new Map([['tade/login-safari', 'done']]),
      },
      waiting: RELEASE_WAITS,
      ...(ground === 'light' ? { skin: LIGHT } : {}),
    }),
  })),
)
/** The same at the three widths, read further up in both, with something said in each since. */
const NEWER: Scenario[] = WIDTHS.map(([size, width]) => ({
  name: `new-below-a-conversation-${size}`,
  about:
    'Scrolled up in a channel and in its thread, with messages come since: the way back to the ' +
    `newest says how many, in amber. ${width} columns${size === 'narrow' ? ', the thread in its channel’s place' : ''}.`,
  state: readingUp(size === 'narrow'),
  frame: frame({
    width,
    height: 24,
    threads: {
      ...threadsFacts([...THREAD_LINES, ...DAYS_LINES], PROJECTS, RELEASE_WAITS),
      ...figures(),
      called: new Map([['tade/login-safari', 'done']]),
    },
    waiting: RELEASE_WAITS,
  }),
}))
/** Somebody reading further up the two days' thread and its channel, both left before the last words. */
function readingUp(narrow: boolean): Scenario['state'] {
  const state: Scenario['state'] = {
    ...inThreads('channel:general', 'topic:cook1e'),
    threads: {
      place: 'channel:general',
      thread: 'topic:cook1e',
      ...(narrow ? {} : { line: 'channel' as const }),
    },
    listScroll: 3,
    listEnd: NOW - 60 * MINUTE,
  }
  return { ...state, page: { of: pageOf(state), offset: 0, end: NOW - 80 * MINUTE } }
}
export const THREAD_SCREENS: Scenario[] = [
  ...DAYS,
  ...NEWER,
  {
    name: 'a-channel-as-its-messages',
    about:
      'Slack for agents: #general is what was typed in it, newest at the foot, each message with who ' +
      'answered, how many replies and what is happening there. Its thread stands beside it — the ' +
      'answer, the agent it started as one card, what came since you looked, and Tade thinking. The ' +
      'line is the channel’s, and says who will answer.',
    state: {
      ...inThreads('channel:general', 'topic:l0gin'),
      threads: {
        place: 'channel:general',
        thread: 'topic:l0gin',
        since: NOW - 8 * MINUTE,
        line: 'channel',
      },
    },
    frame: tall({ threads: streamFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-name-picked-after-an-at',
    about:
      'An @ in a thread’s own box: who can be asked there, those in the thread first, then ' +
      'orchestrators, then agents. Northwind answers only in its own channels, so it is listed with ' +
      'why and cannot be picked. The box’s border says who the words go to as they stand.',
    state: {
      ...inThreads('channel:general', 'topic:l0gin'),
      typingIn: 'topic:l0gin',
      dictation: 'is this right, @',
    },
    frame: tall({
      threads: streamFacts(),
      waiting: RELEASE_WAITS,
      askable: ASKABLE,
      mention: { q: '', who: ASKABLE },
    }),
  },
  {
    name: 'a-narrow-window-in-a-thread',
    about:
      'Under 140 columns a thread takes its channel’s place: ‹ goes back, and its line ' +
      'says what is typed there is a note unless it mentions somebody.',
    state: inThreads('channel:general', 'topic:l0gin'),
    frame: frame({ width: 110, height: 40, threads: streamFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-channels-threads-as-one-list',
    about:
      'Slack’s shape (Amir, 31 Dec): the side is the channels and nothing else, # general lit; the ' +
      'main area is its threads as one list — the pinned first with ★, then by activity — two lines ' +
      'each: dot, title, how many are new (never a 0) and when; who said the last line and how its ' +
      'agent stands. One ✎ New thread in the head, Archived one entry at the foot, and sort and ' +
      'automations keys at the foot rather than buttons that read as threads.',
    state: inThreads('channel:general', null),
    frame: tall({
      threads: {
        ...threadsFacts([...THREAD_LINES, ...FAN_LINES, ...PIN_FAN], PROJECTS, RELEASE_WAITS),
        ...figures(),
      },
      waiting: RELEASE_WAITS,
    }),
  },
  {
    name: 'a-thread-read-as-slack',
    about:
      'A thread’s agent wrote as Slack does (#106): *bold* is bold, a link reads by its words, ' +
      'bullets are a list and a Markdown table is laid out as one. The person’s @ line is drawn ' +
      'once, the name in it coloured.',
    state: inThreads('channel:general', 'topic:s1ak'),
    frame: tall({
      threads: {
        ...threadsFacts([...THREAD_LINES, ...FAN_LINES, ...SLACK_LINES], PROJECTS, RELEASE_WAITS),
        ...figures(),
        called: new Map([['tade/speed-up-heart-tests', 'working']]),
      },
      waiting: RELEASE_WAITS,
    }),
  },
  {
    name: 'threads-every-place',
    about:
      'The Threads place, as Slack’s: down the side the channels alone — # name, its unread only ' +
      'above nought, + Add channel — never a RECENT list or a thread twice. #general, open, has ' +
      'nothing yet: its head says who answers and the one ✎ New thread.',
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
      'A thread open: the side still the channels, # general lit. The thread takes the main ' +
      'area — ‹ goes back — its first message, how many replies, its agent working and the model ' +
      'chip, then the replies with NEW above what came since you looked, and what its agent is ' +
      'doing now, in the agent rows’ words.',
    state: {
      ...inThreads('channel:general', 'topic:k7f2'),
      threads: { place: 'channel:general', thread: 'topic:k7f2', since: NOW - 11 * MINUTE },
    },
    frame: tall({ threads: generalFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-long-thread-in-full',
    about:
      'A thread read beside its channel, as Slack has it: #general’s messages with the open one ' +
      'lit, then the conversation: every reply in full, opened at its newest and scrolled for ' +
      'the rest. wide, or w, gives it the whole pane.',
    state: {
      ...inThreads('channel:general', 'topic:l0ng'),
      threads: { place: 'channel:general', thread: 'topic:l0ng', opened: NOW },
    },
    frame: tall({ threads: longFacts() }),
  },
  {
    name: 'a-thread-on-the-whole-pane',
    about:
      'The same thread, widened: the channel beside it is gone, the way back to it heads the ' +
      'thread, and beside, or w, brings it back.',
    state: {
      ...inThreads('channel:general', 'topic:l0ng'),
      threads: { place: 'channel:general', thread: 'topic:l0ng', opened: NOW, wide: true },
    },
    frame: tall({ threads: longFacts() }),
  },
  {
    name: 'who-is-in-a-thread',
    about:
      'i, or ⋯, on an open thread: what it is called, who answers in it, when it began, and ' +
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
      'n in Threads: the line, on the open channel — typing there is a new thread. The line ' +
      'says a new agent is asked, by its @agent, and what it will run on. Nothing is in the ' +
      'journal until it is sent.',
    state: {
      ...inThreads('channel:general', null),
      threads: {
        place: 'channel:general',
        thread: null,
        line: 'channel',
      },
      typingIn: 'channel:general',
      dictation: '@agent why is my fan so loud?',
    },
    frame: tall({ threads: generalFacts(), waiting: RELEASE_WAITS, askable: ASKABLE }),
  },
  {
    name: 'a-thread-written-in-a-narrow-window',
    about:
      'Eighty by twenty-four, the cursor in the channel’s own box at its foot: its border is lit ' +
      'and says a note is one. The line below is Tade’s, with what was left half written on it.',
    state: {
      ...inThreads('channel:general', null),
      typingIn: 'channel:general',
      dictation: 'ask Regal about the price',
      orchestratorDraft: 'what is left for today?',
    },
    frame: frame({ width: 80, height: 24, threads: generalFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'tade-asked-beside-a-thread',
    about:
      'The cursor in Tade’s line with a thread open: its rule is lit, and the channel’s and the ' +
      'thread’s boxes each keep what is half written in them.',
    state: {
      ...inThreads('channel:general', 'topic:l0gin'),
      dictation: 'what is left for today?',
      boxes: {
        'channel:general': { text: 'ask Regal about the price', attached: [] },
        'topic:l0gin': { text: 'and on Firefox?', attached: ['/tmp/login.png'] },
      },
    },
    frame: tall({ threads: streamFacts(), waiting: RELEASE_WAITS }),
  },
  {
    name: 'a-channel-page-sorted',
    about:
      'A channel’s threads as a list by name: s goes from its messages as sent through latest reply, ' +
      'unread, newest and a–z, said in the head only where it is not as sent. Archived is one entry at the foot of the list, ' +
      'opened here in place.',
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
      'answers there. The open thread says who answers in it, ' +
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
