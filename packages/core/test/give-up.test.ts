import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  callsSoFar,
  capReplaySays,
  GIVE_UP,
  giveUpOf,
  giveUpReplay,
  giveUpSays,
  WORKING_GAP_MS,
} from '../src/give-up.ts'

let seq = 0
const T0 = Date.parse('2026-12-13T10:00:00Z')
function line(
  type: string,
  task: string,
  ms: number,
  detail: Record<string, unknown> = {},
): TadeEvent {
  return {
    seq: ++seq,
    ts: new Date(T0 + ms).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}
const MIN = 60_000

describe('when a task is stopped for going on too long', () => {
  it('counts its calls, and the minutes between them with each gap held to ten', () => {
    const events = [
      line('usage', 't/a', 0),
      line('usage', 't/a', 3 * MIN),
      line('usage', 't/a', 3 * 60 * MIN),
      line('usage', 't/b', 0),
    ]
    const so = callsSoFar(events, 't/a')
    expect(so.calls).toBe(3)
    expect(so.minutes).toBe(3 + WORKING_GAP_MS / MIN)
    // The call about to be made counts its own gap.
    expect(callsSoFar(events, 't/a', T0 + 3 * 60 * MIN + 4 * MIN).minutes).toBe(17)
    expect(callsSoFar([], 't/a', T0)).toEqual({ calls: 0, minutes: 0 })
  })

  it('reaches the calls cap first, then the minutes, and says what to do in words the agent reads', () => {
    expect(giveUpOf({ calls: 9, minutes: 500 }, { calls: 10, minutes: 90 })).toEqual({
      cap: 'minutes',
      reached: 500,
      limit: 90,
    })
    expect(giveUpOf({ calls: 10, minutes: 500 }, { calls: 10, minutes: 90 })).toEqual({
      cap: 'calls',
      reached: 10,
      limit: 10,
    })
    expect(giveUpOf({ calls: 9, minutes: 89.9 }, { calls: 10, minutes: 90 })).toBeNull()
    expect(giveUpSays({ cap: 'minutes', reached: 91, limit: 90 })).toBe(
      'Tade: this task has worked 91 minutes, and 90 is where Tade stops one. Commit and push what you have, say where you got to and what is left, and stop.',
    )
    expect(GIVE_UP.minutes.research).toBe(90)
    expect(GIVE_UP.minutes.change).toBe(240)
  })
})

describe('the caps read against the tasks that finished', () => {
  it('says how many calls and minutes they took, and how many a cap would have stopped that landed anyway', () => {
    const events: TadeEvent[] = []
    // Four changes: 3, 5, 8 and 12 calls a minute apart; the last two landed.
    for (const [task, calls, landed] of [
      ['p/a', 3, false],
      ['p/b', 5, false],
      ['p/c', 8, true],
      ['p/d', 12, true],
    ] as const) {
      events.push(line('task_created', task, 0))
      for (let i = 0; i < calls; i++) events.push(line('usage', task, i * MIN))
      if (task === 'p/c') events.push(line('task_done', task, calls * MIN, { rule: 'merged' }))
      else events.push(line('task_done', task, calls * MIN))
      if (task === 'p/d' && landed)
        events.push(line('review_settled', task, calls * MIN, { state: 'merged' }))
    }
    // A research task that worked an hour, and one still running, which is not read.
    events.push(line('task_created', 'p/r', 0, { kind: 'research' }))
    for (let i = 0; i <= 6; i++) events.push(line('usage', 'p/r', i * 10 * MIN))
    events.push(line('task_done', 'p/r', 61 * MIN))
    events.push(line('usage', 'p/running', 0))
    const caps = { calls: 8, minutes: { ...GIVE_UP.minutes, research: 30 } }
    const r = giveUpReplay(events, caps)
    expect(r).toMatchObject({
      tasks: 5,
      landed: 2,
      calls: { p50: 7, most: 12 },
      pastCalls: { tasks: 2, landed: 2 },
      pastMinutes: { tasks: 1, landed: 0 },
    })
    expect(r.minutes.most).toBe(60)
    expect(capReplaySays(r, caps)).toContain(
      'The cap of 8 would have stopped 2, 2 of which landed.',
    )
    expect(capReplaySays(giveUpReplay([]))).toMatch(/^No finished task/)
  })
})
