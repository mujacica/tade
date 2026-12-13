import { describe, expect, it } from 'vitest'
import { estimateFrom, estimateSays, type TaskCost, taskCostsFrom } from '../src/estimate.ts'
import type { TadeEvent } from '../src/events.ts'

let seq = 0
const at = (minute: number) => new Date(Date.UTC(2026, 11, 13, 10, minute)).toISOString()
function line(
  type: string,
  task: string,
  minute: number,
  detail: Record<string, unknown> = {},
): TadeEvent {
  return {
    seq: ++seq,
    ts: at(minute),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}

/** A call on Sonnet 5.5 at list: a million input tokens is $2.00. */
const usage = (task: string, minute: number, input: number, plan = false) =>
  line('usage', task, minute, {
    model: 'claude-sonnet-5-5',
    provider: 'anthropic',
    input,
    output: 0,
    priced: 'none',
    plan,
  })

describe('what a finished task came to', () => {
  it('reads each one’s kind, billed money, plan figure and time, newest first, and leaves out replays and the unfinished', () => {
    const costs = taskCostsFrom([
      line('task_created', 'p/a', 0),
      usage('p/a', 5, 500_000),
      line('task_done', 'p/a', 30),
      line('task_created', 'p/b', 0, { kind: 'research' }),
      usage('p/b', 3, 100_000, true),
      line('task_done', 'p/b', 10),
      line('task_created', 'p/replayed', 0, { replay: 'r1' }),
      line('task_done', 'p/replayed', 20),
      line('task_created', 'p/running', 0),
      usage('p/running', 1, 1_000_000),
    ])
    expect(costs.map((c) => c.task)).toEqual(['p/a', 'p/b'])
    expect(costs[0]).toMatchObject({ project: 'p', kind: 'change', ms: 30 * 60_000, onPlanUsd: 0 })
    expect(costs[0]?.usd).toBeCloseTo(1)
    expect(costs[1]).toMatchObject({ kind: 'research', usd: 0 })
    expect(costs[1]?.onPlanUsd).toBeCloseTo(0.2)
  })
})

describe('an estimate before a start', () => {
  const cost = (
    task: string,
    usd: number,
    minutes: number,
    onPlanUsd = 0,
    kind: TaskCost['kind'] = 'change',
  ): TaskCost => ({
    task,
    project: task.split('/')[0] ?? '',
    kind,
    usd,
    onPlanUsd,
    ms: minutes * 60_000,
    done: seq++,
  })

  it('is the design’s typical range, said as such, while nothing of its kind has finished', () => {
    const e = estimateFrom([cost('p/a', 1, 10)], { project: 'p', kind: 'research' })
    expect(e).toMatchObject({ basis: 'typical', from: 0, usd: { low: 0.2, high: 1.5 }, size: 'S' })
    expect(estimateSays(e)).toBe(
      'S · est. $0.20–$1.50 (no research task has finished yet: the typical range)',
    )
  })

  it('is the middle half of this project’s own where it has enough, and every project’s where it has not', () => {
    const costs = [
      cost('p/a', 0.4, 6),
      cost('p/b', 0.8, 10),
      cost('p/c', 1.2, 14),
      cost('p/d', 9, 80),
      cost('q/a', 3, 20),
      cost('q/b', 4, 30),
    ]
    const here = estimateFrom(costs, { project: 'p', kind: 'change' })
    expect(here).toMatchObject({ basis: 'project', from: 4, onPlanUsd: null })
    expect(here.usd?.low).toBeCloseTo(0.7)
    expect(here.usd?.high).toBeCloseTo(3.15)
    expect(here.size).toBe('M')
    expect(estimateSays(here)).toBe(
      'M · est. $0.70–$3.15 · 9–31 min (from the last 4 change tasks in p)',
    )
    const there = estimateFrom(costs, { project: 'q', kind: 'change' })
    expect(there).toMatchObject({ basis: 'kind', from: 6 })
  })

  it('keeps a plan’s list-price figure apart from billed money, and says cost — where neither was recorded', () => {
    const plan = [cost('p/a', 0, 5, 2), cost('p/b', 0, 5, 4), cost('p/c', 0, 5, 6)]
    const e = estimateFrom(plan, { project: 'p', kind: 'change' })
    expect(e.usd).toBeNull()
    expect(e.onPlanUsd).toEqual({ low: 3, high: 5 })
    expect(e.size).toBe('L')
    expect(estimateSays(e)).toContain('$3.00–$5.00 at list on a plan')
    const none = estimateFrom([cost('p/a', 0, 1), cost('p/b', 0, 1), cost('p/c', 0, 1)], {
      project: 'p',
      kind: 'change',
    })
    expect(estimateSays(none)).toMatch(/^S · cost — · 1 min/)
  })
})
