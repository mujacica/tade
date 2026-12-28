import {
  askAboutWatches,
  ONLY_TELLS,
  STARTS_AGENTS,
  type Step,
  WATCH_REACH,
  type WatchOffered,
  watchesToOffer,
  watchNamedBy,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { placesFrom } from '../src/places.ts'
import { Schedule, type ScheduleDoes } from '../src/schedule.ts'
import { routeMemory, threadOf, threadsFrom } from '../src/threads.ts'
import { waitingItems } from '../src/waiting.ts'
import {
  CAP_WINDOW_MS,
  CAPPED_KEY,
  capArrived,
  cappedLine,
  cappedSays,
  cappedWatches,
  capRoom,
  capThread,
  isCapped,
  PAUSED_BY_CAP,
  WATCH_CAP,
  watchCapOf,
} from '../src/watch-cap.ts'
import {
  describeLook,
  lookCount,
  quietLook,
  quietSaid,
  type Watched,
  type WatchLook,
} from '../src/watch-looks.ts'

// What the first minute offers, and what it says each one costs.
//
// The rule is pure, so it is tested as one: offers in, choices out. What is
// held here is not which watches exist — those change — but the two things
// that made it worth writing. A watch that starts agents is never ticked for
// somebody, however useful it is; and a watch that cannot look says what it
// needs rather than being offered as though it would work.

const watch = (over: Partial<WatchOffered> & Pick<WatchOffered, 'id'>): WatchOffered => ({
  title: 'A watch',
  means: 'looks for something',
  every: '1h',
  offers: 'agent',
  standing: false,
  problem: null,
  ...over,
})

describe('the watches the first minute offers', () => {
  it('ticks one that only tells you, and never one that starts agents', () => {
    const [tells, starts] = watchesToOffer([
      watch({ id: 'review.requested', title: 'Reviews asked of you', offers: 'ask' }),
      watch({ id: 'deps.vulnerabilities', title: 'Vulnerable dependencies' }),
    ])
    expect(tells).toMatchObject({ state: 'offered', ticked: true, costs: ONLY_TELLS })
    // Offered, and never pre-ticked: pressing enter without reading has to
    // mean being told something, never four agents in four lanes by morning.
    expect(starts).toMatchObject({ state: 'offered', ticked: false, costs: STARTS_AGENTS })
  })

  it('says what a watch needs rather than offering one that cannot look', () => {
    const [one] = watchesToOffer([
      watch({ id: 'sentry.new-errors', problem: 'Sentry needs an auth token' }),
    ])
    expect(one).toMatchObject({
      state: 'cannot',
      ticked: false,
      costs: 'Sentry needs an auth token',
    })
  })

  it('says a standing watch is on rather than asking about it', () => {
    // It turns itself on the moment a window opens, so a tick beside it would
    // be a control that changed nothing.
    const [one] = watchesToOffer([watch({ id: 'jev.review', standing: true, offers: 'ask' })])
    expect(one).toMatchObject({ state: 'on', ticked: false })
  })

  it('offers a standing watch whose extension cannot look, because nothing writes it', () => {
    const [one] = watchesToOffer([
      watch({ id: 'jev.review', standing: true, offers: 'ask', problem: 'Jev needs a key' }),
    ])
    expect(one).toMatchObject({ state: 'cannot', costs: 'Jev needs a key' })
  })

  it('leaves alone what is already being watched', () => {
    const [one] = watchesToOffer(
      [watch({ id: 'deps.vulnerabilities' })],
      (id) => id === 'deps.vulnerabilities',
    )
    expect(one?.state).toBe('on')
  })

  it('carries what it is for and how often it looks, which is what is drawn', () => {
    const [one] = watchesToOffer([
      watch({
        id: 'review.branch-checks',
        title: 'Failing CI',
        means: 'reads the commit',
        every: '10m',
      }),
    ])
    expect(one).toMatchObject({ title: 'Failing CI', means: 'reads the commit', every: '10m' })
  })
})

describe('whether the first minute asks about them at all', () => {
  const step = (id: string, done: boolean): Step =>
    ({ id, title: id, done, detail: '', required: false }) as Step

  it('asks where this run is deciding the extensions', () => {
    expect(askAboutWatches([step('model', true), step('extensions', false)])).toBe(true)
  })

  it('and never again once they have been decided', () => {
    // The whole of how it avoids being the step people learn to skip: a
    // question that comes back every time about something you said no to last
    // week is one people press through without reading.
    expect(askAboutWatches([step('model', false), step('extensions', true)])).toBe(false)
    expect(askAboutWatches([step('model', false)])).toBe(false)
    expect(askAboutWatches([])).toBe(false)
  })
})

describe('how far the orchestrator reaches into a watch', () => {
  it('is asked, and says why in words a person is given', () => {
    // Not `never`, where its extension sits: the extension is already on and
    // its code already loaded, so a watch widens nothing an agent may do.
    expect(WATCH_REACH.reach).toBe('asked')
    expect(WATCH_REACH.because.length).toBeGreaterThan(20)
  })

  it('takes the watch named, in either of the spellings people use', () => {
    const one = { id: 'sentry.new-errors', title: 'New Sentry errors' }
    expect(watchNamedBy(one, ['turn on the new errors watch'])).toBe('turn on the new errors watch')
    expect(watchNamedBy(one, ['watch sentry.new-errors please'])).toBeTruthy()
    expect(watchNamedBy(one, ['turn off new-errors'])).toBeTruthy()
  })

  it('does not take the extension’s own name for one of its watches', () => {
    // A section names everything under it: "the sentry watch" identifies none
    // of them where there are four, which is the same reason `wordsFor` drops
    // the first segment of a setting's path.
    const one = { id: 'sentry.new-errors', title: 'New Sentry errors' }
    expect(watchNamedBy(one, ['how is sentry doing'])).toBeNull()
    expect(watchNamedBy(one, ['turn the watches off'])).toBeNull()
  })
})

describe('a watch’s hourly cap', () => {
  // A watch's hourly cap (THREADS.md §8 row 2.2): 12 findings in a rolling hour
  // unless its schedule says, then paused — said in its thread and in the Inbox
  // as `held`, never as failed — until the person resumes it.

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

    it('pauses for what arrived in the hour, never for a backlog it already found', () => {
      const on = { paused: false }
      const look = (minutesAgo: number, fresh: number) => ({ ...at(minutesAgo), fresh })
      // 21 at once in one look is past a cap of 12.
      expect(capArrived([], 21, NOW, on)).toBe(21)
      // Looks that said nothing new, however much they took from the backlog, count nought.
      expect(capArrived([look(10, 0), look(40, 0)], 0, NOW, on)).toBe(0)
      // What arrived in the hour adds up; what arrived before it does not.
      expect(capArrived([look(10, 5), look(50, 6), look(70, 21)], 2, NOW, on)).toBe(13)
      // A resume starts the hour again.
      const resumed = { paused: false, turned: { by: 'you', at: iso(NOW - 20 * 60_000) } }
      expect(capArrived([look(10, 5), look(50, 6)], 2, NOW, resumed)).toBe(7)
    })

    it('says a pause as a pause: how many, and the most it starts in an hour', () => {
      expect(cappedSays('New errors', 12, 21)).toBe(
        'New errors is paused: 21 new at once, and the most it starts in an hour is 12. Nothing is lost: resume it and it carries on from where it stopped',
      )
      expect(cappedLine(12)).toBe(
        'paused: more than 12 new in an hour, and the most it starts in an hour is 12',
      )
      expect(cappedSays('New errors', 12)).not.toMatch(/fail|stuck/)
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
      expect(said?.[0]).toContain('resume it')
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

    it('has one held item for a watch paused past its cap, never a failed one, and none once resumed', () => {
      const capped = cappedWatches([kept(true, PAUSED_BY_CAP), { ...kept(true, 'you'), id: 'x' }])
      expect(capped).toEqual([
        { schedule: 'errors', name: 'New errors', project: 'tade', cap: 12, at: NOW - 60_000 },
      ])
      const items = waitingItems({ tasks: [], capped, now: NOW })
      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        key: `${CAPPED_KEY}errors`,
        kind: 'held',
        group: 'asks',
        owner: 'person',
        project: 'tade',
        task: null,
      })
      expect(items[0]?.says).toBe(
        'New errors is paused: more than 12 new in an hour, and the most it starts in an hour is 12',
      )
      expect(cappedWatches([kept(false, 'you')])).toEqual([])
    })
  })
})

// A look that says what the one before it said is counted, not written
// (`quietLook`): what it may skip, and that skipping never loses a look.

const quiet = (over: Partial<WatchLook> = {}): WatchLook => ({
  at: 0,
  found: 0,
  fresh: 0,
  left: 0,
  problem: null,
  trouble: null,
  until: null,
  said: null,
  ...over,
})
const lastLook = (last: WatchLook | undefined, since: string | null = 'c'): Watched => ({
  since,
  seen: new Set(),
  looks: last ? [last] : [],
  findings: [],
})
const emptyLook = { found: 0, fresh: [], left: 0, sinceSame: true } as const

describe('a look that says what the last one said', () => {
  it('skips a look that found nothing after a look that found nothing, cursor still', () => {
    expect(quietLook(emptyLook, lastLook(quiet()))).toBe(true)
    expect(
      quietLook({ ...emptyLook, sinceSame: undefined, since: 'c' } as never, lastLook(quiet())),
    ).toBe(true)
  })

  it('writes a look that is news about the watch', () => {
    // The first look, one after trouble, a machine, or a finding.
    expect(quietLook(emptyLook, lastLook(undefined))).toBe(false)
    expect(quietLook(emptyLook, lastLook(quiet({ problem: 'down' })))).toBe(false)
    expect(quietLook(emptyLook, lastLook(quiet({ on: 'ipax' })))).toBe(false)
    expect(quietLook(emptyLook, lastLook(quiet({ found: 2 })))).toBe(false)
    // One that found something, read a delivery, moved its cursor or said otherwise.
    expect(quietLook({ ...emptyLook, found: 1 }, lastLook(quiet()))).toBe(false)
    expect(quietLook({ ...emptyLook, read: ['slack:1'] }, lastLook(quiet()))).toBe(false)
    expect(quietLook({ found: 0, fresh: [], left: 0, since: 'd' }, lastLook(quiet()))).toBe(false)
    expect(quietLook({ ...emptyLook, said: 'nothing pushed yet' }, lastLook(quiet()))).toBe(false)
    expect(quietLook(emptyLook, lastLook(quiet({ said: 'nothing pushed yet' })))).toBe(false)
  })

  it('counts looks by what each stands for, never the lines', () => {
    expect(lookCount([quiet({ times: 5 }), quiet(), quiet({ times: 0 })])).toBe(7)
    expect(describeLook(quiet({ times: 4 }))).toBe('found nothing (4 looks)')
    expect(quietSaid(undefined)).toEqual({})
    expect(quietSaid({ n: 2, at: 0 })).toEqual({ quiet: 2, quietTo: '1970-01-01T00:00:00.000Z' })
  })
})
