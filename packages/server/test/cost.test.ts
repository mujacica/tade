import type { TadeEvent } from '@tade/core/events'
import { describe, expect, it } from 'vitest'
import { costReport, costSays } from '../src/cost.ts'

let seq = 0
const T0 = Date.parse('2026-12-13T10:00:00Z')
function line(
  type: string,
  task: string,
  minute: number,
  detail: Record<string, unknown> = {},
): TadeEvent {
  return {
    seq: ++seq,
    ts: new Date(T0 + minute * 60_000).toISOString(),
    type,
    urgency: 'routine',
    task,
    lane: null,
    run: null,
    detail,
  } as TadeEvent
}
const call = (task: string, minute: number, prefix: string, d: Record<string, number>) =>
  line('usage', task, minute, {
    model: 'claude-sonnet-5-5',
    provider: 'anthropic',
    priced: 'none',
    prefix,
    output: 10,
    cacheWrite: 0,
    cacheRead: 0,
    ...d,
  })

describe('what a server’s work is costing', () => {
  it('lists the tasks whose cache held worst, the caps against what finished, and each kind’s estimate', () => {
    const events = [
      line('task_created', 'pay/good', 0),
      call('pay/good', 0, 'a', { input: 100, cacheWrite: 5_000 }),
      call('pay/good', 1, 'a', { input: 100, cacheRead: 5_000 }),
      line('task_done', 'pay/good', 2),
      line('task_created', 'pay/bad', 0),
      call('pay/bad', 0, 'b', { input: 5_000 }),
      call('pay/bad', 1, 'b', { input: 5_000 }),
      line('task_done', 'pay/bad', 2),
    ]
    const report = costReport(events)
    expect(report.cache.map((one) => one.task)).toEqual(['pay/bad', 'pay/good'])
    expect(report.caps).toMatchObject({ tasks: 2, pastCalls: { tasks: 0 } })
    expect(report.estimates).toEqual([
      {
        project: 'pay',
        kind: 'change',
        says: expect.stringContaining('no change task has finished yet'),
      },
    ])
    const said = costSays(report).join('\n')
    expect(said).toContain('pay/bad: 2 calls, 0% read from cache · 1 miss behind the same prefix')
    expect(said).toContain('2 finished tasks with calls on record, 0 of them landed.')
  })
})
