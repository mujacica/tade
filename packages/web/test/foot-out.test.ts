import { describe, expect, it } from 'vitest'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import { FOOT_MOST, FOOT_WORDS, footOut } from '../src/foot.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW, reach } from './fixtures.ts'

// What the extensions keep in the window's foot, as a page is sent it: Jev's
// reviews and their cost, the machine's share. An extension's own words, each
// cleaned of every key known here and every machine path before it crosses.

describe('the foot’s lines, as they cross', () => {
  it('takes out a key Tade knows and a machine path, and keeps the figures', () => {
    const [jev, resources] = footOut(
      [
        { extension: 'jev', text: 'jev 3/1 $0.12', tone: 'quiet' },
        {
          extension: 'resources',
          text: '12% · 840 MB · /Users/amir/secret sk-live-abcdef0123456789',
          tone: 'warning',
        },
      ],
      ['sk-live-abcdef0123456789'],
    )
    expect(jev).toEqual({ extension: 'jev', text: 'jev 3/1 $0.12', tone: 'quiet' })
    expect(resources?.text).not.toContain('sk-live')
    expect(resources?.text).not.toContain('/Users/amir')
    expect(resources?.text.startsWith('12% · 840 MB')).toBe(true)
    expect(resources?.tone).toBe('warning')
  })

  it('is a line each, and no more of them than the foot holds', () => {
    const many = Array.from({ length: FOOT_MOST + 5 }, (_, n) => ({
      extension: `x${n}`,
      text: `line\n${'w'.repeat(FOOT_WORDS * 2)}`,
      tone: 'quiet' as const,
    }))
    const out = footOut(many, [])
    expect(out).toHaveLength(FOOT_MOST)
    for (const one of out) {
      expect(one.text).not.toContain('\n')
      expect(one.text.length).toBeLessThanOrEqual(FOOT_WORDS)
    }
  })

  it('goes out on a snapshot, moves by a delta, and is none from a Tade that sends none', () => {
    const before = snapshotOf(input({ reach: reach() }), NOW)
    expect(before.foot).toBeUndefined()
    const foot = footOut([{ extension: 'jev', text: 'jev 2/0', tone: 'quiet' }], [])
    const after = snapshotOf(input({ reach: reach(), foot }), NOW)
    expect(SnapshotSchema.parse(after).foot).toEqual(foot)
    const delta = deltaBetween(before, after)
    expect(delta?.foot).toEqual(foot)
    expect(DeltaSchema.parse(delta).foot).toEqual(foot)
    expect(applyDelta(before, delta as NonNullable<typeof delta>).foot).toEqual(foot)
    expect(deltaBetween(after, after)).toBeNull()
  })
})
