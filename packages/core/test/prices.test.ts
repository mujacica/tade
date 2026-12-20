import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { estimateUsd, PRICES_TAKEN, priceFor } from '../src/prices.ts'
import { spendFrom } from '../src/spend.ts'

// The rows added on 2026-12-20 for the models agents run now or are about to,
// and which of two prices wins where a router said what it charged.

let seq = 0
function usage(detail: Record<string, unknown>): TadeEvent {
  return {
    seq: ++seq,
    ts: '2026-12-20T17:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task: 'tade/a',
    lane: null,
    run: 'tade/a/agent',
    detail,
  }
}

// A Mistral 5 Flash turn shaped like the ones in the journal: mostly cache reads.
const TURN = { input: 1_000_000, output: 100_000, cacheRead: 10_000_000, cacheWrite: 0 }

describe('the rows read on 2026-12-20', () => {
  it('is dated the day they were read', () => {
    expect(PRICES_TAKEN).toBe('2026-12-20')
  })

  it('prices a Mistral 5 Flash run at Mistral’s own rates', () => {
    expect(priceFor('mistral-5-flash')).toEqual({
      input: 0.21,
      output: 0.6,
      cacheRead: 0.025,
      cacheWrite: 0.21,
    })
    // Through OpenRouter the name comes with a router's path in front.
    const spend = spendFrom([
      usage({
        model: 'mistral-5-flash',
        modelId: 'openrouter/mistralai/mistral-5-flash',
        provider: 'openrouter',
        ...TURN,
        tokens: 11_100_000,
        usd: 0,
        priced: 'none',
        plan: false,
      }),
    ])
    // 1M × $0.21 + 0.1M × $0.60 + 10M × $0.025 = $0.52.
    expect(spend.total.usdListed).toBeCloseTo(0.52, 10)
    expect(spend.total.tokensUnpriced).toBe(0)
  })

  it('has a row for each model the cost-to-performance research recommends', () => {
    for (const model of [
      'gpt-6.3-astra',
      'gpt-6.2-sol',
      'gpt-6.1-terra',
      'gpt-6-luna',
      'mistral-5-flash',
      'mistral-5-nano',
      'muse-ember-1.1',
      'deepseek-v4.1-flash-1214',
      'qwen4-max',
      'qwen4-35b-a3b',
      'kimi-k3.1-pro',
      'glm-5.4',
      'intellect-4',
      'minimax-m4',
    ]) {
      expect(priceFor(model), model).not.toBeNull()
    }
  })

  it('leaves a GPT-6 prompt past 272,000 tokens unpriced rather than at the short rate', () => {
    const sol = priceFor('gpt-6.2-sol')
    expect(sol).toMatchObject({ input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 })
    if (!sol) throw new Error('no row for gpt-6.2-sol')
    expect(estimateUsd({ input: 272_000, output: 0, cacheRead: 0, cacheWrite: 0 }, sol)).toBe(0.544)
    expect(estimateUsd({ input: 200_000, output: 0, cacheRead: 72_001, cacheWrite: 0 }, sol)).toBe(
      null,
    )
  })
})

describe('a router’s own bill', () => {
  it('wins over the table where OpenRouter said what it charged', () => {
    // OpenRouter sold this turn for less than Mistral’s list price: its figure is the money.
    const charged = 0.2208
    const spend = spendFrom([
      usage({
        model: 'mistral-5-flash',
        modelId: 'openrouter/mistralai/mistral-5-flash',
        provider: 'openrouter',
        ...TURN,
        tokens: 11_100_000,
        usd: charged,
        priced: 'exact',
        plan: false,
        harness: 'durable',
      }),
    ])
    expect(spend.total.usd).toBe(charged)
    expect(spend.total.usdExact).toBe(charged)
    expect(spend.total.usdListed).toBe(0)
  })
})
