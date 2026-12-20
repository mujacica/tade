import { describe, expect, it } from 'vitest'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW, reach } from './fixtures.ts'

describe('a reload owed by the window', () => {
  it('rides on the device projection and clears when the new Tade answers', () => {
    const owed = snapshotOf(input({ reach: reach(), reloadOwed: true }), NOW)
    expect(owed.you.reloadOwed).toBe(true)
    expect(() => SnapshotSchema.parse(owed)).not.toThrow()

    const clear = snapshotOf(input({ reach: reach(), reloadOwed: false }), NOW)
    expect(clear.you.reloadOwed).toBeUndefined()
    const delta = deltaBetween(owed, clear)
    expect(delta).not.toBeNull()
    if (delta === null) throw new Error('the reload-owed change made no delta')
    expect(() => DeltaSchema.parse(delta)).not.toThrow()
    expect(applyDelta(owed, delta).you).toEqual(clear.you)
  })
})
