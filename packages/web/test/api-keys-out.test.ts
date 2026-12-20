import { describe, expect, it } from 'vitest'
import { API_KEYS_MOST, apiKeysOut } from '../src/api-keys.ts'
import { applySnapshot, applyDelta as applyStoreDelta, emptyStore } from '../src/assets/store.js'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW, reach } from './fixtures.ts'

// API-key figures cross as short, cleaned words: no credential and no path in
// any field, and a changed reading replaces the whole small list on a delta.

const row = {
  id: 'openrouter',
  provider: 'OpenRouter',
  label: 'OpenRouter key from OPENROUTER_API_KEY',
  tokens: '100 tok',
  today: '~$1.24',
  week: '≈$3.80',
  reported: '$12.50',
  creditRemaining: '$46.00',
  limit: '$50.00',
  limitRemaining: '$20.00',
  problem: null,
}

describe('API-key rows as they cross', () => {
  it('takes a known key and a machine path out of every word', () => {
    const [clean] = apiKeysOut(
      [
        {
          ...row,
          label: `${row.label} sk-live-abcdef0123456789 /Users/amir/secret`,
          problem: 'bad sk-live-abcdef0123456789 at /Users/amir/secret',
        },
      ],
      ['sk-live-abcdef0123456789'],
    )
    expect(JSON.stringify(clean)).not.toContain('sk-live')
    expect(JSON.stringify(clean)).not.toContain('/Users/amir')
    expect(clean?.label).toContain('OPENROUTER_API_KEY')
    expect(clean?.today).toBe('~$1.24')
  })

  it('bounds the list and every line', () => {
    const out = apiKeysOut(
      Array.from({ length: API_KEYS_MOST + 3 }, (_, n) => ({
        ...row,
        id: `key-${n}`,
        label: `line\n${'w'.repeat(500)}`,
      })),
      [],
    )
    expect(out).toHaveLength(API_KEYS_MOST)
    for (const one of out) {
      expect(one.label).not.toContain('\n')
      expect(one.label.length).toBeLessThanOrEqual(180)
    }
  })

  it('goes out on a snapshot and moves whole on a delta, in the server and the page', () => {
    const before = snapshotOf(input({ reach: reach() }), NOW)
    expect(before.apiKeys).toBeUndefined()
    const after = snapshotOf(input({ reach: reach(), apiKeys: [row] }), NOW)
    expect(SnapshotSchema.parse(after).apiKeys).toEqual([row])
    const delta = deltaBetween(before, after)
    expect(delta?.apiKeys).toEqual([row])
    expect(DeltaSchema.parse(delta).apiKeys).toEqual([row])
    expect(applyDelta(before, delta as NonNullable<typeof delta>).apiKeys).toEqual([row])
    expect(deltaBetween(after, after)).toBeNull()

    const store = emptyStore()
    expect(applySnapshot(store, before)).toBeNull()
    expect(applyStoreDelta(store, delta as NonNullable<typeof delta>)).toBeNull()
    expect(store.apiKeys).toEqual([row])
    expect(applySnapshot(store, after)).toBeNull()
    expect(store.apiKeys).toEqual([row])

    const cleared = deltaBetween(after, before)
    expect(cleared?.apiKeys).toBeNull()
    expect(DeltaSchema.parse(cleared).apiKeys).toBeNull()
    expect(applyDelta(after, cleared as NonNullable<typeof cleared>)).toEqual(before)
    expect(applyStoreDelta(store, cleared as NonNullable<typeof cleared>)).toBeNull()
    expect(store.apiKeys).toEqual([])
  })
})
