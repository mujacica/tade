import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  defaultsMoved,
  describeWhen,
  dueNow,
  localZone,
  momentOf,
  nothingStarted,
  nothingToWatch,
  ON_TIME_MS,
  runsOf,
  scheduleEnded,
  standingId,
  standingSchedules,
  type WatchOffered,
  type When,
  wallClock,
  whenProblem,
} from '../src/schedule.ts'
import {
  Cursors,
  describeLook,
  newFindings,
  saysSince,
  sinceSaid,
  type WatchLook,
  watchedFrom,
} from '../src/watch-looks.ts'

const at = (iso: string) => Date.parse(iso)
const iso = (moments: number[]) => moments.map((moment) => new Date(moment).toISOString())
const FAR = at('2030-01-01T00:00:00Z')

describe('when a schedule runs', () => {
  it('runs every so often, the first time one interval after it was made', () => {
    const made = at('2026-09-15T12:00:00Z')
    expect(iso(runsOf({ every: '2h' }, made, made - 1, FAR, 3))).toEqual([
      '2026-09-15T14:00:00.000Z',
      '2026-09-15T16:00:00.000Z',
      '2026-09-15T18:00:00.000Z',
    ])
    // Asked later, it counts on from where it was made, not from when it was asked.
    expect(iso(runsOf({ every: '90m' }, made, at('2026-09-15T15:10:00Z'), FAR, 1))).toEqual([
      '2026-09-15T16:30:00.000Z',
    ])
  })

  it('runs at times of day, on the days it says, in its own time zone', () => {
    const made = at('2026-09-14T10:00:00Z') // a Monday
    const daily: When = { every: 'day', times: ['09:00', '13:00', '17:00'], tz: 'UTC' }
    expect(iso(runsOf(daily, made, made, FAR, 4))).toEqual([
      '2026-09-14T13:00:00.000Z',
      '2026-09-14T17:00:00.000Z',
      '2026-09-15T09:00:00.000Z',
      '2026-09-15T13:00:00.000Z',
    ])
    const weekly: When = {
      every: 'week',
      on: ['mon', 'thu'],
      times: ['09:00'],
      tz: 'Europe/Sarajevo',
    }
    // Nine in the morning in Sarajevo is seven in UTC in summer.
    expect(iso(runsOf(weekly, made, made, FAR, 3))).toEqual([
      '2026-09-17T07:00:00.000Z',
      '2026-09-21T07:00:00.000Z',
      '2026-09-24T07:00:00.000Z',
    ])
    const weekdays: When = { every: 'weekday', times: ['08:30'], tz: 'UTC' }
    expect(
      iso(runsOf(weekdays, at('2026-09-18T12:00:00Z'), at('2026-09-18T12:00:00Z'), FAR, 2)),
    ).toEqual(['2026-09-21T08:30:00.000Z', '2026-09-22T08:30:00.000Z'])
    const monthly: When = { every: 'month', on: [1, 15], times: ['08:00'], tz: 'UTC' }
    expect(iso(runsOf(monthly, made, made, FAR, 3))).toEqual([
      '2026-09-15T08:00:00.000Z',
      '2026-10-01T08:00:00.000Z',
      '2026-10-15T08:00:00.000Z',
    ])
  })

  it('keeps nine o’clock at nine o’clock across a change of the clocks', () => {
    const made = at('2026-10-23T12:00:00Z')
    const daily: When = { every: 'day', times: ['09:00'], tz: 'Europe/Sarajevo' }
    // Summer time ends on the 25th: the same nine o'clock is an hour later in UTC.
    expect(iso(runsOf(daily, made, made, FAR, 3))).toEqual([
      '2026-10-24T07:00:00.000Z',
      '2026-10-25T08:00:00.000Z',
      '2026-10-26T08:00:00.000Z',
    ])
    expect(
      wallClock(momentOf('Europe/Sarajevo', 2026, 10, 25, 9, 0), 'Europe/Sarajevo'),
    ).toMatchObject({
      hour: 9,
      minute: 0,
    })
  })

  it('runs by cron, with cron’s own rule for days', () => {
    const made = at('2026-09-14T00:00:00Z')
    // Weekdays at nine.
    expect(
      iso(runsOf({ cron: '0 9 * * 1-5', tz: 'UTC' }, made, at('2026-09-18T10:00:00Z'), FAR, 2)),
    ).toEqual(['2026-09-21T09:00:00.000Z', '2026-09-22T09:00:00.000Z'])
    // Every fifteen minutes in one hour.
    expect(iso(runsOf({ cron: '*/15 14 * * *', tz: 'UTC' }, made, made, FAR, 5))).toEqual([
      '2026-09-14T14:00:00.000Z',
      '2026-09-14T14:15:00.000Z',
      '2026-09-14T14:30:00.000Z',
      '2026-09-14T14:45:00.000Z',
      '2026-09-15T14:00:00.000Z',
    ])
  })

  it('runs once at a moment, and stops after a count or an end', () => {
    const made = at('2026-09-15T12:00:00Z')
    expect(iso(runsOf({ at: '2026-09-15T18:00:00Z' }, made, made, FAR, 5))).toEqual([
      '2026-09-15T18:00:00.000Z',
    ])
    expect(
      runsOf({ every: '1h', until: '2026-09-15T14:30:00Z' }, made, made, FAR, 10),
    ).toHaveLength(2)
    expect(
      scheduleEnded(
        { when: { at: '2026-09-15T18:00:00Z' }, created: '2026-09-15T12:00:00Z' },
        at('2026-09-15T18:00:00Z'),
        1,
        at('2026-09-15T18:01:00Z'),
      ),
    ).toBe(true)
    expect(
      scheduleEnded(
        { when: { every: '1h', count: 3 }, created: '2026-09-15T12:00:00Z' },
        null,
        3,
        made,
      ),
    ).toBe(true)
    expect(
      scheduleEnded({ when: { every: '1h' }, created: '2026-09-15T12:00:00Z' }, null, 0, made),
    ).toBe(false)
  })

  it('refuses a rule it could not keep, with what is wrong', () => {
    expect(whenProblem({ every: '1h' })).toBeNull()
    expect(whenProblem({})).toBe('say when with exactly one of at, every or cron')
    expect(whenProblem({ every: 'fortnight' })).toMatch(/is neither a length/)
    expect(whenProblem({ every: 'day', times: ['25:00'] })).toMatch(/not a time of day/)
    expect(whenProblem({ cron: '0 9 * *' })).toMatch(/is not a cron rule/)
    expect(whenProblem({ every: '1d', tz: 'Mars/Olympus' })).toMatch(/is not a time zone/)
  })
})

describe('whether a schedule is due', () => {
  const schedule = (when: When, missed: 'once' | 'skip' = 'once') => ({
    when,
    missed,
    created: '2026-09-15T08:00:00Z',
  })

  it('runs on time, once for its latest moment', () => {
    const hourly = schedule({ every: '1h' })
    expect(dueNow(hourly, null, 0, at('2026-09-15T08:30:00Z'))).toBeNull()
    expect(dueNow(hourly, null, 0, at('2026-09-15T09:00:30Z'))).toEqual({
      run: true,
      due: at('2026-09-15T09:00:00Z'),
      missed: 0,
    })
    // Having run for nine, nothing is due again until ten.
    expect(dueNow(hourly, at('2026-09-15T09:00:00Z'), 1, at('2026-09-15T09:30:00Z'))).toBeNull()
  })

  it('catches up once for what it missed while Tade was closed, or skips it', () => {
    const now = at('2026-09-15T13:20:00Z')
    expect(dueNow(schedule({ every: '1h' }), at('2026-09-15T09:00:00Z'), 1, now)).toEqual({
      run: true,
      due: at('2026-09-15T13:00:00Z'),
      missed: 4,
    })
    expect(dueNow(schedule({ every: '1h' }, 'skip'), at('2026-09-15T09:00:00Z'), 1, now)).toEqual({
      run: false,
      due: at('2026-09-15T13:00:00Z'),
      missed: 4,
    })
    // Opened a minute after it came due: on time, with the ones before it missed.
    expect(
      dueNow(
        schedule({ every: '1h' }, 'skip'),
        at('2026-09-15T09:00:00Z'),
        1,
        at('2026-09-15T13:00:00Z') + ON_TIME_MS - 1,
      ),
    ).toMatchObject({
      run: true,
      missed: 3,
    })
  })

  it('stops once it has run as many times as it said', () => {
    expect(
      dueNow(
        schedule({ every: '1h', count: 2 }),
        at('2026-09-15T10:00:00Z'),
        2,
        at('2026-09-15T11:00:00Z'),
      ),
    ).toBeNull()
  })
})

describe('when a schedule runs, in words', () => {
  const clock = (moment: number) => new Date(moment).toISOString().slice(0, 16).replace('T', ' ')

  it('says every rule the way a person would', () => {
    expect(describeWhen({ every: '1h' }, clock)).toBe('every hour')
    expect(describeWhen({ every: '90m' }, clock)).toBe('every 90 minutes')
    expect(describeWhen({ every: '2d' }, clock)).toBe('every 2 days')
    expect(describeWhen({ every: 'day', times: ['09:00', '13:00', '17:00'] }, clock)).toBe(
      'every day at 09:00, 13:00 and 17:00',
    )
    expect(describeWhen({ every: 'weekday', times: ['08:30'] }, clock)).toBe(
      'every weekday at 08:30',
    )
    expect(describeWhen({ every: 'week', on: ['mon', 'thu'], times: ['09:00'] }, clock)).toBe(
      'every Monday and Thursday at 09:00',
    )
    expect(describeWhen({ every: 'month', on: [1, 22], times: ['08:00'] }, clock)).toBe(
      'on the 1st and 22nd of every month at 08:00',
    )
    expect(describeWhen({ at: '2026-09-15T18:00:00Z' }, clock)).toBe('once, 2026-09-15 18:00')
    expect(describeWhen({ every: '1h', count: 5 }, clock)).toBe('every hour, 5 times')
    expect(describeWhen({ cron: '0 9 * * 1-5' }, clock)).toBe('on cron 0 9 * * 1-5')
  })
})

describe('what a watch has done', () => {
  let seq = 0
  const event = (
    type: TadeEvent['type'],
    detail: Record<string, unknown>,
    task: string | null = null,
  ): TadeEvent => ({
    seq: seq++,
    ts: new Date(at('2026-09-15T09:00:00Z') + seq * 60_000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  })

  it('starts the next look where the last look that worked left off, and remembers every finding', () => {
    const events = [
      event('watch_checked', {
        schedule: 'errors',
        found: 2,
        fresh: ['a', 'b'],
        left: 0,
        since: 'one',
      }),
      event('watch_found', { schedule: 'errors', key: 'a', title: 'A' }, 'app/fix-a'),
      event('watch_found', { schedule: 'errors', key: 'b', title: 'B', told: 'orchestrator' }),
      event('watch_found', { schedule: 'other', key: 'c', title: 'C' }),
      event('watch_checked', { schedule: 'errors', problem: 'Sentry is down' }),
    ]
    const watched = watchedFrom(events, 'errors')
    expect(watched.since).toBe('one')
    expect([...watched.seen]).toEqual(['a', 'b'])
    expect(watched.looks.map((look) => look.problem)).toEqual(['Sentry is down', null])
    expect(watched.findings.map((one) => [one.key, one.task, one.told])).toEqual([
      ['b', null, 'orchestrator'],
      ['a', 'app/fix-a', null],
    ])
    // A look that left some for next time said to start where it did: nowhere yet.
    const again = watchedFrom(
      [
        ...events,
        event('watch_checked', {
          schedule: 'errors',
          found: 5,
          fresh: ['d'],
          left: 3,
          since: null,
        }),
      ],
      'errors',
    )
    expect(again.since).toBeNull()
  })

  it('tells a look that found nothing from one that had nothing to find', () => {
    // `found: 0` is both answers, and they are opposites: everything is fine,
    // or there was never anything there to be fine. A watch may say which, and
    // what it says is never a problem — nobody has to do anything about a
    // branch that has not been pushed except push it.
    const events = [
      event('watch_checked', { schedule: 'ci', found: 0, fresh: [], left: 0, since: 'one' }),
      event('watch_checked', {
        schedule: 'ci',
        found: 0,
        fresh: [],
        left: 0,
        since: 'two',
        said: 'nothing pushed yet: `main` here has commits `origin/main` does not',
      }),
    ]
    const watched = watchedFrom(events, 'ci')
    expect(watched.looks.map((look) => [look.problem, look.said])).toEqual([
      [null, 'nothing pushed yet: `main` here has commits `origin/main` does not'],
      [null, null],
    ])
    expect(describeLook(watched.looks[1] as WatchLook)).toBe('found nothing')
    expect(describeLook(watched.looks[0] as WatchLook)).toBe(
      'found nothing: nothing pushed yet: `main` here has commits `origin/main` does not',
    )
    // A look that could not look is still said as that, whatever else it said.
    expect(
      describeLook({
        at: 0,
        found: 0,
        fresh: 0,
        left: 0,
        problem: 'the radar is down',
        trouble: 'unreachable',
        until: null,
        said: 'x',
      }),
    ).toBe('could not look (unreachable): the radar is down')
    // And a look written down before the kind existed says the sentence alone:
    // `unknown` reads as the line it always did, never as `other`.
    expect(
      describeLook({
        at: 0,
        found: 0,
        fresh: 0,
        left: 0,
        problem: 'the radar is down',
        trouble: null,
        until: null,
        said: 'x',
      }),
    ).toBe('could not look: the radar is down')
  })

  it('writes a cursor that did not move as that it stayed, and reads it as the one before', () => {
    // A watch over every branch has every branch's commit as its cursor: the
    // same bytes again at every look were most of a real journal.
    expect(sinceSaid('every-branch', 'every-branch')).toEqual({ sinceSame: true })
    expect(sinceSaid('moved', 'every-branch')).toEqual({ since: 'moved' })
    expect(sinceSaid('first', null)).toEqual({ since: 'first' })
    expect(sinceSaid(null, null)).toEqual({ since: null })
    const look = (detail: Record<string, unknown>) =>
      event('watch_checked', { schedule: 'branches', found: 0, fresh: [], left: 0, ...detail })
    const stayed = look({ sinceSame: true })
    expect(saysSince(stayed)).toBe(true)
    expect(saysSince(look({ problem: 'down', sinceSame: true }))).toBe(false)
    expect(saysSince(look({}))).toBe(false)
    const events = [look({ since: 'every-branch' }), stayed, look({ problem: 'down' }), stayed]
    expect(watchedFrom(events, 'branches').since).toBe('every-branch')
    expect(watchedFrom([...events, look({ since: null }), stayed], 'branches').since).toBeNull()
  })

  it('writes a look from before sinceSame again as one is written now, and folds the same', () => {
    const look = (schedule: string, detail: Record<string, unknown>) =>
      event('watch_checked', { schedule, found: 0, fresh: [], left: 0, ...detail })
    const written = [
      look('branches', { since: 'every-branch' }),
      look('branches', { since: 'every-branch' }),
      look('other', { since: 'every-branch' }),
      look('branches', { problem: 'down', since: 'every-branch' }),
      look('branches', { since: 'every-branch', on: 'ipax' }),
      look('branches', { since: 'every-branch' }),
      look('branches', { sinceSame: true }),
      look('branches', { since: 'moved' }),
      look('branches', { since: null }),
      look('branches', { since: null }),
      look('branches', { since: 'moved' }),
      event('watch_found', { schedule: 'branches', key: 'k' }),
    ]
    const cursors = new Cursors()
    const again = written.map((one) => cursors.restate(one))
    // The second look, and the one after a look left to another machine — the
    // only two whose cursor is the one the last look that worked here left.
    expect(again.map((one) => one !== null)).toEqual([
      false,
      true,
      false,
      false,
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ])
    expect(again[1]?.detail).toEqual({
      schedule: 'branches',
      found: 0,
      fresh: [],
      left: 0,
      sinceSame: true,
    })
    const now = written.map((one, i) => again[i] ?? one)
    for (const schedule of ['branches', 'other']) {
      expect(watchedFrom(now, schedule)).toEqual(watchedFrom(written, schedule))
      for (let end = 1; end <= written.length; end++) {
        expect(watchedFrom(now.slice(0, end), schedule).since).toBe(
          watchedFrom(written.slice(0, end), schedule).since,
        )
      }
    }
  })

  it('acts on what was never found, as far as one look may, and counts the rest', () => {
    const found = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }]
    expect(newFindings(found, new Set(['b']), 2)).toEqual({
      fresh: [{ key: 'a' }, { key: 'c' }, { key: 'd' }],
      arrived: [{ key: 'a' }, { key: 'c' }, { key: 'd' }],
      acting: [{ key: 'a' }, { key: 'c' }],
      left: 1,
    })
    expect(newFindings(found, new Set(['a', 'b', 'c', 'd']), 2)).toEqual({
      fresh: [],
      arrived: [],
      acting: [],
      left: 0,
    })
  })

  it('acts on what an earlier look left waiting, and never calls it new again', () => {
    // 28 Dec: a Sentry watch found 21 issues of one freeze, proposed two and
    // left 19; every look after said "19 new" and counted them to its cap.
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 28, 10, minutes)).toISOString()
    const look = (minutes: number, fresh: string[], left: number): TadeEvent => ({
      ts: at(minutes),
      type: 'watch_checked',
      seq: 0,
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: { schedule: 'errors', found: 4, fresh, left, since: null },
    })
    const found = (minutes: number, key: string): TadeEvent => ({
      ts: at(minutes),
      type: 'watch_found',
      seq: 0,
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: { schedule: 'errors', key, title: key, told: 'orchestrator' },
    })
    const watched = watchedFrom(
      [look(0, ['a', 'b', 'c', 'd'], 2), found(0, 'a'), found(0, 'b')],
      'errors',
    )
    expect([...(watched.waiting ?? [])]).toEqual(['c', 'd'])
    const all = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }, { key: 'e' }]
    expect(newFindings(all, watched.seen, 2, watched.waiting)).toEqual({
      fresh: [{ key: 'c' }, { key: 'd' }, { key: 'e' }],
      // Only `e` arrived since the last look: `c` and `d` are its backlog.
      arrived: [{ key: 'e' }],
      acting: [{ key: 'c' }, { key: 'd' }],
      left: 1,
    })
    // Taken up by a later look, it is neither waiting nor new.
    const later = watchedFrom(
      [
        look(0, ['a', 'b', 'c', 'd'], 2),
        found(0, 'a'),
        found(0, 'b'),
        look(60, [], 0),
        found(60, 'c'),
        found(60, 'd'),
      ],
      'errors',
    )
    expect([...(later.waiting ?? [])]).toEqual([])
  })

  it('takes one finding that stands for several as all of them', () => {
    // Sentry issues of one trace: one finding (`Finding.covers`).
    const group = { key: 'trace:f617', covers: ['1', '2', '3'] }
    const written: TadeEvent = {
      ts: new Date(Date.UTC(2026, 11, 28, 10)).toISOString(),
      type: 'watch_found',
      seq: 0,
      urgency: 'routine',
      task: null,
      lane: null,
      run: null,
      detail: { schedule: 'errors', key: 'trace:f617', covers: ['1', '2', '3'], title: 'x' },
    }
    const watched = watchedFrom([written], 'errors')
    // Found with it: none of them is offered again on its own.
    expect([...watched.seen].sort()).toEqual(['1', '2', '3', 'trace:f617'])
    expect(newFindings([{ key: '2' }], watched.seen, 2).fresh).toEqual([])
    // Made of issues an earlier look left waiting, the group is backlog, not news.
    const backlog = newFindings([group], new Set(['1']), 2, new Set(['2', '3']))
    expect(backlog.fresh).toEqual([group])
    expect(backlog.arrived).toEqual([])
    expect(newFindings([group], new Set(['1']), 2, new Set(['2'])).arrived).toEqual([group])
    // One more of that trace later is new, though the trace was offered before.
    const more = { key: 'trace:f617', covers: ['1', '2', '3', '4'] }
    expect(newFindings([more], watched.seen, 2).arrived).toEqual([more])
  })
})

describe('a watch schedule following its watch’s interval', () => {
  const written = (over: Record<string, unknown> = {}) =>
    ({
      id: 'jev-review-shop',
      name: 'Review what agents change',
      project: 'shop',
      said: '',
      when: { every: '10m' },
      does: { kind: 'watch', watch: 'jev.review', input: {}, found: 'ask', most: 2 },
      missed: 'once',
      by: 'extension:jev',
      created: '2026-09-20T09:00:00.000Z',
      ...over,
    }) as const
  const now = [{ id: 'jev.review', every: '1h' }]

  it('moves one its extension wrote and nobody changed, keeping when it was made', () => {
    const moved = defaultsMoved([written()], now)
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({
      id: 'jev-review-shop',
      when: { every: '1h' },
      by: 'extension:jev',
      created: '2026-09-20T09:00:00.000Z',
    })
  })

  it('leaves one somebody set, one already there, and a rule that is not a plain interval', () => {
    expect(defaultsMoved([written({ by: 'you' })], now)).toEqual([])
    expect(defaultsMoved([written({ by: 'extension:other' })], now)).toEqual([])
    expect(defaultsMoved([written({ when: { every: '1h' } })], now)).toEqual([])
    expect(defaultsMoved([written({ when: { every: '10m', count: 3 } })], now)).toEqual([])
    expect(defaultsMoved([written({ when: { cron: '0 * * * *' } })], now)).toEqual([])
    // A watch Tade does not offer now is not guessed at.
    expect(defaultsMoved([written()], [])).toEqual([])
  })
})

describe('a watch that is on without anybody turning it on', () => {
  const offered = (over: Partial<WatchOffered> = {}): WatchOffered => ({
    id: 'jev.review',
    title: 'Review what agents change',
    every: '10m',
    offers: 'agent',
    standing: true,
    problem: null,
    ...over,
  })
  const NOW = at('2026-09-20T09:00:00Z')

  it('is written once per project, as an ordinary schedule', () => {
    const made = standingSchedules([offered()], ['shop', 'tade-web'], () => false, NOW)
    expect(made.map((one) => one.id)).toEqual(['jev-review-shop', 'jev-review-tade-web'])
    expect(made[0]).toMatchObject({
      name: 'Review what agents change',
      project: 'shop',
      by: 'extension:jev',
      missed: 'once',
      when: { every: '10m' },
      does: { kind: 'watch', watch: 'jev.review', input: {}, found: 'agent', most: 2 },
      created: '2026-09-20T09:00:00.000Z',
    })
    // And its first look is one interval away, not the moment it is written:
    // a fresh install does not open onto a reading of everything.
    expect(dueNow(made[0]!, null, 0, NOW)).toBeNull()
    expect(dueNow(made[0]!, null, 0, NOW + 600_001)).toMatchObject({ run: true })
  })

  it('is not written at all while its extension cannot look', () => {
    expect(standingSchedules([offered({ problem: 'no key' })], ['shop'], () => false, NOW)).toEqual(
      [],
    )
  })

  it('is not written where somebody has already decided, however they decided', () => {
    // Made, paused, changed or removed: the id has been written, and the
    // append-only file keeps that fact after the schedule itself is gone.
    const decided = new Set(['jev-review-shop'])
    expect(
      standingSchedules([offered()], ['shop', 'tade-web'], (id) => decided.has(id), NOW).map(
        (one) => one.id,
      ),
    ).toEqual(['jev-review-tade-web'])
  })

  it('leaves a watch nobody said stands alone', () => {
    expect(standingSchedules([offered({ standing: false })], ['shop'], () => false, NOW)).toEqual(
      [],
    )
  })

  it('keeps an id a schedule can have: one per watch and project, and never empty', () => {
    expect(standingId('jev.verdicts', 'tade-web')).toBe('jev-verdicts-tade-web')
    expect(standingId('jev.review', 'shop')).not.toBe(standingId('jev.review', 'till'))
    expect(standingId('a.b', 'x')).toMatch(/^[a-z0-9][a-z0-9-]*$/)
  })
})

describe('a schedule that starts an agent or asks, whose project is not open', () => {
  it('started nothing, said as the fact it is and never as config.yaml to edit', () => {
    expect(nothingStarted('etenderi', ['tade', 'etenderi'])).toBeNull()
    expect(nothingStarted('etenderi', ['tade'])).toBe(
      'etenderi is not open, so nothing was started',
    )
  })
})

describe('a watch whose project is not open', () => {
  it('is nothing to watch rather than a look that went wrong', () => {
    // The projects are read at the moment of the look, so a project opened
    // since the watch was turned on is one it watches from here on.
    expect(nothingToWatch('zahlenzauber', ['tade', 'tade-web', 'zahlenzauber'])).toBeNull()
    expect(nothingToWatch('zahlenzauber', ['tade', 'tade-web'])).toBe(
      'zahlenzauber is not open, so there is nothing to watch',
    )
  })

  it('says the same thing however the project went, because it is the same situation', () => {
    // Closed, removed by hand, never opened: all of them are "Tade is not
    // working in that project", and a sentence that guessed between them
    // would sound exact about something nothing here knows.
    expect(nothingToWatch('gone', [])).toBe('gone is not open, so there is nothing to watch')
    expect(nothingToWatch('gone', ['gone'])).toBeNull()
  })
})

describe('the machine’s own time zone', () => {
  it('is asked once, and again when TZ says another', () => {
    const was = process.env.TZ
    const real = Intl.DateTimeFormat
    let asked = 0
    Intl.DateTimeFormat = new Proxy(real, {
      apply: (of, self, args) => {
        asked++
        return Reflect.apply(of, self, args)
      },
    })
    try {
      process.env.TZ = 'Asia/Tokyo'
      for (let n = 0; n < 50; n++) expect(localZone()).toBe('Asia/Tokyo')
      process.env.TZ = 'America/New_York'
      for (let n = 0; n < 50; n++) expect(localZone()).toBe('America/New_York')
      expect(asked).toBe(2)
    } finally {
      Intl.DateTimeFormat = real
      if (was === undefined) delete process.env.TZ
      else process.env.TZ = was
    }
  })
})
