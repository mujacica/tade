import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { Schedule, type ScheduleDoes } from '../src/schedule.ts'
import { routeMemory, threadOf, threadsFrom } from '../src/threads.ts'
import { waitingItems } from '../src/waiting.ts'
import {
  CAP_WINDOW_MS,
  CAPPED_KEY,
  cappedSays,
  cappedWatches,
  capRoom,
  capThread,
  isCapped,
  PAUSED_BY_CAP,
  WATCH_CAP,
  watchCapOf,
} from '../src/watch-cap.ts'

// A watch's hourly cap (THREADS.md §8 row 2.2): 12 findings in a rolling hour
// unless its schedule says, then paused — said in its thread and in the Inbox
// as `stuck` — until the person resumes it.

const NOW = Date.parse('2026-12-27T20:00:00.000Z')
const watch: ScheduleDoes = {
  kind: 'watch',
  watch: 'sentry.new-errors',
  input: {},
  found: 'agent',
  most: 2,
}
const at = (minutesAgo: number) => ({ at: NOW - minutesAgo * 60_000 })
const iso = (ms: number) => new Date(ms).toISOString()

describe('the hourly cap', () => {
  it('is 12 unless the schedule says, and a schedule without it parses as before', () => {
    expect(WATCH_CAP).toBe(12)
    expect(watchCapOf(watch)).toBe(12)
    expect(watchCapOf({ ...watch, cap: 3 })).toBe(3)
    const plain = Schedule.parse({
      id: 'w',
      name: 'w',
      project: 'tade',
      when: { every: '10m' },
      does: { kind: 'watch', watch: 'sentry.new-errors' },
      by: 'you',
      created: iso(NOW),
    })
    expect(plain.does.kind === 'watch' && plain.does.cap).toBeUndefined()
    expect(Schedule.safeParse({ ...plain, does: { ...plain.does, cap: 0 } }).success).toBe(false)
  })

  it('counts only the last hour, and never below nought', () => {
    const on = { paused: false }
    expect(capRoom([], 12, NOW, on)).toBe(12)
    expect(capRoom([at(5), at(30), at(59)], 12, NOW, on)).toBe(9)
    // An hour ago and more is out of the window.
    expect(capRoom([at(60), at(61), at(120)], 12, NOW, on)).toBe(12)
    expect(
      capRoom(
        Array.from({ length: 20 }, (_, n) => at(n)),
        12,
        NOW,
        on,
      ),
    ).toBe(0)
    expect(CAP_WINDOW_MS).toBe(3_600_000)
  })

  it('starts a fresh hour from the person resuming it', () => {
    const findings = Array.from({ length: 12 }, (_, n) => at(10 + n))
    const resumed = { paused: false, turned: { by: 'you', at: iso(NOW - 5 * 60_000) } }
    expect(capRoom(findings, 12, NOW, resumed)).toBe(12)
    // A pause written later is not a resume: the hour stands.
    const paused = { paused: true, turned: { by: PAUSED_BY_CAP, at: iso(NOW - 5 * 60_000) } }
    expect(capRoom(findings, 12, NOW, paused)).toBe(0)
  })

  it('is capped only while paused by its cap, not by anybody else', () => {
    expect(isCapped({ paused: true, turned: { by: PAUSED_BY_CAP, at: iso(NOW) } })).toBe(true)
    expect(isCapped({ paused: true, turned: { by: 'you', at: iso(NOW) } })).toBe(false)
    expect(isCapped({ paused: false, turned: { by: PAUSED_BY_CAP, at: iso(NOW) } })).toBe(false)
    expect(isCapped({ paused: false })).toBe(false)
  })
})

describe('where a pause is said', () => {
  const base = { id: 'errors', project: 'tade' }

  it('in its project’s default thread, where it says nothing about posting', () => {
    expect(capThread(base)).toEqual({ thread: 'general:tade', home: 'project:tade' })
  })

  it('in the thread it posts every run into, or its place’s default thread', () => {
    expect(capThread({ ...base, posts: { thread: 'topic:k7f2' } }).thread).toBe('topic:k7f2')
    expect(capThread({ ...base, posts: { place: 'channel:alerts' } })).toEqual({
      thread: 'run:errors',
      home: 'channel:alerts',
    })
    // A thread of its own each run: a pause is no run's.
    expect(capThread({ ...base, posts: { place: 'channel:alerts', thread: 'new' } })).toEqual({
      thread: 'run:errors',
      home: 'channel:alerts',
    })
    expect(capThread({ ...base, posts: { thread: 'new' } }).thread).toBe('general:tade')
  })

  it('lands the pause line there, in words, and no other schedule change anywhere', () => {
    const places = placesFrom([])
    const line = (detail: Record<string, unknown>, seq: number): TadeEvent => ({
      seq,
      ts: iso(NOW),
      type: 'schedule_changed',
      urgency: 'notable',
      task: null,
      lane: null,
      run: null,
      detail,
    })
    const paused = line(
      {
        schedule: 'errors',
        change: 'pause',
        by: PAUSED_BY_CAP,
        ...capThread({ ...base, posts: { place: 'channel:alerts' } }),
        says: cappedSays('New errors', 12),
      },
      1,
    )
    const renamed = line({ schedule: 'errors', change: 'rename', by: 'you', name: 'x' }, 2)
    const memory = routeMemory(places)
    expect(threadOf(paused, places, memory)).toMatchObject({
      thread: 'run:errors',
      home: 'channel:alerts',
    })
    expect(threadOf(renamed, places, memory)).toBeNull()
    const fold = threadsFrom([paused, renamed], { places, projects: ['tade'], now: NOW })
    const said = fold.byKey.get('run:errors')?.lines.map((one) => one.says)
    expect(said).toEqual([cappedSays('New errors', 12)])
    expect(said?.[0]).toContain('paused until you resume it')
  })
})

describe('the Inbox', () => {
  const kept = (paused: boolean, by: string) => ({
    id: 'errors',
    name: 'New errors',
    project: 'tade',
    does: watch,
    paused,
    turned: { by, at: iso(NOW - 60_000) },
  })

  it('has one stuck item for a watch paused past its cap, and none once resumed', () => {
    const capped = cappedWatches([kept(true, PAUSED_BY_CAP), { ...kept(true, 'you'), id: 'x' }])
    expect(capped).toEqual([
      { schedule: 'errors', name: 'New errors', project: 'tade', cap: 12, at: NOW - 60_000 },
    ])
    const items = waitingItems({ tasks: [], capped, now: NOW })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      key: `${CAPPED_KEY}errors`,
      kind: 'stuck',
      group: 'stuck',
      owner: 'person',
      project: 'tade',
      task: null,
    })
    expect(items[0]?.says).toContain('more than 12 things in an hour')
    expect(cappedWatches([kept(false, 'you')])).toEqual([])
  })
})
