import type { EventFilter, TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { livenessFrom } from '../src/lane-liveness.ts'
import { OpenWaits } from '../src/open-waits.ts'

// What an agent in a `tade_wait` is, as the window, Away and the
// orchestrator's status read it: the wait rides on its signal, so it reads
// "waiting until 17:12 UTC" rather than waiting for you, and a line written
// after the window opened counts as much as one before it.

const TASK = 'unsampled/processor-pod-rows-per-request'
const T = Date.UTC(2026, 11, 22, 16, 13)
const UNTIL = T + 59 * 60_000

let seq = 0
const line = (type: string, at: number, detail: Record<string, unknown>): TadeEvent => ({
  seq: ++seq,
  ts: new Date(at).toISOString(),
  type: type as TadeEvent['type'],
  urgency: 'routine',
  task: TASK,
  lane: null,
  run: `${TASK}/agent`,
  detail,
})

/** A journal in memory: what was written before, and a way to write more. */
function journal(before: TadeEvent[]) {
  const subs: ((event: TadeEvent) => void)[] = []
  return {
    read: async (_: EventFilter) => [...before],
    subscribe: (fn: (event: TadeEvent) => void) => {
      subs.push(fn)
      return () => void subs.splice(subs.indexOf(fn), 1)
    },
    write: (event: TadeEvent) => {
      for (const fn of subs) fn(event)
    },
  }
}

describe('which agents are waiting, kept from the journal', () => {
  it('carries a timed wait on the agent signal past the person saying something, until it is woken', async () => {
    const log = journal([
      line('agent_waiting', T, { id: 'w1', for: 'time', what: 'leg A to finish', until: UNTIL }),
    ])
    const waits = new OpenWaits()
    await waits.open(log)
    const probe = livenessFrom({
      lanes: () => [],
      runs: () => [{ run: `${TASK}/agent`, task: TASK, sessionId: 's', startedAt: T, lane: null }],
      pendingApprovals: () => [],
      turnOf: () => 'idle',
      waitingOf: (task) => waits.of(task, T + 30 * 60_000),
    })
    const waiting = { for: 'time', what: 'leg A to finish', until: UNTIL }
    expect((await probe.lanes(TASK))[0]?.waiting).toEqual(waiting)

    log.write(line('person_answered', T + 32 * 60_000, { words: 'still going?', how: 'lane' }))
    expect(waits.of(TASK, T + 33 * 60_000)).toEqual(waiting)
    // Past its time it is nobody's wait any more: what wakes it is the window's.
    expect(waits.of(TASK, UNTIL)).toBeUndefined()

    log.write(line('agent_woken', UNTIL, { id: 'w1', by: 'time' }))
    expect(waits.of(TASK, T + 33 * 60_000)).toBeUndefined()
    waits.close()
  })
})
