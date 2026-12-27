import type { TadeEvent } from '@tade/core'
import { placesFrom, ThreadFolder, threadArea, type Waiting, waitingThreads } from '@tade/core/pure'
import type { Frame, ThreadsFacts } from '../../../src/frame.ts'
import type { AppState } from '../../../src/model.ts'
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
const wide = (over: Partial<Frame> = {}): Frame => frame({ width: 160, height: 34, ...over })
const facts = () => threadsFacts(THREAD_LINES, PROJECTS, INBOX)
const inThreads = (place: string | null, thread: string | null): AppState => ({
  ...onThisMac(),
  side: 'threads',
  threads: { place, thread },
})

export const THREAD_SCREENS: Scenario[] = [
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
    name: 'the-inbox-linking-to-threads',
    about:
      'The Inbox with each row saying where its card is in the threads — its home, and the ' +
      'channels it is linked into — and Open in thread on the card.',
    state: { ...onThisMac(), side: 'decisions', decision: 'asked:q1' },
    frame: wide({ threads: facts(), waiting: INBOX }),
  },
]
