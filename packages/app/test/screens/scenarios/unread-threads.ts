import type { TadeEvent } from '@tade/core'
import { CATCH_UP_SAYS } from '@tade/core/pure'
import { answered, caughtFrom } from '../../../src/catch-up.ts'
import type { ThreadsFacts } from '../../../src/frame.ts'
import type { AppState, ScheduleView } from '../../../src/model.ts'
import { frame, NOW, type Scenario } from './fixtures.ts'
import { AUTOMATIONS, inThreads, line, PROJECTS, threadsFacts } from './threads.ts'

// What is new across the channels (`unread-threads.ts`), at the two widths a terminal usually is:
// journal lines folded by core, as every Threads scenario is, each answer's words in the line.

const topic = (minute: number, key: string, home: string, said: string, by = 'you') =>
  line(minute, 'thread_started', null, { thread: key, home, title: said, said, by })
const reply = (minute: number, thread: string, text: string) =>
  line(minute, 'said_back', null, { thread, text, author: 'agent' })

/** A morning away: three followed threads with answers, an automation's run, and one read. */
export const UNREAD_LINES: TadeEvent[] = [
  line(1, 'place_made', null, { place: 'channel:releases', name: 'releases', by: 'you' }),
  topic(10, 'topic:a11y', 'channel:general', 'Why does the search index rebuild on every start?'),
  topic(12, 'topic:b22y', 'channel:releases', 'Can 0.9 go out today?'),
  topic(14, 'topic:c33y', 'channel:general', 'Which of our test files are slowest?'),
  line(15, 'thread_started', null, {
    thread: 'topic:d44y',
    home: 'channel:releases',
    title: 'Weekly release notes',
    said: 'Write this week’s release notes',
    by: 'schedule:release-notes',
  }),
  reply(20, 'topic:c33y', 'heart.test.ts, at 41 seconds.'),
  line(21, 'thread_seen', null, { thread: 'topic:c33y', by: 'you' }),
  reply(
    60,
    'topic:d44y',
    'Three features and nine fixes since Monday. The draft is ready to read.',
  ),
  reply(80, 'topic:b22y', 'Almost: the changelog is missing an entry for the new queue.'),
  reply(
    100,
    'topic:a11y',
    'Its version was written with the time it was built, so every start looked like a new one.',
  ),
  reply(104, 'topic:a11y', 'Fixed: the version is the schema’s now. A start takes 0.4 s, not 6 s.'),
]

const SCHEDULES: ScheduleView[] = AUTOMATIONS
const some = () => threadsFacts(UNREAD_LINES, PROJECTS, [])
/** The same once all of it was read. */
const none = () =>
  threadsFacts(
    [...UNREAD_LINES, line(118, 'threads_seen', null, { id: 'm1', line: 1e9, by: 'you' })],
    PROJECTS,
    [],
  )

const at = (threads: Partial<AppState['threads']>): AppState => ({
  ...inThreads('channel:general', null),
  threads: { place: 'channel:general', thread: null, ...threads },
})
const catching = (facts: ThreadsFacts) => {
  const begun = caughtFrom(facts)
  if (begun === null) throw new Error('nothing is new in the scenario')
  return begun
}

const STATES: { name: string; about: string; facts: () => ThreadsFacts; state: () => AppState }[] =
  [
    {
      name: 'a-channel-with-new-replies',
      about:
        'Threads above the channels with the number of followed threads that have something new, ' +
        'Catch up beside it, and N new on the replies line of each in the channel.',
      facts: some,
      state: () => at({}),
    },
    {
      name: 'the-unread-threads',
      about:
        'U: every channel’s threads in one list, unread first — the question, how many are new and ' +
        'when; under it the channel, who answered last and how that begins, and its automation.',
      facts: some,
      state: () => at({ all: { pick: 'topic:b22y', scroll: 0, follow: true } }),
    },
    {
      name: 'the-unread-threads-all-read',
      about: 'After R: nothing is new, what was marked is said, and Undo takes it back.',
      facts: none,
      state: () =>
        at({
          all: { pick: null, scroll: 0, marked: { id: 'm1', said: CATCH_UP_SAYS.all } },
        }),
    },
    {
      name: 'no-threads-to-list',
      about: 'The list before anything was started, written in or followed.',
      facts: () => threadsFacts([], PROJECTS, []),
      state: () => at({ all: { pick: null, scroll: 0 } }),
    },
    {
      name: 'a-thread-from-its-first-unread-line',
      about: 'A thread opened from the list: from its first unread line, with NEW over it.',
      facts: some,
      state: () =>
        at({
          thread: 'topic:a11y',
          since: NOW - 20 * 60_000,
          first: true,
          all: { pick: 'topic:a11y', scroll: 0, follow: true },
        }),
    },
    {
      name: 'catching-up',
      about: 'C: one thread’s card, with all that is new in it and its two answers.',
      facts: some,
      state: () => at({ all: { pick: null, scroll: 0, catching: catching(some()) } }),
    },
    {
      name: 'catching-up-the-next-card',
      about: 'After an answer: the next card, what the answer did, and Undo.',
      facts: some,
      state: () => {
        const facts = some()
        const next = answered(catching(facts), 'kept', facts.fold, CATCH_UP_SAYS.kept)
        return at({ all: { pick: null, scroll: 0, catching: next } })
      },
    },
    {
      name: 'caught-up',
      about: 'The end: how many threads were read and how many kept unread.',
      facts: some,
      state: () => {
        const facts = some()
        const begun = catching(facts)
        const done = begun.order.map((thread, i) => ({
          thread,
          from: 1,
          upTo: 2,
          at: i,
          answer: i === 1 ? ('kept' as const) : ('read' as const),
        }))
        return at({
          all: {
            pick: null,
            scroll: 0,
            catching: { order: begun.order, at: begun.order.length, card: null, done },
          },
        })
      },
    },
  ]

export const UNREAD_SCREENS: Scenario[] = STATES.flatMap((one) =>
  [80, 160].map((width) => ({
    name: `${one.name}-${width}`,
    about: `${one.about} ${width} columns.`,
    state: one.state(),
    frame: frame({
      width,
      height: 30,
      threads: one.facts(),
      waiting: [],
      schedules: SCHEDULES,
    }),
  })),
)
