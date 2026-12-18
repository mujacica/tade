// The machine rail on the wire (`places.ts`, `place-rows.ts`): a body's
// `place`, a badge's count, every place bounded as it crosses, and the
// snapshot and its deltas carrying the rail whole.

import { describe, expect, it } from 'vitest'
import { applyDelta, deltaBetween } from '../src/delta.ts'
import { PLACES_MOST, placeRows } from '../src/place-rows.ts'
import { bodyPlace, HERE, inboxThere, type Place } from '../src/places.ts'
import { DeltaSchema, SnapshotSchema } from '../src/protocol.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { input, NOW, reach } from './fixtures.ts'

function place(over: Partial<Place> = {}): Place {
  return {
    id: 'ipax',
    name: 'ipax',
    kind: 'server',
    state: 'live',
    asOf: NOW,
    said: null,
    inbox: 1,
    rev: 3,
    verbs: ['park'],
    projects: [
      {
        name: 'shop',
        title: null,
        rev: 'p',
        can: ['add'],
        cannot: [],
        agents: [
          {
            task: 'shop/a',
            title: null,
            mark: 'needs-you',
            reason: 'asks',
            movedAt: NOW,
            rev: 'r',
            queued: false,
            parked: false,
            can: ['park'],
            cannot: [],
          },
        ],
      },
    ],
    ...over,
  }
}

const here: Place = {
  id: HERE,
  name: 'laptop',
  kind: 'this',
  state: 'live',
  asOf: null,
  said: null,
  inbox: 0,
  rev: null,
  verbs: ['park'],
  projects: [],
}

describe('a body’s place', () => {
  it('is this machine where a body names none, and is taken off the body', () => {
    expect(bodyPlace({ task: 'a/b' })).toEqual({ place: HERE, rest: { task: 'a/b' } })
    expect(bodyPlace({ task: 'a/b', place: 'ipax' })).toEqual({
      place: 'ipax',
      rest: { task: 'a/b' },
    })
    expect(bodyPlace(null)).toEqual({ place: HERE, rest: null })
    // Not a name: nothing a place could be called, so no place.
    expect(bodyPlace({ place: 7 }).place).toBe('')
  })
})

describe('a badge', () => {
  it('counts what asks and what failed, and is null where nothing was heard', () => {
    const projects = place().projects
    expect(inboxThere(true, projects)).toBe(1)
    expect(inboxThere(false, projects)).toBeNull()
    expect(inboxThere(true, [])).toBe(0)
  })
})

describe('the rail as it crosses', () => {
  it('bounds every word another place said, rather than refusing it', () => {
    const long = 'x'.repeat(5_000)
    const first = place().projects[0] as Place['projects'][number]
    const [row] = placeRows([
      place({
        name: long,
        said: long,
        verbs: ['park', 'Not A Verb', 'stop'],
        projects: [{ ...first, title: long }],
      }),
    ])
    expect(row?.name).toHaveLength(80)
    expect(row?.said).toHaveLength(300)
    expect(row?.verbs).toEqual(['park', 'stop'])
    expect(row?.projects[0]?.title).toHaveLength(300)
    expect(row?.asOf).toBe(new Date(NOW).toISOString())
  })

  it('crosses at most a rail’s worth of places', () => {
    const many = Array.from({ length: PLACES_MOST + 5 }, (_, i) => place({ id: `p${i}` }))
    expect(placeRows(many)).toHaveLength(PLACES_MOST)
  })

  it('is on the snapshot where the window hands it, and absent where it does not', () => {
    const with_ = snapshotOf(input({ reach: reach(), places: [here, place()] }), NOW)
    expect(SnapshotSchema.parse(with_).places?.map((one) => one.id)).toEqual([HERE, 'ipax'])
    const without = snapshotOf(input({ reach: reach() }), NOW)
    expect(without.places).toBeUndefined()
  })

  it('moves in a delta whole, and applying it gives back the new rail', () => {
    const was = snapshotOf(input({ reach: reach(), places: [here, place()] }), NOW)
    const is = snapshotOf(
      input({ reach: reach(), places: [here, place({ inbox: 4, state: 'stale' })] }),
      NOW,
    )
    const delta = deltaBetween(was, { ...is, fresh: { ...is.fresh, rev: was.fresh.rev + 1 } })
    expect(delta).not.toBeNull()
    expect(DeltaSchema.parse(delta).places?.[1]).toMatchObject({ inbox: 4, state: 'stale' })
    if (delta === null) return
    expect(applyDelta(was, delta).places).toEqual(is.places)
    // Nothing on the rail moved: nothing about it is sent.
    const still = deltaBetween(was, { ...was, fresh: { ...was.fresh, rev: was.fresh.rev + 1 } })
    expect(still?.places).toBeUndefined()
  })
})
