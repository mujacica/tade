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

  it('tells an orchestrator at its turn from one on something before it', () => {
    const at = vi.fn(() => false)
    expect(answeringNow({ to: '@tade', seq: 7 }, at, () => 'working')).toBe(false)
    expect(at).toHaveBeenCalledWith('@tade', 7)
    expect(answeringNow({ to: TASK, seq: 7 }, at, () => 'working')).toBe(true)
  })
})

describe('the work of thousands of threads', () => {
  // Every one of 5,000 in one channel and each with work: a page is read again every second or so.
  const many = Array.from({ length: 5_000 }, (_, n) => {
    const at = n * 2
    return EVENTS.map((one, i) => ({
      ...one,
      seq: at + i + 1,
      task: one.task && `tade/t${n}`,
      detail: { ...one.detail, thread: `topic:n${n}`, ...(i === 1 ? { answers: at + 1 } : {}) },
    }))
  }).flat() as TadeEvent[]

  it('is looked at once each, in a few milliseconds, and only the open thread’s is a message', () => {
    const places = placesFrom(many)
    const { threads } = threadsFrom(many, { places, now: T0 + 60_000 })
    const names = threads.map((_, n) => `tade/t${n}`)
    const lanes = names.map((task) => ({ id: `${task}/agent`, alive: true }))
    const calls = names.map((task) => ({ task, did: [], ends: [] }))
    const from = sources({
      client: {
        lanes: () => lanes as never,
        turnOf: () => 'running',
        workers: { doingByTask: () => calls },
      },
      tasks: names.map((task) => ({ task, state: 'working' as const })),
    })
    const began = performance.now()
    const looked = vi.fn(liveInsOf(from))
    const facts = reactionFactsOf(looked, () => false)
    const marks = marksOf(threads, 'channel:general', threads[0], facts)
    const took = performance.now() - began
    expect(marks.size).toBe(5_000)
    expect(looked).toHaveBeenCalledTimes(5_000)
    expect(looked('tade/t9')).toEqual(liveInOf(from, 'tade/t9'))
    // Some 20 ms; looking through every lane for each took seconds.
    expect(took).toBeLessThan(400)
    expect(livesOf(threads[0] as never, looked).size).toBe(1)
  })
})
