import { describe, expect, it } from 'vitest'
import { finishedFrom, ruleMet, turnsFrom, workedFrom } from '../src/done.ts'
import type { EventType, TadeEvent } from '../src/events.ts'
import { IDLE_REASON } from '../src/state.ts'

let seq = 0
function event(type: EventType, task: string, detail: Record<string, unknown> = {}): TadeEvent {
  seq++
  return {
    seq,
    ts: `2026-09-15T09:00:${String(seq).padStart(2, '0')}Z`,
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }
}

describe('when a task is finished', () => {
  it('is what the journal last said, and who said it', () => {
    const finished = finishedFrom([
      event('task_done', 'app/refunds', { by: 'agent', summary: 'Charges once.' }),
      event('turn_done', 'app/search'),
      event('task_done', 'app/refunds', { by: 'you' }),
    ])
    expect([...finished.keys()]).toEqual(['app/refunds'])
    expect(finished.get('app/refunds')).toMatchObject({ by: 'you', summary: '' })
  })

  it('counts an agent as having worked only once it ends a turn after it started', () => {
    expect(
      workedFrom([
        event('run_started', 'app/refunds'),
        event('turn_done', 'app/refunds'),
        event('turn_done', 'app/search'),
        // Started again: nothing done in this run yet.
        event('run_started', 'app/search'),
      ]),
    ).toEqual(new Set(['app/refunds']))
  })

  it('reads whether each run is mid-turn, by run, out of its turn lines', () => {
    const of = (type: EventType, run: string) => ({ ...event(type, 'app/refunds'), run })
    expect(
      turnsFrom([
        of('run_started', 'app/refunds/agent'),
        of('turn_started', 'app/refunds/agent'),
        of('turn_done', 'app/refunds/agent'),
        of('turn_started', 'app/search/agent'),
        of('turn_done', 'app/old/agent'),
        // Started again and has said nothing since: not idle, unknown.
        of('run_started', 'app/old/agent'),
        // A line with no run says nothing about any run.
        event('turn_started', 'app/refunds'),
      ]),
    ).toEqual(
      new Map([
        ['app/refunds/agent', 'idle'],
        ['app/search/agent', 'running'],
      ]),
    )
  })

  it('meets its own rule only on evidence of that rule', () => {
    const idle = {
      state: 'blocked' as const,
      reason: IDLE_REASON,
      workspace: 'checkout' as const,
      worked: true,
      turning: false,
    }
    expect(ruleMet('idle', idle)).toBe(true)
    // Opened and waiting, having done nothing: not a job finished.
    expect(ruleMet('idle', { ...idle, worked: false })).toBe(false)
    // Stopped for an approval is a question, not a turn that ended.
    expect(ruleMet('idle', { ...idle, reason: 'wants approval: bash' })).toBe(false)

    const review = { ...idle, state: 'review' as const, workspace: 'worktree' as const }
    expect(ruleMet('committed', review)).toBe(true)
    expect(ruleMet('committed', { ...review, workspace: 'checkout' })).toBe(false)
    expect(ruleMet('merged', review)).toBe(false)
    expect(ruleMet('merged', { ...review, state: 'merged' })).toBe(true)
    // A branch that reads merged under an agent still at work waits for its turn to end.
    expect(ruleMet('merged', { ...review, state: 'merged', turning: true })).toBe(false)
    // Nothing Tade sees can say these: they are said.
    expect(ruleMet('said', review)).toBe(false)
    expect(ruleMet('manual', { ...review, state: 'merged' })).toBe(false)
  })
})
