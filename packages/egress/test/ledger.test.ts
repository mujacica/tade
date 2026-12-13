import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { elsewhereAt, Ledger } from '../src/ledger.ts'

const NOW = Date.parse('2026-12-13T15:00:00Z')

let seq = 0
function usage(over: { node?: string; for?: string | null; ts?: string; usd?: number }): TadeEvent {
  seq += 1
  return {
    seq,
    ts: over.ts ?? '2026-12-13T10:00:00Z',
    type: 'usage',
    urgency: 'trace',
    task: 'p/t',
    lane: null,
    run: null,
    actor: 'agent:p/t',
    for: over.for ?? null,
    detail: {
      ...(over.node ? { node: over.node } : {}),
      // A model nothing here prices: the provider's own word is what counts.
      model: 'unpriced/model',
      input: 1,
      output: 1,
      providerUsd: over.usd ?? 1,
    },
  } as unknown as TadeEvent
}

describe('Ledger', () => {
  it('hands each node what every other spent: a person today, and the month', () => {
    const ledger = new Ledger()
    ledger.take(
      [
        usage({ node: 'a', for: 'u_bea', usd: 30 }),
        usage({ node: 'b', for: 'u_bea', usd: 5 }),
        usage({ node: 'b', for: 'u_bea', usd: 7, ts: '2026-12-12T10:00:00Z' }),
        usage({ node: 'b', for: null, usd: 2 }),
        usage({ node: 'a', usd: 100, ts: '2026-11-30T10:00:00Z' }),
      ],
      NOW,
    )
    const forB = ledger.elsewhere('b', NOW)
    expect(forB.persons).toEqual({ u_bea: { usd: 30, unpriced: 0 } })
    expect(forB.org).toEqual({ usd: 30, unpriced: 0 })
    const forA = ledger.elsewhere('a', NOW)
    expect(forA.persons).toEqual({ u_bea: { usd: 5, unpriced: 0 } })
    expect(forA.org.usd).toBe(14)
  })

  it('takes each line once, however often it is handed it', () => {
    const ledger = new Ledger()
    const lines = [usage({ node: 'a', usd: 3 })]
    ledger.take(lines, NOW)
    ledger.take(lines, NOW)
    expect(ledger.elsewhere('b', NOW).org.usd).toBe(3)
    expect(ledger.cursor).toBe(lines[0]?.seq)
  })

  it('adds nothing for a day or a month it is not about', () => {
    const ledger = new Ledger()
    ledger.take([usage({ node: 'a', for: 'u_bea', usd: 9 })], NOW)
    const told = ledger.elsewhere('b', NOW)
    expect(elsewhereAt(told, 'u_bea', NOW).person.usd).toBe(9)
    expect(elsewhereAt(told, null, NOW).person.usd).toBe(0)
    const tomorrow = NOW + 24 * 60 * 60_000
    expect(elsewhereAt(told, 'u_bea', tomorrow).person.usd).toBe(0)
    expect(elsewhereAt(told, 'u_bea', tomorrow).org.usd).toBe(9)
    expect(elsewhereAt(told, 'u_bea', Date.parse('2027-01-01T00:00:00Z')).org.usd).toBe(0)
    expect(elsewhereAt(null, 'u_bea', NOW).org.usd).toBe(0)
  })
})
