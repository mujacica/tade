import { describe, expect, it } from 'vitest'
import { describeEvent } from '../src/attention.ts'
import type { TadeEvent } from '../src/events.ts'
import { markOf } from '../src/mark.ts'
import type { AgentSignal } from '../src/model.ts'
import { deriveState, IDLE_REASON } from '../src/state.ts'
import { quietTurns, type TurnFacts, turnEndStep } from '../src/turn-ended.ts'
import {
  type AgentWaits,
  ciWaitsOpen,
  heldQuestion,
  noAgentWaits,
  pastUnattended,
  WAKE_SETTLE_MS,
  waitingFrom,
  waitStep,
  wakesDue,
  wokenSays,
} from '../src/waits.ts'

// An agent that waits instead of polling: it says what it waits for and ends
// its turn, and what the watches and the checks write wakes it — or its
// deadline does. Past `agents.unattended_turns` wakes in a row with nobody in
// between, it is the person's to say whether it carries on.

const T = Date.UTC(2026, 11, 22, 10, 0, 0)
const TASK = 'tade/parser-fix'
const OTHER = 'tade/schema'

let seq = 0
function line(
  type: string,
  at: number,
  detail: Record<string, unknown> = {},
  task: string | null = TASK,
): TadeEvent {
  return {
    seq: ++seq,
    ts: new Date(at).toISOString(),
    type: type as TadeEvent['type'],
    urgency: 'notable',
    task,
    lane: null,
    run: task ? `${task}/agent` : null,
    detail,
  }
}

const waiting = (at: number, detail: Record<string, unknown>) =>
  line('agent_waiting', at, { id: `w${seq + 1}`, what: 'CI on my push', ...detail })

function fold(lines: readonly TadeEvent[]): AgentWaits {
  const waits = noAgentWaits()
  for (const one of lines) waitStep(waits, one)
  return waits
}

describe('a wait', () => {
  it('is due at its deadline when nothing it waits for happens, and not before', () => {
    const waits = fold([waiting(T, { for: 'ci', until: T + 3_600_000 })])
    expect(wakesDue(waits, T + 3_599_000)).toEqual([])
    const [wake] = wakesDue(waits, T + 3_600_000)
    expect(wake).toMatchObject({ by: 'deadline', told: false })
    expect(wokenSays(wake!)).toContain('nothing you waited for happened before the deadline')
  })

  it('is woken at the time it asked for, as that time and not as a deadline missed', () => {
    const waits = fold([waiting(T, { for: 'time', until: T + 600_000 })])
    expect(wakesDue(waits, T + 600_000)[0]).toMatchObject({ by: 'time' })
  })

  it('is woken by checks recorded on its work once the set has settled, with what failed', () => {
    const until = T + 3_600_000
    const lines = [
      waiting(T, { for: 'ci', until }),
      line('check_ran', T + 60_000, { check: 'types', state: 'passed', at: T + 60_000 }),
      line('check_ran', T + 61_000, { check: 'tests', state: 'failed', at: T + 61_000 }),
    ]
    const waits = fold(lines)
    // One run of the checks is a line per check: not woken on the first.
    expect(wakesDue(waits, T + 61_000 + WAKE_SETTLE_MS - 1)).toEqual([])
    const [wake] = wakesDue(waits, T + 61_000 + WAKE_SETTLE_MS)
    expect(wake?.by).toBe('checks')
    expect(wake?.says).toBe('checks failed on your work: tests (failed); passed: types')
  })

  it('reads a check run in a shared checkout as the task that ran it', () => {
    const waits = fold([
      waiting(T, { for: 'ci', until: T + 3_600_000 }),
      line('check_ran', T + 1_000, { check: 'tests', state: 'passed', by: TASK }, null),
    ])
    expect(wakesDue(waits, T + 1_000 + WAKE_SETTLE_MS)[0]?.says).toBe(
      'checks passed on your work: tests',
    )
  })

  it('is not woken by checks that ran before it began waiting', () => {
    const waits = fold([
      line('check_ran', T - 5_000, { check: 'tests', state: 'passed', at: T - 5_000 }),
      waiting(T, { for: 'ci', until: T + 3_600_000 }),
    ])
    expect(wakesDue(waits, T + WAKE_SETTLE_MS)).toEqual([])
  })

  it('is woken by another task finishing, and only one that finished after it began waiting', () => {
    const before = fold([
      line('task_done', T - 1_000, {}, OTHER),
      waiting(T, { for: 'task', on: OTHER, until: T + 86_400_000 }),
    ])
    expect(wakesDue(before, T + 1_000)).toEqual([])
    const after = fold([
      waiting(T, { for: 'task', on: OTHER, until: T + 86_400_000 }),
      line('task_done', T + 1_000, {}, OTHER),
    ])
    expect(wakesDue(after, T + 1_000)[0]).toMatchObject({ by: 'task', says: `${OTHER} finished` })
  })

  it('takes a watch handing it a finding as its wake, already told', () => {
    const waits = fold([
      waiting(T, { for: 'review', until: T + 86_400_000 }),
      line('watch_found', T + 1_000, {
        title: 'tests failing on #12',
        told: `${TASK}'s agent`,
      }),
    ])
    expect(wakesDue(waits, T + 1_000)[0]).toMatchObject({
      by: 'watch',
      says: 'tests failing on #12',
      told: true,
    })
  })

  it('is woken by its review being merged or closed', () => {
    const waits = fold([
      waiting(T, { for: 'review', until: T + 86_400_000 }),
      line('review_settled', T + 1_000, { state: 'merged' }),
    ])
    expect(wakesDue(waits, T + 1_000)[0]?.says).toBe('your review was merged')
  })

  it('is woken by its forge saying CI on its commit passed, green and not only red', () => {
    const wait = waiting(T, { for: 'ci', until: T + 3_600_000 })
    const id = wait.detail.id
    const waits = fold([
      wait,
      line('ci_settled', T + 1_000, { wait: id, state: 'passed', commit: 'a'.repeat(40) }),
    ])
    expect(wakesDue(waits, T + 1_000)[0]).toMatchObject({
      by: 'ci',
      says: `CI passed on ${'a'.repeat(12)}`,
      told: false,
    })
    const red = fold([
      wait,
      line('ci_settled', T + 1_000, { wait: id, state: 'failed', failed: ['tests', 'types'] }),
    ])
    expect(wakesDue(red, T + 1_000)[0]?.says).toBe('CI failed: tests, types')
  })

  it('is not woken by CI settled for an earlier wait, and is no longer open once it is', () => {
    const wait = waiting(T, { for: 'ci', until: T + 3_600_000 })
    const stale = fold([wait, line('ci_settled', T + 1_000, { wait: 'other', state: 'passed' })])
    expect(wakesDue(stale, T + 1_000)).toEqual([])
    expect(ciWaitsOpen(stale, T + 1_000)).toEqual([{ task: TASK, wait: wait.detail.id }])
    const done = fold([
      wait,
      line('ci_settled', T + 1_000, { wait: wait.detail.id, state: 'passed' }),
    ])
    expect(ciWaitsOpen(done, T + 1_000)).toEqual([])
    // Past its deadline, or a wait for something else, is nothing to ask a forge about.
    expect(ciWaitsOpen(stale, T + 3_600_000)).toEqual([])
    expect(ciWaitsOpen(fold([waiting(T, { for: 'review', until: T + 60_000 })]), T)).toEqual([])
  })

  it('is over once woken, finished or answered by the person in its lane', () => {
    const wait = waiting(T, { for: 'ci', until: T + 1_000 })
    const id = wait.detail.id
    expect(wakesDue(fold([wait, line('agent_woken', T + 1_000, { id })]), T + 2_000)).toEqual([])
    expect(wakesDue(fold([wait, line('task_done', T + 500)]), T + 2_000)).toEqual([])
    expect(wakesDue(fold([wait, line('person_answered', T + 500)]), T + 2_000)).toEqual([])
  })
})

describe('the cap on unattended turns', () => {
  const woken = (n: number, held = false): TadeEvent[] =>
    Array.from({ length: n }, (_, i) =>
      line('agent_woken', T + i, { id: `x${i}`, ...(held ? { held: true } : {}) }),
    )

  it('counts wakes in a row, and is reached at the cap', () => {
    expect(pastUnattended(fold(woken(7)), TASK, 8)).toBe(false)
    expect(pastUnattended(fold(woken(8)), TASK, 8)).toBe(true)
  })

  it('does not count a wake put to the person instead', () => {
    expect(pastUnattended(fold([...woken(7), ...woken(3, true)]), TASK, 8)).toBe(false)
  })

  it('starts again when the person answers, in its lane or in the Inbox', () => {
    for (const type of ['person_answered', 'question_answered', 'document_triaged']) {
      expect(pastUnattended(fold([...woken(8), line(type, T + 100)]), TASK, 8), type).toBe(false)
    }
  })

  it('asks the person in words that say how often and what happened', () => {
    const [wake] = wakesDue(fold([waiting(T, { for: 'ci', until: T })]), T)
    expect(heldQuestion(wake!, 8)).toContain('woken 8 times in a row')
    expect(heldQuestion(wake!, 8)).toContain('Should I carry on?')
  })
})

describe('an agent that waits', () => {
  it('is not an agent that ended its turn telling nobody', () => {
    const turns = new Map<string, TurnFacts>()
    for (const one of [
      line('run_started', T),
      line('turn_started', T + 1_000),
      waiting(T + 2_000, { for: 'ci', until: T + 3_600_000 }),
      line('turn_done', T + 3_000, { status: 'ok' }),
    ])
      turnEndStep(turns, one)
    expect(quietTurns(turns, T + 60_000)).toEqual([])
  })
})

// A wait for a time is the agent's own appointment, not a question to the
// person. On 2026-12-22 one that asked to be woken at 17:12 was drawn as
// waiting for Amir, and his "still going?" at 16:45 cancelled the wake.
describe('a wait for a time', () => {
  const until = T + 60 * 60_000

  it('is still woken at its time after the person says something in its lane', () => {
    const waits = fold([
      waiting(T, { for: 'time', what: 'leg A to finish', until }),
      line('person_answered', T + 30 * 60_000, { words: 'still going?', how: 'lane' }),
    ])
    expect(wakesDue(waits, until - 1)).toEqual([])
    expect(wakesDue(waits, until)[0]).toMatchObject({ by: 'time', wait: { until } })
    // And the count of unattended wakes starts again all the same.
    expect(pastUnattended(waits, TASK, 1)).toBe(false)
  })

  it('reads working, waiting until its time, never waiting for you — and for you once it is over', () => {
    const lines = [
      waiting(T, { for: 'time', what: 'leg A to finish', until }),
      line('person_answered', T + 30 * 60_000, { words: 'still going?', how: 'lane' }),
    ]
    const agent = (now: number): AgentSignal => ({
      source: 'run',
      provider: 'durable',
      sessionId: `${TASK}/agent`,
      alive: true,
      lastActivityAt: T,
      turn: 'idle',
      pendingPermissions: [],
      ...(waitingFrom(lines, now).has(TASK) ? { waiting: waitingFrom(lines, now).get(TASK) } : {}),
      consecutiveFailures: 0,
      exitCode: null,
    })
    const at = (now: number) =>
      deriveState({
        now,
        parked: false,
        git: null,
        unread: 'x',
        agents: [agent(now)],
        tests: 'unknown',
        shared: true,
      })
    const during = at(T + 40 * 60_000)
    expect(during).toMatchObject({ state: 'working', reason: 'waiting until 11:00 UTC' })
    expect(markOf(during)).toBe('working')
    const after = at(until)
    expect(after).toMatchObject({ state: 'blocked', reason: IDLE_REASON })
  })

  it('is not open once woken, and says its time where it is told', () => {
    const wait = waiting(T, { for: 'time', until })
    expect(waitingFrom([wait], T).get(TASK)).toEqual({ for: 'time', what: 'CI on my push', until })
    expect(waitingFrom([wait, line('agent_woken', until, { id: wait.detail.id })], T).size).toBe(0)
    expect(describeEvent(wait)).toBe('is waiting until 11:00 UTC, and is woken then')
  })

  it('a wait for anything else is still replaced by what the person said', () => {
    const waits = fold([
      waiting(T, { for: 'ci', until }),
      line('person_answered', T + 1_000, { words: 'never mind CI', how: 'lane' }),
    ])
    expect(wakesDue(waits, until)).toEqual([])
  })
})
