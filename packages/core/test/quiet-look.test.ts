import { describe, expect, it } from 'vitest'
import {
  describeLook,
  lookCount,
  quietLook,
  quietSaid,
  type Watched,
  type WatchLook,
} from '../src/watch-looks.ts'

// A look that says what the one before it said is counted, not written
// (`quietLook`): what it may skip, and that skipping never loses a look.

const look = (over: Partial<WatchLook> = {}): WatchLook => ({
  at: 0,
  found: 0,
  fresh: 0,
  left: 0,
  problem: null,
  trouble: null,
  until: null,
  said: null,
  ...over,
})
const watched = (last: WatchLook | undefined, since: string | null = 'c'): Watched => ({
  since,
  seen: new Set(),
  looks: last ? [last] : [],
  findings: [],
})
const empty = { found: 0, fresh: [], left: 0, sinceSame: true } as const

describe('quietLook', () => {
  it('skips a look that found nothing after a look that found nothing, cursor still', () => {
    expect(quietLook(empty, watched(look()))).toBe(true)
    expect(
      quietLook({ ...empty, sinceSame: undefined, since: 'c' } as never, watched(look())),
    ).toBe(true)
  })

  it('writes a look that is news about the watch', () => {
    // The first look, one after trouble, a machine, or a finding.
    expect(quietLook(empty, watched(undefined))).toBe(false)
    expect(quietLook(empty, watched(look({ problem: 'down' })))).toBe(false)
    expect(quietLook(empty, watched(look({ on: 'ipax' })))).toBe(false)
    expect(quietLook(empty, watched(look({ found: 2 })))).toBe(false)
    // One that found something, read a delivery, moved its cursor or said otherwise.
    expect(quietLook({ ...empty, found: 1 }, watched(look()))).toBe(false)
    expect(quietLook({ ...empty, read: ['slack:1'] }, watched(look()))).toBe(false)
    expect(quietLook({ found: 0, fresh: [], left: 0, since: 'd' }, watched(look()))).toBe(false)
    expect(quietLook({ ...empty, said: 'nothing pushed yet' }, watched(look()))).toBe(false)
    expect(quietLook(empty, watched(look({ said: 'nothing pushed yet' })))).toBe(false)
  })

  it('counts looks by what each stands for, never the lines', () => {
    expect(lookCount([look({ times: 5 }), look(), look({ times: 0 })])).toBe(7)
    expect(describeLook(look({ times: 4 }))).toBe('found nothing (4 looks)')
    expect(quietSaid(undefined)).toEqual({})
    expect(quietSaid({ n: 2, at: 0 })).toEqual({ quiet: 2, quietTo: '1970-01-01T00:00:00.000Z' })
  })
})
