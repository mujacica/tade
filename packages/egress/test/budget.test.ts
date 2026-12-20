import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  budgetFor,
  dayStart,
  monthStart,
  refusalBody,
  refusedLine,
  spentIn,
} from '../src/budget.ts'
import { Ledger } from '../src/ledger.ts'

let seq = 0
function usage(over: {
  task?: string
  for?: string | null
  ts?: string
  detail?: Record<string, unknown>
}): TadeEvent {
  return {
    seq: ++seq,
    ts: over.ts ?? '2026-12-09T10:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task: over.task ?? 'tade/a',
    lane: null,
    run: null,
    for: over.for ?? null,
    // A million input tokens of Sonnet 5.5 at list is $2.
    detail: {
      model: 'claude-sonnet-5-5',
      input: 1_000_000,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      priced: 'none',
      plan: false,
      provider: 'anthropic',
      ...over.detail,
    },
  }
}

function turn(
  type: 'turn_started' | 'turn_done',
  ts: string,
  run: string | null = 'r_1',
): TadeEvent {
  return {
    seq: ++seq,
    ts,
    type,
    urgency: 'routine',
    task: 'tade/a',
    lane: null,
    run,
    for: null,
    detail: {},
  }
}

const NOW = Date.parse('2026-12-09T12:00:00Z')
const LIMITS = { taskUsd: 10, personDayUsd: 40, orgMonthUsd: 600 }

describe('the budget', () => {
  it('prices the proxy’s rows at list, as spendFrom does', () => {
    expect(spentIn([usage({}), usage({})])).toEqual({ usd: 4, unpriced: 0 })
  })

  it('counts the provider’s own figure only where nothing here has a rate, and says what neither could price', () => {
    const deepseek = usage({
      detail: { model: 'deepseek-v4', modelId: 'deepseek/deepseek-v4', providerUsd: 0.5 },
    })
    const mystery = usage({ detail: { model: 'mystery-1' } })
    const sonnetWithCost = usage({ detail: { providerUsd: 99 } })
    expect(spentIn([deepseek, mystery, sonnetWithCost])).toEqual({ usd: 2.5, unpriced: 1 })
  })

  it('prices a response-cache hit, every counter zero, at nothing', () => {
    expect(
      spentIn([usage({ detail: { input: 0, providerUsd: 0, responseCached: true } })]),
    ).toEqual({ usd: 0, unpriced: 0 })
  })

  it('lets a task under every ceiling go on', () => {
    expect(budgetFor([usage({})], { task: 'tade/a', person: 'u_1' }, NOW, LIMITS)).toEqual({
      ok: true,
    })
  })

  it('refuses a task past its own ceiling, whoever else has spent what', () => {
    const rows = Array.from({ length: 5 }, () => usage({}))
    const answer = budgetFor(rows, { task: 'tade/a', person: 'u_1' }, NOW, LIMITS)
    expect(answer).toMatchObject({ ok: false, level: 'task', spentUsd: 10, limitUsd: 10 })
    expect(budgetFor(rows, { task: 'tade/b', person: 'u_1' }, NOW, LIMITS)).toEqual({ ok: true })
  })

  it('holds one open turn to its own ceiling, and counts no earlier turn', () => {
    const limits = { ...LIMITS, turnUsd: 3 }
    const rows = [
      turn('turn_started', '2026-12-09T08:00:00.000Z'),
      usage({ ts: '2026-12-09T08:30:00.000Z' }),
      turn('turn_done', '2026-12-09T09:00:00.000Z'),
      turn('turn_started', '2026-12-09T10:00:00.000Z'),
      usage({ ts: '2026-12-09T10:30:00.000Z' }),
    ]
    // The earlier $2 is the task's, not this turn's: one $2 row is under $3.
    expect(budgetFor(rows, { task: 'tade/a', person: null }, NOW, limits)).toEqual({ ok: true })
    const spent = [
      ...rows,
      // pi says turn_started again when its socket reconnects: one turn,
      // whose first beginning still bounds the fold.
      turn('turn_started', '2026-12-09T10:45:00.000Z'),
      usage({ ts: '2026-12-09T11:00:00.000Z' }),
    ]
    expect(budgetFor(spent, { task: 'tade/a', person: null }, NOW, limits)).toMatchObject({
      ok: false,
      level: 'turn',
      spentUsd: 4,
      limitUsd: 3,
    })
    // Once the turn ends there is no open turn to hold, rather than last
    // turn's spend carrying into the next call.
    const ended = [...spent, turn('turn_done', '2026-12-09T11:30:00.000Z')]
    expect(budgetFor(ended, { task: 'tade/a', person: null }, NOW, limits)).toEqual({ ok: true })
  })

  it('does not invent a turn where the journal records none, and never charges a plan', () => {
    const limits = { taskUsd: 1_000, personDayUsd: 1_000, orgMonthUsd: 1_000, turnUsd: 1 }
    expect(budgetFor([usage({})], { task: 'tade/a', person: null }, NOW, limits)).toEqual({
      ok: true,
    })
    const plan = usage({
      ts: '2026-12-09T10:30:00.000Z',
      detail: { model: 'mystery-1', plan: true, providerUsd: 99 },
    })
    const rows = [turn('turn_started', '2026-12-09T10:00:00.000Z'), plan]
    expect(budgetFor(rows, { task: 'tade/a', person: null }, NOW, limits)).toEqual({ ok: true })
  })

  it('says ≥ when the turn’s figure has an unpriced call in it', () => {
    const rows = [
      turn('turn_started', '2026-12-09T10:00:00.000Z'),
      usage({ ts: '2026-12-09T10:30:00.000Z' }),
      usage({ ts: '2026-12-09T10:31:00.000Z', detail: { model: 'mystery-1' } }),
    ]
    const answer = budgetFor(rows, { task: 'tade/a', person: null }, NOW, { ...LIMITS, turnUsd: 2 })
    expect(answer.ok === false && answer.level === 'turn' && answer.message).toMatch(
      /this turn's budget of \$2\.00 is spent \(≥\$2\.00\)/,
    )
  })

  it('refuses a person past their day, counting only today in UTC', () => {
    const today = Array.from({ length: 20 }, (_, i) => usage({ task: `tade/t${i}`, for: 'u_1' }))
    const yesterday = Array.from({ length: 20 }, (_, i) =>
      usage({ task: `tade/y${i}`, for: 'u_1', ts: '2026-12-08T23:59:00.000Z' }),
    )
    expect(budgetFor(today, { task: 'tade/new', person: 'u_1' }, NOW, LIMITS)).toMatchObject({
      ok: false,
      level: 'person',
    })
    expect(budgetFor(yesterday, { task: 'tade/new', person: 'u_1' }, NOW, LIMITS)).toEqual({
      ok: true,
    })
    expect(budgetFor(today, { task: 'tade/new', person: 'u_2' }, NOW, LIMITS)).toEqual({ ok: true })
  })

  it('refuses everybody past the month, counting only this month', () => {
    const rows = Array.from({ length: 300 }, (_, i) => usage({ task: `tade/m${i}`, for: `u_${i}` }))
    expect(budgetFor(rows, { task: 'tade/new', person: 'u_x' }, NOW, LIMITS)).toMatchObject({
      ok: false,
      level: 'org',
      limitUsd: 600,
    })
    expect(
      budgetFor(
        rows,
        { task: 'tade/new', person: 'u_x' },
        Date.parse('2027-01-01T00:00:01Z'),
        LIMITS,
      ),
    ).toEqual({ ok: true })
  })

  it('says ≥ where some of what was spent could not be priced', () => {
    const rows = [
      ...Array.from({ length: 5 }, () => usage({})),
      usage({ detail: { model: 'mystery-1' } }),
    ]
    const answer = budgetFor(rows, { task: 'tade/a', person: null }, NOW, LIMITS)
    expect(answer.ok === false && answer.message).toMatch(/\(≥\$10\.00\)/)
  })

  it('answers a refusal as a 400 invalid_request_error in the API’s own shape', () => {
    expect(JSON.parse(refusalBody('anthropic', 'spent'))).toEqual({
      type: 'error',
      error: { type: 'invalid_request_error', message: 'spent' },
    })
    expect(JSON.parse(refusalBody('openai', 'spent')).error).toMatchObject({
      type: 'invalid_request_error',
      message: 'spent',
    })
    const answer = budgetFor(
      Array.from({ length: 5 }, () => usage({})),
      { task: 'tade/a', person: 'u_1' },
      NOW,
      LIMITS,
    )
    if (answer.ok) throw new Error('expected a refusal')
    expect(refusedLine('tade/a', 'u_1', answer)).toEqual({
      type: 'egress_refused',
      task: 'tade/a',
      actor: 'agent:tade/a',
      for: 'u_1',
      detail: { why: 'budget', level: 'task', spentUsd: 10, limitUsd: 10 },
    })
  })

  it('keeps days and months in UTC', () => {
    expect(new Date(dayStart(Date.parse('2026-12-09T23:30:00-05:00'))).toISOString()).toBe(
      '2026-12-10T00:00:00.000Z',
    )
    expect(new Date(monthStart(NOW)).toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })
})

describe('a budget across two nodes', () => {
  // Each node's proxy folds its own journal; the master — which hears every
  // node's usage — hands each one what the others spent (`Ledger`). Without
  // it Bea could spend $40 a day on each node.
  const NOW = Date.parse('2026-12-09T15:00:00.000Z')
  const onA = (task: string) => usage({ task, for: 'u_bea', detail: { node: 'a' } })
  const onB = (task: string) => usage({ task, for: 'u_bea', detail: { node: 'b' } })
  // $2 a line: 18 lines on a is $36, 3 on b is $6.
  const a = Array.from({ length: 18 }, (_, i) => onA(`tade/a${i}`))
  const b = Array.from({ length: 3 }, (_, i) => onB(`tade/b${i}`))

  it('refuses on b what b alone would allow, once a and b together pass the person’s day', () => {
    const who = { task: 'tade/b0', person: 'u_bea' }
    // Alone, b has seen $6 of Bea's $40.
    expect(budgetFor(b, who, NOW).ok).toBe(true)
    const master = new Ledger()
    master.take([...a, ...b], NOW)
    const answer = budgetFor(b, who, NOW, undefined, master.elsewhere('b', NOW))
    expect(answer).toMatchObject({ ok: false, level: 'person', spentUsd: 42, limitUsd: 40 })
  })

  it('counts nothing twice: a node’s own lines are never in what it is handed', () => {
    const master = new Ledger()
    master.take([...a, ...b], NOW)
    expect(master.elsewhere('a', NOW).persons.u_bea?.usd).toBe(6)
    expect(master.elsewhere('b', NOW).persons.u_bea?.usd).toBe(36)
  })

  it('holds the month across nodes too', () => {
    const who = { task: 'tade/b0', person: null }
    const master = new Ledger()
    master.take([...a, ...b], NOW)
    const answer = budgetFor(
      b,
      who,
      NOW,
      { taskUsd: 10, personDayUsd: 40, orgMonthUsd: 40 },
      master.elsewhere('b', NOW),
    )
    expect(answer).toMatchObject({ ok: false, level: 'org', spentUsd: 42 })
  })
})
