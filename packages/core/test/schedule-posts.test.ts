import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { Schedule, SchedulePosts } from '../src/schedule.ts'
import {
  automationsIn,
  findingLanding,
  routeMemory,
  runLanding,
  runThread,
  type ScheduleHome,
  threadOf,
} from '../src/threads.ts'

// A schedule's `posts` (THREADS.md §3.7, §8 row 2.1): where each run and each
// finding lands, worked out once by the runner and written on the line — then
// read back by `threadOf` from the line alone, so a schedule changed later never
// moves a run that already ran. Omitted is where they always landed.

const DUE = Date.parse('2026-12-25T16:00:00.000Z')
const base: ScheduleHome = { id: 'notes', project: 'tade', name: 'Release notes', does: 'ask' }
const posting = (posts: ScheduleHome['posts']): ScheduleHome => ({ ...base, posts })

let seq = 0
const line = (type: string, detail: Record<string, unknown>, task: string | null = null) =>
  ({
    seq: ++seq,
    ts: new Date(DUE).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('SchedulePosts', () => {
  it('takes a section or a channel, and new or a thread key', () => {
    for (const posts of [
      { place: 'project:tade' },
      { place: 'channel:releases', thread: 'new' },
      { thread: 'topic:k7f2' },
      { thread: 'task:tade/fix-login' },
      {},
    ])
      expect(SchedulePosts.safeParse(posts).success, JSON.stringify(posts)).toBe(true)
    for (const posts of [
      { place: '#releases' },
      { place: 'channel:Releases' },
      { thread: 'later' },
      { thread: 'nope:x' },
      { place: 'project:tade', extra: 1 },
    ])
      expect(SchedulePosts.safeParse(posts).success, JSON.stringify(posts)).toBe(false)
  })

  it('is optional on a schedule, and a schedule without it parses as before', () => {
    const plain = {
      id: 'x',
      name: 'x',
      project: 'tade',
      when: { every: '1h' },
      does: { kind: 'ask', prompt: 'hi' },
      created: '2026-12-01T00:00:00.000Z',
    }
    expect(Schedule.parse(plain)).not.toHaveProperty('posts')
    expect(Schedule.parse({ ...plain, posts: { thread: 'new' } }).posts).toEqual({ thread: 'new' })
  })
})

describe('runLanding', () => {
  it('says nothing for a schedule that says nothing, or an empty posts', () => {
    expect(runLanding(base, DUE)).toBeNull()
    expect(runLanding(posting({}), DUE)).toBeNull()
  })

  it('gives each run a thread of its own with thread: new, homed in the place', () => {
    expect(runThread('notes', DUE)).toBe('run:notes:2026-12-25T16:00:00Z')
    expect(runLanding(posting({ place: 'channel:releases', thread: 'new' }), DUE)).toEqual({
      thread: 'run:notes:2026-12-25T16:00:00Z',
      home: 'channel:releases',
    })
    // No place: its project's section.
    expect(runLanding(posting({ thread: 'new' }), DUE)?.home).toBe('project:tade')
    // Two runs, two threads.
    expect(runLanding(posting({ thread: 'new' }), DUE + 60_000)?.thread).not.toBe(
      runLanding(posting({ thread: 'new' }), DUE)?.thread,
    )
  })

  it('posts into the thread it names every run', () => {
    expect(runLanding(posting({ thread: 'topic:r060' }), DUE)?.thread).toBe('topic:r060')
    expect(runLanding(posting({ thread: 'topic:r060' }), DUE + 1)?.thread).toBe('topic:r060')
  })

  it('lands in a channel’s one thread for the schedule given only a place, a section being #general now', () => {
    expect(runLanding(posting({ place: 'project:vrolta' }), DUE)).toEqual({
      thread: 'run:notes',
      home: 'channel:general',
    })
    expect(runLanding(posting({ place: 'channel:releases' }), DUE)).toEqual({
      thread: 'run:notes',
      home: 'channel:releases',
    })
  })
})

describe('findingLanding', () => {
  it('keeps a finding its own thread, homed where the schedule says', () => {
    expect(findingLanding(base, 'APP-1')).toBeNull()
    expect(findingLanding(posting({ place: 'channel:incidents' }), 'APP-1')).toEqual({
      thread: 'finding:notes:APP-1',
      home: 'channel:incidents',
    })
    // A finding is already a thread of its own: new asks nothing more of it.
    expect(findingLanding(posting({ thread: 'new' }), 'APP-1')?.thread).toBe('finding:notes:APP-1')
  })

  it('tells it into the thread the schedule names: "tell me here"', () => {
    expect(findingLanding(posting({ thread: 'task:tade/fix' }), 'pr-9')).toEqual({
      thread: 'task:tade/fix',
      home: 'project:tade',
    })
  })
})

describe('threadOf reads where a run landed off its line', () => {
  const route = (events: TadeEvent[], schedules: ScheduleHome[]) => {
    const places = placesFrom(events)
    const memory = routeMemory(places)
    const map = new Map(schedules.map((one) => [one.id, one]))
    return events.map((event) => threadOf(event, places, memory, map))
  }

  it('homes a run thread in the place its line names, titled for its schedule and day', () => {
    const fired = line('schedule_fired', {
      schedule: 'notes',
      ran: true,
      due: new Date(DUE).toISOString(),
      thread: 'run:notes:2026-12-25T16:00:00Z',
      home: 'channel:releases',
    })
    expect(route([fired], [base])[0]).toEqual({
      thread: 'run:notes:2026-12-25T16:00:00Z',
      home: 'channel:releases',
      project: 'tade',
      title: 'Release notes · 2026-12-25',
    })
  })

  it('keeps a run where its line put it, though its schedule now posts elsewhere', () => {
    const fired = line('schedule_fired', {
      schedule: 'notes',
      ran: true,
      thread: 'run:notes',
      home: 'channel:releases',
    })
    const moved = posting({ place: 'channel:other' })
    expect(route([fired], [moved])[0]?.home).toBe('channel:releases')
  })

  it('files the work a run made in its thread, though never in a default thread', () => {
    const intoRun = line(
      'schedule_fired',
      { schedule: 'notes', ran: true, thread: 'run:notes', home: 'channel:releases' },
      'tade/notes-1225',
    )
    const intoGeneral = line(
      'schedule_fired',
      { schedule: 'notes', ran: true, thread: 'general:tade', home: 'project:tade' },
      'tade/notes-1226',
    )
    const later = line('task_done', { summary: 'written' }, 'tade/notes-1225')
    const elsewhere = line('task_done', { summary: 'written' }, 'tade/notes-1226')
    const routed = route([intoRun, intoGeneral, later, elsewhere], [base])
    expect(routed.map((one) => one?.thread)).toEqual([
      'run:notes',
      'general:tade',
      'run:notes',
      'task:tade/notes-1226',
    ])
  })

  it('makes no thread of a run that says nowhere it posts: a project has no default thread', () => {
    const ask = line('schedule_fired', { schedule: 'notes', ran: true })
    const look = line('schedule_fired', { schedule: 'sentry', ran: true })
    const watch: ScheduleHome = { id: 'sentry', project: 'tade', does: 'watch' }
    expect(route([ask, look], [base, watch]).map((one) => one?.thread ?? null)).toEqual([
      null,
      null,
    ])
  })

  it('homes a finding where its line says, and leaves a thread it was told into its own name', () => {
    const own = line('watch_found', {
      schedule: 'sentry',
      key: 'APP-1',
      title: 'TypeError',
      thread: 'finding:sentry:APP-1',
      home: 'channel:incidents',
    })
    const told = line('watch_found', {
      schedule: 'sentry',
      key: 'pr-9',
      title: 'checks failed',
      thread: 'topic:r060',
      home: 'project:tade',
    })
    const watch: ScheduleHome = { id: 'sentry', project: 'tade', does: 'watch' }
    const [a, b] = route([own, told], [watch])
    expect(a).toMatchObject({ home: 'channel:incidents', title: 'TypeError' })
    expect(b?.thread).toBe('topic:r060')
    expect(b).not.toHaveProperty('title')
  })
})

describe('automationsIn', () => {
  const all: ScheduleHome[] = [
    { id: 'digest', project: 'vrolta' },
    { id: 'notes', project: 'tade', posts: { place: 'channel:releases', thread: 'new' } },
    { id: 'pr', project: 'tade', posts: { thread: 'task:tade/fix' } },
    { id: 'into-vrolta', project: 'tade', posts: { place: 'project:vrolta' } },
    { id: 'channel-own', project: 'tade', posts: { place: 'channel:ops' } },
  ]
  const ids = (where: string) => automationsIn(where, all).map((one) => one.id)

  it('reads a section from before channels as #general, listing what lands there', () => {
    expect(ids('project:vrolta')).toEqual(['into-vrolta'])
    expect(ids('channel:general')).toEqual(['into-vrolta'])
  })

  it('lists a channel’s those whose posts.place it is', () => {
    expect(ids('channel:releases')).toEqual(['notes'])
    expect(ids('channel:nothing')).toEqual([])
  })

  it('lists a thread’s those posting into it, and the one a run or finding thread came from', () => {
    expect(ids('task:tade/fix')).toEqual(['pr'])
    expect(ids('run:notes:2026-12-25T16:00:00Z')).toEqual(['notes'])
    expect(ids('finding:digest:x')).toEqual(['digest'])
    expect(ids('general:vrolta')).toEqual([])
    expect(ids('run:into-vrolta')).toEqual(['into-vrolta'])
    expect(ids('run:channel-own')).toEqual(['channel-own'])
    expect(ids('not a key')).toEqual([])
  })
})
