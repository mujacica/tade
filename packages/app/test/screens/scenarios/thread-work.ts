import type { TadeEvent } from '@tade/core'
import { type LiveIn, type ReactionState, TADE } from '@tade/core/pure'
import type { ThreadJobShown, ThreadsFacts } from '../../../src/frame.ts'
import { livesOf, marksOf, reactionFactsOf } from '../../../src/wire/thread-updates.ts'
import { frame, NOW, type Scenario } from './fixtures.ts'
import { onThisMac } from './machines.ts'
import { THREAD_LINES, threadsFacts } from './threads.ts'

// One question and the work started from it, in every state they can be in: the channel's message,
// the thread, the live message, the marks and who is thinking. Folded from journal lines and read
// through the rules the window reads them with (`thread-updates.ts`), never built by hand.

const MINUTE = 60_000
const ASKED = 'topic:c1slow'
const TASK = 'tade/cache-ci'
const OTHER = 'tade/split-tests'

/** One moment of it: what the journal says after the question, and what the window knows now. */
export interface WorkState {
  name: string
  about: string
  after: readonly [type: string, detail: Record<string, unknown>, task?: string][]
  /** How the work's agent stands, where there is work. */
  live?: Partial<LiveIn> & { called: string }
  ahead?: number
  answering?: boolean
  doing?: string
  /** The orchestrator is on it in its main conversation, doing this. */
  main?: string
  /** Whom the question asks; the orchestrator unless said. */
  to?: readonly string[]
}

const made = (task = TASK): WorkState['after'][number] => [
  'conversation_attached',
  { integration: 'tade', thread: ASKED, by: 'orchestrator' },
  task,
]
const says = (text: string, from = TADE): WorkState['after'][number] => [
  'said_back',
  { text, thread: ASKED, from, ...(from === TADE ? {} : { author: 'agent' }) },
]
const ON_IT = says('The install takes six of its nine minutes. I started an agent on a cache.')
const worked = (ms: number, since: number | null = null) => ({ ms, unknown: false, since })
const REVIEW: WorkState['after'][number] = [
  'review_opened',
  { url: 'https://forge.test/tade/pull/42', number: 42, title: 'Cache the install' },
  TASK,
]

export const WORK_STATES: readonly WorkState[] = [
  {
    name: 'no-reply',
    about:
      'A note from before every message asked: nobody was, and the way to be the first to reply.',
    after: [],
    to: [],
  },
  { name: 'thinking', about: 'Asked, and being thought about.', after: [], answering: true },
  { name: 'ahead', about: 'Asked, behind two others.', after: [], ahead: 2 },
  {
    name: 'from-main',
    about: 'An old note the orchestrator is on now, in its main conversation.',
    after: [],
    to: [],
    main: 'Reading the checks',
  },
  {
    name: 'could-not-answer',
    about: 'Asked, and nobody could answer: why, and Try again.',
    after: [
      [
        'thread_trouble',
        {
          thread: ASKED,
          from: TADE,
          why: 'signed out',
          says: 'Tade could not answer: its account is signed out.',
          answers: 'asked',
        },
      ],
    ],
  },
  {
    name: 'answered',
    about: 'Answered: the question stands first, and the answer is a reply.',
    after: [says('The install takes six of its nine minutes.')],
  },
  {
    name: 'queued',
    about: 'Work made, waiting to start.',
    after: [ON_IT, made()],
    live: { called: 'stopped', queued: true },
  },
  {
    name: 'working',
    about: 'Work going on.',
    after: [ON_IT, made()],
    live: { called: 'working', doing: 'Editing ci.yml', worked: worked(4 * MINUTE, NOW - 72_000) },
  },
  {
    name: 'steps',
    about: 'Two pieces of work, one with steps of its own.',
    after: [ON_IT, made(), made(OTHER)],
    live: {
      called: 'working',
      doing: 'Running the tests',
      worked: worked(11 * MINUTE),
      steps: [
        { text: 'Read the workflow', state: 'done' },
        { text: 'Cache the install', state: 'doing' },
        { text: 'Measure three runs', state: 'waiting' },
      ],
    },
  },
  {
    name: 'needs-you',
    about: 'The work asks something.',
    after: [
      ON_IT,
      made(),
      ['question_asked', { id: 'qc1', question: 'Keep the cache for a week or a month?' }, TASK],
    ],
    live: { called: 'needs-you', worked: worked(6 * MINUTE) },
  },
  {
    name: 'idle',
    about: 'Between turns.',
    after: [ON_IT, made()],
    live: { called: 'idle', worked: worked(6 * MINUTE) },
  },
  {
    name: 'parked',
    about: 'Set aside.',
    after: [ON_IT, made()],
    live: { called: 'parked', worked: worked(6 * MINUTE) },
  },
  {
    name: 'finished',
    about: 'Finished: its review, its checks and its end are lines that stay.',
    after: [
      ON_IT,
      made(),
      REVIEW,
      ['ci_settled', { state: 'passed' }, TASK],
      ['task_done', { summary: 'CI takes three minutes now.' }, TASK],
      says('CI takes three minutes now, down from nine.'),
    ],
    live: { called: 'done', worked: worked(14 * MINUTE) },
  },
  {
    name: 'failed',
    about: 'Failed, with why.',
    after: [
      ON_IT,
      made(),
      ['ci_settled', { state: 'failed' }, TASK],
      ['failed', { reason: 'Its agent ended with an error.' }, TASK],
    ],
    live: { called: 'failed', worked: worked(9 * MINUTE) },
  },
  {
    name: 'stopped',
    about: 'Stopped by somebody: no mark is left on the question.',
    after: [ON_IT, made(), ['run_exited', { stopped: true }, TASK], ['lane_closed', {}, TASK]],
    live: { called: 'stopped', worked: worked(3 * MINUTE) },
  },
  {
    name: 'declined',
    about: 'Declined before it began.',
    after: [ON_IT, made(), ['proposal_decided', { decision: 'leave', because: 'Not now' }, TASK]],
    live: { called: 'parked' },
  },
  {
    name: 'unknown',
    about: 'Nothing here can tell.',
    after: [ON_IT, made()],
    live: { called: 'unknown' },
  },
]

/** The facts a window in one of those states draws from. */
export function workFacts(one: WorkState): ThreadsFacts {
  let seq = 9_000
  const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString()
  const line = (ago: number, type: string, detail: object, task: string | null = null) =>
    ({
      seq: ++seq,
      ts: at(ago),
      type,
      urgency: 'routine',
      task,
      lane: type === 'lane_closed' ? `${task}/agent` : null,
      run: null,
      detail,
    }) as unknown as TadeEvent
  const asked = line(20, 'thread_started', {
    thread: ASKED,
    home: 'channel:general',
    title: 'CI',
    said: 'Why is CI slow since Tuesday? Fix it if it is the install.',
    by: 'you',
    to: one.to ?? [TADE],
  })
  const lines = [
    asked,
    ...one.after.map(([type, detail, task], n) =>
      line(
        18 - n * 2,
        type,
        'answers' in detail ? { ...detail, answers: asked.seq } : detail,
        task ?? null,
      ),
    ),
  ]
  const facts = threadsFacts([...THREAD_LINES, ...lines], ['tade'], [])
  const thread = facts.fold.byKey.get(ASKED)
  if (thread === undefined) throw new Error('no thread')
  const liveIn = (task: string): LiveIn => ({
    doing: null,
    worked: null,
    ...(task === OTHER ? { called: 'stopped', queued: true } : (one.live ?? { called: 'unknown' })),
  })
  const jobs = new Map<string, ThreadJobShown>([
    [
      TASK,
      { title: 'Cache the install in CI', model: 'Opus 5.5', state: null, doing: null } as never,
    ],
  ])
  const marks: ReadonlyMap<number, ReactionState> = marksOf(
    facts.fold.threads,
    'channel:general',
    thread,
    reactionFactsOf(liveIn, () => one.answering === true),
  )
  return {
    ...facts,
    jobs,
    marks,
    live: livesOf(thread, liveIn),
    called: new Map([[TASK, (one.live?.called ?? 'unknown') as never]]),
    ...(one.live?.doing ? { doing: new Map([[TASK, one.live.doing]]) } : {}),
    ...(one.main ? { talks: new Map([[ASKED, { who: TADE, seq: null, doing: one.main }]]) } : {}),
    ...(one.ahead ? { ahead: new Map([[asked.seq, one.ahead]]) } : {}),
    thinking: true,
  }
}

/** The channel alone, or the thread: beside its channel where there is room for both. */
export const workScreen = (one: WorkState, width: number, thread: boolean): Scenario => ({
  name: `thread-work-${one.name}-${thread ? 'thread' : 'channel'}-${width}`,
  about: `${one.about} ${thread ? 'Its thread' : 'Its channel'}, ${width} columns.`,
  state: {
    ...onThisMac(),
    side: 'threads',
    threads: { place: 'channel:general', thread: thread ? ASKED : null },
  },
  frame: frame({ width, height: width > 80 ? 46 : 40, threads: workFacts(one), waiting: [] }),
})

/** The ones held to their golden: a question in every state it is in, work going and finished, at both widths. */
export const THREAD_WORK_SCREENS: Scenario[] = WORK_STATES.filter((one) =>
  [
    'no-reply',
    'thinking',
    'ahead',
    'from-main',
    'could-not-answer',
    'answered',
    'steps',
    'finished',
  ].includes(one.name),
).flatMap((one) =>
  [80, 160].flatMap((width) => [workScreen(one, width, false), workScreen(one, width, true)]),
)
