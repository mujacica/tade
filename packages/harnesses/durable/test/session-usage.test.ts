import type { SessionUsage } from '@tade/harnesses-core'
import { describe, expect, it, vi } from 'vitest'
import { Agent } from '../src/agent.ts'

// The host's supervision-channel half of the live row: the same cumulative total
// the pane footer reads, sent as a snapshot rather than another turn delta.

const usage: SessionUsage = {
  input: 3_500_000,
  output: 6_100,
  cacheRead: 0,
  cacheWrite: 0,
  tokens: 3_506_100,
  usd: 0.05,
  usdExact: 0.05,
  usdEstimated: 0,
}

describe('session usage on the supervision channel', () => {
  it('sends the whole session total, not a delta to add to the journal', () => {
    const up = vi.fn()
    const saySession = (Agent.prototype as unknown as { saySession(): void }).saySession
    saySession.call({ sessionUsage: usage, up })
    expect(up).toHaveBeenCalledExactlyOnceWith({ type: 'session_usage', usage })
  })

  it('says nothing before the store has a usage document', () => {
    const up = vi.fn()
    const saySession = (Agent.prototype as unknown as { saySession(): void }).saySession
    saySession.call({ sessionUsage: null, up })
    expect(up).not.toHaveBeenCalled()
  })
})
