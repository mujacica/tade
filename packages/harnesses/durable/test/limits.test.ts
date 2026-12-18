import { describe, expect, it } from 'vitest'
import { limitsOf } from '../src/limits.ts'

// A Claude Code plan's windows, read off the answer pi-claude-code hands back: its rate-limit
// diagnostic, shaped as Claude Code's `rate_limit_event` says it.

function answer(unifiedWindows: unknown): unknown {
  return {
    role: 'assistant',
    diagnostics: [
      { type: 'claude-code.turn-relay', timestamp: 1, details: {} },
      {
        type: 'claude-code.rate-limit',
        timestamp: 1,
        details: { status: 'allowed', unifiedWindows },
      },
    ],
  }
}

describe('a plan read off an answer', () => {
  it('is each window in percent, by its length, shortest first, reset in milliseconds', () => {
    const limits = limitsOf(
      answer({
        seven_day: { utilization: 0.25, resetsAt: 1_798_005_600, status: 'allowed' },
        five_hour: { utilization: 0.5, resetsAt: 1_797_460_000, status: 'allowed' },
      }),
      42,
    )
    expect(limits).toEqual({
      at: 42,
      windows: [
        { minutes: 300, used: 50, resetsAt: 1_797_460_000_000 },
        { minutes: 10_080, used: 25, resetsAt: 1_798_005_600_000 },
      ],
    })
  })

  it('keeps the tighter of two windows of one length', () => {
    const limits = limitsOf(
      answer({
        seven_day: { utilization: 0.25, resetsAt: 10 },
        seven_day_opus: { utilization: 0.75, resetsAt: 10 },
      }),
      1,
    )
    expect(limits?.windows).toEqual([{ minutes: 10_080, used: 75, resetsAt: 10_000 }])
  })

  it('says a window it cannot place as length nought, which is "not said"', () => {
    expect(limitsOf(answer({ monthly: { utilization: 0.125 } }), 1)?.windows).toEqual([
      { minutes: 0, used: 12.5, resetsAt: 0 },
    ])
  })

  it('is nothing for an answer that carried no reading, or a reading of nothing', () => {
    expect(limitsOf({ role: 'assistant', diagnostics: [] }, 1)).toBeNull()
    expect(limitsOf({ role: 'assistant' }, 1)).toBeNull()
    expect(limitsOf(answer({ five_hour: { status: 'allowed' } }), 1)).toBeNull()
    expect(limitsOf(null, 1)).toBeNull()
  })
})
