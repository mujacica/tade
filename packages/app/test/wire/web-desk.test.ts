import { ConfigSchema, type TadeEvent, type Workspace } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { NEVER_RAN } from '../../src/schedule-fold.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { type DeskRead, desksHeld, WEEK_FOLD_MS } from '../../src/wire/web-desk.ts'

// The one fold of its own the Desk's facts need: what each project cost over
// seven days. Counted by what it reads, never by a clock on a wall.

const DAY = 86_400_000
const START = Date.parse('2026-12-02T12:00:00.000Z')

function setup() {
  let now = START
  let reads = 0
  let size = 1
  const usage = (at: number, usd: number): TadeEvent =>
    ({
      seq: size,
      ts: new Date(at).toISOString(),
      type: 'usage',
      task: 'app/fix',
      run: 'r',
      detail: { project: 'app', usd, tokens: 10, model: 'm', harness: 'pi' },
    }) as unknown as TadeEvent
  const events = [usage(START - 8 * DAY, 100), usage(START - 2 * DAY, 3)]
  let read = true
  const live = {
    runsOf: () => NEVER_RAN,
    watchedOf: () => ({ since: null, seen: new Set(), looks: [], findings: [] }),
    queueFacts: () => ({ tasks: new Map(), finished: new Map(), events: [], now }),
    spendToday: () => (read ? { byTask: {}, byProject: {} } : null),
    spending: {
      get size() {
        return size
      },
      get events() {
        reads += 1
        return events
      },
    },
  } as unknown as DeskRead
  const wire = {
    now: () => now,
    opts: {
      config: ConfigSchema.parse({ projects: { app: { root: '/r', max_parallel: 2 } } }),
      client: { schedules: () => [], runs: () => [{ task: 'app/fix' }] },
    },
  } as unknown as Wiring
  const world = { projects: [{ name: 'app', root: '/r', tasks: [] }] } as unknown as Workspace
  return {
    facts: () => desksHeld(wire, live, world, () => []).get('app'),
    reads: () => reads,
    later: (ms: number) => {
      now += ms
    },
    spent: (usd: number) => {
      events.push(usage(now, usd))
      size += 1
    },
    unread: () => {
      read = false
    },
  }
}

describe('what a project cost this week', () => {
  it('is its last seven days, folded once however often a beat asks', () => {
    const one = setup()
    expect(one.facts()).toMatchObject({ limit: 2, running: 1, week: { usd: 3 } })
    for (let i = 0; i < 50; i++) one.facts()
    expect(one.reads()).toBe(1)
  })

  it('is folded again at most once a minute while work goes on', () => {
    const one = setup()
    one.facts()
    for (let i = 0; i < 12; i++) {
      one.spent(1)
      one.later(WEEK_FOLD_MS / 4)
      one.facts()
    }
    expect(one.reads()).toBeLessThanOrEqual(4)
    one.later(WEEK_FOLD_MS)
    expect(one.facts()?.week?.usd).toBe(15)
  })

  it('is unknown before the journal was read, and no fold of nothing', () => {
    const one = setup()
    one.unread()
    expect(one.facts()).toMatchObject({ today: null, week: null })
    expect(one.reads()).toBe(0)
  })
})
