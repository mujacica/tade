import { describe, expect, it } from 'vitest'
import { applySnapshot, applyDelta as applyStoreDelta, emptyStore } from '../src/assets/store.js'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import { MODELS_MOST, modelTokensOut } from '../src/model-tokens.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW } from './fixtures.ts'

// Tokens by model as they cross: most first, bounded with the rest counted, and
// no key or path in a name.

describe('tokens by model', () => {
  it('puts the most first, leaves out none used, and says one nobody recorded as that', () => {
    expect(
      modelTokensOut({ small: { tokens: 1 }, '': { tokens: 5 }, idle: { tokens: 0 } }, []),
    ).toEqual({
      rows: [
        { model: null, tokens: 5 },
        { model: 'small', tokens: 1 },
      ],
      others: null,
    })
  })

  it('counts the models past the most it sends', () => {
    const many = Object.fromEntries(
      Array.from({ length: MODELS_MOST + 2 }, (_, n) => [`m${n}`, { tokens: 100 - n }]),
    )
    const out = modelTokensOut(many, [])
    expect(out.rows).toHaveLength(MODELS_MOST)
    expect(out.others).toEqual({ models: 2, tokens: 100 - MODELS_MOST + 99 - MODELS_MOST })
  })

  it('takes a known key out of a name', () => {
    const key = 'sk-live-abcdef0123456789'
    const out = modelTokensOut({ [`local ${key}`]: { tokens: 1 } }, [key])
    expect(JSON.stringify(out)).not.toContain(key)
  })

  it('goes out on a snapshot and moves whole on a delta, in the server and the page', () => {
    const at = (tokens: number) => ({ rows: [{ model: 'large', tokens }], others: null })
    const none = snapshotOf(input(), NOW)
    const before = SnapshotSchema.parse(snapshotOf(input({ models: at(1) }), NOW))
    const after = snapshotOf(input({ models: at(2) }), NOW)
    expect(none.models).toBeUndefined()
    const delta = DeltaSchema.parse(deltaBetween(before, after))
    expect(delta.models).toEqual(at(2))
    expect(applyDelta(before, delta).models).toEqual(at(2))
    expect(applyDelta(after, { ...delta, models: undefined }).models).toEqual(at(2))
    expect(applyDelta(none, { ...delta, models: undefined }).models).toBeUndefined()
    const store = emptyStore()
    applySnapshot(store, before)
    applyStoreDelta(store, delta)
    expect(store.models).toEqual(at(2))
  })
})
