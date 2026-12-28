import { type Schedule, ScheduleDoes, type Watched } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { scheduleViews } from '../../src/queue.ts'
import { FoundKept, foundKey, foundNowOf } from '../../src/wire/found-loud.ts'
import { setLoud } from '../../src/wire/schedules.ts'
import { schedulesPage, timerRev } from '../../src/wire/web-plain-work.ts'
import { timer, type WorkDoors } from '../../src/wire/web-plain-work-acts.ts'

// What the automations found, as the push beat and the desktop notice read it
// (THREADS.md §3.8): loud where its automation was made loud or it proposes
// work, and the act that makes an automation loud or quiet again.

const watch = (over: Record<string, unknown> = {}): Schedule => ({
  id: 'sentry-errors',
  name: 'Sentry errors',
  project: 'shop',
  said: '',
  when: { every: '15m' },
  does: ScheduleDoes.parse({ kind: 'watch', watch: 'sentry.new-errors', found: 'ask', ...over }),
  missed: 'once',
  by: 'you',
  created: new Date(0).toISOString(),
})

const watched = (findings: Watched['findings']): Watched => ({
  since: null,
  seen: new Set(findings.map((one) => one.key)),
  looks: [],
  findings,
})

const finding = (over: Partial<Watched['findings'][number]> = {}) => ({
  at: 1,
  key: 'SHOP-1A',
  title: 'TypeError in checkout',
  task: null,
  told: 'orchestrator',
  problem: null,
  ...over,
})

describe('foundNowOf', () => {
  it('reads a finding that only tells as quiet, and one of a loud watch as loud', () => {
    const quiet = foundNowOf([watch()], () => watched([finding()]))
    expect(quiet).toEqual([
      {
        key: foundKey('sentry-errors', 'SHOP-1A'),
        project: 'shop',
        title: 'TypeError in checkout',
        proposed: false,
        loud: false,
      },
    ])
    expect(foundNowOf([watch({ loud: true })], () => watched([finding()]))[0]?.loud).toBe(true)
  })

  it('carries the thread its schedule filed the finding into', () => {
    const schedule = { ...watch(), posts: { thread: 'topic:k7f2' } }
    expect(foundNowOf([schedule], () => watched([finding()]))[0]?.thread).toBe('topic:k7f2')
  })

  it('reads work parked for the orchestrator, or started by a schedule deciding itself, as proposing', () => {
    const rows = foundNowOf([watch({ found: 'agent' })], () =>
      watched([
        finding({ key: 'a', task: 'shop/fix-a', told: null, proposed: true }),
        finding({ key: 'b', task: 'shop/fix-b', told: null }),
        // Handed to an agent already on it, or one that could not start: no work proposed.
        finding({ key: 'c', task: 'shop/fix-a', told: "shop/fix-a's agent" }),
        finding({ key: 'd', task: null, told: null, problem: 'taken' }),
      ]),
    )
    expect(rows.map((one) => one.proposed)).toEqual([true, true, false, false])
  })

  it('reads only watches', () => {
    const agent: Schedule = { ...watch(), does: { kind: 'ask', prompt: 'anything?' } }
    expect(foundNowOf([agent], () => watched([finding()]))).toEqual([])
  })
})

describe('FoundKept', () => {
  it('keeps its answer until the journal moves', () => {
    let reads = 0
    const live = {
      revision: 1,
      watchedOf: () => {
        reads++
        return watched([finding()])
      },
    }
    const kept = new FoundKept()
    const source = { live, schedules: () => [watch()] }
    expect(kept.of(source)).toHaveLength(1)
    kept.of(source)
    expect(reads).toBe(1)
    live.revision = 2
    kept.of(source)
    expect(reads).toBe(2)
    expect(new FoundKept().of({ live: null, schedules: () => [watch()] })).toEqual([])
  })
})

describe('setLoud: "make loud" on an automation', () => {
  const client = (one: Schedule) => {
    const set: Schedule[] = []
    return {
      set,
      schedules: () => [{ ...one, paused: false }],
      setSchedule: async (next: Schedule) => {
        set.push(next)
        return { ...next, paused: false }
      },
    }
  }

  it('writes loud on a watch, and takes it off again', async () => {
    const quiet = client(watch())
    const said = await setLoud(quiet as never, 'sentry-errors', true, 'you')
    expect(said).toBe('Sentry errors is loud: what it finds is pushed and rung')
    expect(quiet.set[0]?.does).toMatchObject({ kind: 'watch', loud: true })
    const loud = client(watch({ loud: true }))
    await setLoud(loud as never, 'sentry-errors', false, 'you')
    expect(loud.set[0]?.does).not.toHaveProperty('loud')
  })

  it('writes nothing where it already is so, and refuses what is not a watch', async () => {
    const already = client(watch({ loud: true }))
    await setLoud(already as never, 'sentry-errors', true, 'you')
    expect(already.set).toEqual([])
    const ask = client({ ...watch(), does: { kind: 'ask', prompt: 'anything?' } })
    await expect(setLoud(ask as never, 'sentry-errors', true, 'you')).rejects.toThrow(
      'sentry-errors is not a watch',
    )
  })
})

describe('Make loud from away: the Automations screen and its `timer` act', () => {
  const pressesOf = (one: Schedule) => {
    const views = scheduleViews([{ ...one, paused: false }], null, 0)
    const page = schedulesPage(views, ['shop'], { at: '', find: '', from: 0 }, String)
    return page.parts.flatMap((part) => part.rows).find((row) => row.key === one.id)?.presses ?? []
  }

  it('offers Make loud on a quiet watch, Make quiet on a loud one, and neither on a schedule', () => {
    expect(pressesOf(watch()).map((press) => press.words)).toContain('Make loud')
    const loud = pressesOf(watch({ loud: true }))
    expect(loud.find((press) => press.words === 'Make quiet')?.typed).toMatchObject({
      clock: 'sentry-errors',
      change: 'quiet',
    })
    const schedule = pressesOf({ ...watch(), does: { kind: 'ask', prompt: 'anything?' } })
    expect(schedule.map((press) => press.words)).not.toContain('Make loud')
  })

  it('writes loud through the same door as the window’s menu, checked against the screen', async () => {
    let one: Schedule = watch()
    const views = () => scheduleViews([{ ...one, paused: false }], null, 0)
    const doors = {
      schedules: views,
      client: {
        schedules: () => [{ ...one, paused: false }],
        setSchedule: async (next: Schedule) => {
          one = next
          return { ...next, paused: false }
        },
      },
    } as unknown as WorkDoors
    const from = { how: 'remote', device: 'd_1' } as const
    const was = timerRev(views()[0] as never)
    const call = { project: 'shop', was, clock: 'sentry-errors', name: '' }
    const done = await timer(doors, { ...call, change: 'loud' }, from, (words) => words)
    expect(done).toMatchObject({
      did: true,
      said: 'Sentry errors is loud: what it finds is pushed and rung',
    })
    expect(one.does).toMatchObject({ kind: 'watch', loud: true })
    await timer(doors, { ...call, change: 'quiet' }, from, (words) => words)
    expect(one.does).not.toHaveProperty('loud')
  })
})
