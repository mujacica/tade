import { placesFrom, type TadeEvent, threadsFrom } from '@tade/core'
import { describe, expect, it, vi } from 'vitest'
import {
  answeringNow,
  type LiveSources,
  liveInOf,
  liveInsOf,
  livesOf,
  marksOf,
  reactionFactsOf,
} from '../../src/wire/thread-updates.ts'

// What a window says of the work made in a thread: out of memory alone, in the words of the rules,
// and in shapes the protocol takes.

const T0 = Date.parse('2027-01-01T09:00:00Z')
const TASK = 'tade/ci'
const line = (seq: number, type: string, detail: object, task: string | null = null) =>
  ({
    seq,
    ts: new Date(T0 + seq * 1000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  }) as unknown as TadeEvent
const EVENTS = [
  line(1, 'thread_started', {
    thread: 'topic:a',
    home: 'channel:general',
    title: 'CI',
    said: 'why is CI slow?',
    by: 'you',
    to: ['@tade'],
  }),
  line(2, 'conversation_attached', { integration: 'tade', thread: 'topic:a', answers: 1 }, TASK),
]

const sources = (over: Partial<LiveSources> = {}): LiveSources => ({
  client: {
    lanes: () => [{ id: `${TASK}/agent`, alive: true }] as never,
    turnOf: () => 'running',
    workers: {
      doingByTask: () => [
        { task: TASK, did: [{ at: 5, tool: 'Edit', about: 'ci.yml', ok: null }], ends: [] },
      ],
    },
  },
  tasks: [{ task: TASK, state: 'working' }],
  queued: [],
  worked: new Map([[TASK, { ms: 60_000, unknown: false, since: T0 }]]),
  ...over,
})

describe('the work made in a thread, as the window knows it', () => {
  it('is worked out of memory: how it stands, what it does, how long', () => {
    expect(liveInOf(sources(), TASK)).toMatchObject({
      called: 'working',
      queued: false,
      doing: expect.stringContaining('ci.yml'),
      worked: { ms: 60_000, since: T0 },
    })
    const waits = sources({ queued: [{ task: TASK }], worked: null })
    expect(liveInOf(waits, TASK)).toMatchObject({ queued: true, worked: null })
  })

  it('says how far what an agent left running is, where it does nothing itself', () => {
    const idle = { ...sources().client, turnOf: () => 'idle', workers: undefined } as never
    const left = (task: string) => (task === TASK ? 'Rendering: Drawing the film, 40%' : null)
    expect(liveInOf(sources({ client: idle, left }), TASK)?.doing).toBe(
      'Rendering: Drawing the film, 40%',
    )
    expect(liveInOf(sources({ client: idle }), TASK)?.doing).toBeNull()
  })

  it('tells an orchestrator at its turn from one on something before it', () => {
    const at = vi.fn(() => false)
    expect(answeringNow({ to: '@tade', seq: 7 }, at, () => 'working')).toBe(false)
    expect(at).toHaveBeenCalledWith('@tade', 7)
    expect(answeringNow({ to: TASK, seq: 7 }, at, () => 'working')).toBe(true)
  })
})

describe('the work of thousands of threads', () => {
  // All in one channel and each with work: a page is read again every second or so.
  const manyOf = (count: number) =>
    Array.from({ length: count }, (_, n) => {
      const at = n * 2
      return EVENTS.map((one, i) => ({
        ...one,
        seq: at + i + 1,
        task: one.task && `tade/t${n}`,
        detail: { ...one.detail, thread: `topic:n${n}`, ...(i === 1 ? { answers: at + 1 } : {}) },
      }))
    }).flat() as TadeEvent[]

  /** One look at that many threads, and how often anything it was handed was read. */
  const lookAt = (count: number) => {
    let reads = 0
    const counted = <T extends object>(one: T): T =>
      new Proxy(one, {
        get: (of, key) => {
          reads++
          return Reflect.get(of, key)
        },
      })
    const many = manyOf(count)
    const threads = threadsFrom(many, {
      places: placesFrom(many),
      now: T0 + 60_000,
    }).threads.map(counted)
    const names = threads.map((_, n) => `tade/t${n}`)
    const lanes = names.map((task) => counted({ id: `${task}/agent`, alive: true }))
    const calls = names.map((task) => counted({ task, did: [], ends: [] }))
    const from = sources({
      client: {
        lanes: () => lanes as never,
        turnOf: () => 'running',
        workers: { doingByTask: () => calls },
      },
      tasks: names.map((task) => counted({ task, state: 'working' as const })),
    })
    reads = 0
    const looked = vi.fn(liveInsOf(from))
    const marks = marksOf(
      threads,
      'channel:general',
      threads[0],
      reactionFactsOf(looked, () => false),
    )
    return { reads, threads, from, looked, marks }
  }

  it('is looked at once each, and only the open thread’s is a message', () => {
    const { threads, from, looked, marks } = lookAt(5_000)
    expect(marks.size).toBe(5_000)
    expect(looked).toHaveBeenCalledTimes(5_000)
    expect(looked('tade/t9')).toEqual(liveInOf(from, 'tade/t9'))
    expect(livesOf(threads[0] as never, looked).size).toBe(1)
  })

  it('grows with the threads, never with their square', () => {
    // Counted, not timed: a busy machine reads no more. Eight times the threads is some eight times
    // the reads; one look through every lane for each thread would be sixty-four.
    const few = lookAt(500).reads
    expect(few).toBeGreaterThan(500)
    expect(lookAt(4_000).reads / few).toBeLessThan(16)
  })
})
