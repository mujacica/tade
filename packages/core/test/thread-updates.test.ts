import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import {
  crashed,
  LIVE_STEPS_MOST,
  type LiveIn,
  liveOf,
  type ReactionFacts,
  reactionOf,
  THREAD_JOBS_KEPT,
  type ThreadJob,
  type ThreadLiveState,
} from '../src/thread-updates.ts'
import { countsUnread, type Thread, threadsFrom } from '../src/threads.ts'

// What a thread says about the work asked for in it: one live message per piece of work, a line of
// its own only for what matters, and one mark under the message that asked.

const T = 'topic:t1'
const TASK = 'tade/ci-cache'
const START = Date.parse('2027-01-01T09:00:00Z')

type Said = [type: string, detail?: Record<string, unknown>, task?: string | null, after?: number]

/** The thread of a question to `@orch` and what came after it, a minute apart unless said. */
function thread(...rest: Said[]): Thread {
  let at = START
  const events = (
    [
      [
        'thread_started',
        {
          thread: T,
          home: 'channel:general',
          title: 'CI',
          said: 'why is CI slow?',
          by: 'you',
          to: ['@tade'],
        },
      ],
      ...rest,
    ] as Said[]
  ).map(([type, detail = {}, task = null, after = 60_000], n) => {
    at += after
    return {
      seq: n + 1,
      ts: new Date(at).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: type === 'lane_closed' ? `${task}/agent` : null,
      run: null,
      detail,
    } as unknown as TadeEvent
  })
  const found = threadsFrom(events, {
    places: placesFrom(events),
    projects: ['tade'],
    schedules: [],
    waiting: [],
    now: at,
  }).byKey.get(T)
  if (!found) throw new Error('no thread')
  return found
}
const MADE: Said = [
  'conversation_attached',
  { integration: 'tade', thread: T, by: 'orchestrator' },
  TASK,
]
const STOP: Said[] = [
  ['run_exited', { stopped: true }, TASK],
  ['lane_closed', {}, TASK, 0],
]
const marks = (one: Thread) => one.lines.flatMap((line) => line.milestone ?? [])
const asked = (one: Thread) => {
  const line = one.lines.find((each) => each.says === 'why is CI slow?')
  if (!line) throw new Error('no question')
  return line
}

describe('the work made in a thread', () => {
  it('is kept with the message it was made for', () => {
    const one = thread(MADE)
    expect(one.jobs).toMatchObject([{ task: TASK, for: asked(one).seq, ended: null }])
  })

  it('is kept once, and only the newest of very many', () => {
    expect(thread(MADE, MADE).jobs).toHaveLength(1)
    const many = Array.from(
      { length: THREAD_JOBS_KEPT + 5 },
      (_, n): Said => [MADE[0], MADE[1], `tade/n-${n}`],
    )
    const { jobs } = thread(...many)
    expect(jobs).toHaveLength(THREAD_JOBS_KEPT)
    expect(jobs.at(-1)?.task).toBe(`tade/n-${THREAD_JOBS_KEPT + 4}`)
  })
})

describe('the milestones', () => {
  it('are a line each: a review opened with its address, and the finish', () => {
    const one = thread(
      MADE,
      ['review_opened', { url: 'https://forge.test/42', number: 42, title: 'Cache CI' }, TASK],
      ['task_done', {}, TASK],
    )
    expect(marks(one)).toEqual(['review', 'finished'])
    expect(one.lines.find((line) => line.milestone === 'review')).toMatchObject({
      says: 'opened #42: Cache CI',
      url: 'https://forge.test/42',
      task: TASK,
    })
  })

  it('give no address that is not a web one', () => {
    const one = thread(MADE, ['review_opened', { url: 'javascript:alert(1)', number: 1 }, TASK])
    expect(one.lines.at(-1)?.url).toBeUndefined()
  })

  it('say a red check once however often it is run, and once more when it passes', () => {
    const ran = (state: string): Said => ['check_ran', { check: 'types', by: TASK, state }, TASK]
    const one = thread(
      MADE,
      ran('passed'),
      ran('failed'),
      ran('failed'),
      ran('passed'),
      ran('passed'),
    )
    expect(marks(one)).toEqual(['checks-failed', 'checks-passed'])
  })

  it('say a stop once, and nothing for an agent closed after it finished', () => {
    expect(marks(thread(MADE, ...STOP))).toEqual(['stopped'])
    expect(marks(thread(MADE, ['task_done', {}, TASK], ...STOP))).toEqual(['finished'])
  })

  it('take back a stop its next run follows at once: an agent swapped, not stopped', () => {
    const one = thread(MADE, ...STOP, ['run_started', {}, TASK, 2_000])
    expect(marks(one)).toEqual([])
    expect(one.jobs[0]?.ended).toBeNull()
    expect(marks(thread(MADE, ...STOP, ['run_started', {}, TASK]))).toEqual(['stopped'])
  })

  it('say an agent that died, never one a closing window ended', () => {
    expect(marks(thread(MADE, ['run_exited', { code: 1 }, TASK]))).toEqual(['failed'])
    for (const code of [0, 129, 130, 143]) expect(crashed({ code })).toBe(false)
  })

  it('say nothing of the runs of work made elsewhere', () => {
    expect(marks(thread(['run_exited', { code: 1 }, TASK], ...STOP))).toEqual([])
  })

  it('make a thread unread only for a question, a finish or a failure', () => {
    const counts = (milestone: Parameters<typeof countsUnread>[0]['milestone']) =>
      countsUnread({ kind: 'notice', by: 'tade', ...(milestone ? { milestone } : {}) })
    expect((['asks', 'finished', 'failed'] as const).map(counts)).toEqual([true, true, true])
    expect((['review', 'checks-passed', 'checks-failed', 'stopped'] as const).map(counts)).toEqual([
      false,
      false,
      false,
      false,
    ])
    expect(countsUnread({ kind: 'notice', by: 'you', milestone: 'finished' })).toBe(false)
  })
})

describe('the live message', () => {
  const job: ThreadJob = { task: TASK, seq: 3, at: 0, for: 2, ended: null }
  const now: LiveIn = { called: 'working', doing: 'Editing ci.yml', worked: null }

  it('says what it does now, how long it has worked, and its steps', () => {
    const live = liveOf(job, {
      ...now,
      worked: { ms: 60_000, unknown: false, since: 5 },
      steps: [
        { text: 'Read', state: 'done' },
        { text: 'Cache', state: 'doing' },
      ],
    })
    expect(live).toMatchObject({
      is: 'working',
      says: 'Editing ci.yml',
      worked: { ms: 60_000, since: 5, atLeast: false },
      steps: { done: 1, of: 2 },
    })
  })

  it('says its state in words where nothing more is known, and no time of nought', () => {
    const live = liveOf(job, {
      ...now,
      doing: null,
      worked: { ms: 0, unknown: false, since: null },
    })
    expect(live).toMatchObject({ says: 'Working', worked: null, steps: null })
    expect(liveOf(job, { ...now, called: 'gone' }).says).toBe('Cannot tell')
  })

  it('says how it ended once its task is gone, and that it waits before it starts', () => {
    const ended = { ...job, ended: { how: 'done' as const, at: 9 } }
    expect(liveOf(ended, { ...now, called: 'gone' })).toMatchObject({ is: 'done', ended: 9 })
    expect(liveOf(job, { ...now, called: 'stopped', queued: true }).is).toBe('queued')
    const declined = { ...job, ended: { how: 'declined' as const, at: 9 } }
    expect(liveOf(declined, { ...now, called: 'parked' }).is).toBe('declined')
  })

  it('lists a dozen steps around the one it is on, and counts them all', () => {
    const steps = Array.from({ length: 40 }, (_, n) => ({
      text: `step ${n}`,
      state: n < 20 ? ('done' as const) : ('waiting' as const),
    }))
    const shown = liveOf(job, { ...now, steps }).steps
    expect(shown).toMatchObject({ done: 20, of: 40 })
    expect(shown?.list).toHaveLength(LIVE_STEPS_MOST)
    expect(shown?.list.map((one) => one.text)).toContain('step 20')
  })
})

describe('the mark under a message', () => {
  const facts = (is: ThreadLiveState, answering = false): ReactionFacts => ({
    liveOf: () => is,
    answering: () => answering,
  })
  const mark = (one: Thread, of: ReactionFacts) => reactionOf(one, asked(one), of)

  it('is seen, then working, then done as its question is answered', () => {
    const waits = thread()
    expect(mark(waits, facts('unknown'))).toBe('seen')
    expect(mark(waits, facts('unknown', true))).toBe('working')
    const answered = thread([
      'said_back',
      { thread: T, text: 'the cache', from: '@tade', answers: 1 },
    ])
    expect(mark(answered, facts('unknown'))).toBe('done')
  })

  it('is the work’s state where the message made work, and none once it is stopped', () => {
    const one = thread(MADE, ['said_back', { thread: T, text: 'on it', from: '@tade', answers: 1 }])
    expect(mark(one, facts('working'))).toBe('working')
    expect(mark(one, facts('needs-you'))).toBe('needs_you')
    expect(mark(one, facts('failed'))).toBe('failed')
    expect(mark(one, facts('declined'))).toBe('declined')
    expect(mark(one, facts('stopped'))).toBeNull()
  })

  it('is nothing under a note, or under anybody else’s words', () => {
    const one = thread()
    expect(reactionOf(one, { seq: 9, by: 'you' }, facts('working'))).toBeNull()
    expect(reactionOf(one, { ...asked(one), by: 'agent' }, facts('working'))).toBeNull()
  })
})
