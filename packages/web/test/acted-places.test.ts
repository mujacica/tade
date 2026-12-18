// A verb for another place on the machine rail (`acted.ts`'s `carryElsewhere`):
// carried to that place as it was sent less `place`, never run here, kept by
// its key like any act, and answered in that place's words.

import { describe, expect, it } from 'vitest'
import { type Acted, carryOut } from '../src/acted.ts'
import type { From, Outcome } from '../src/acting.ts'
import { HERE, type Place, type PlaceActed, type PlaceSource } from '../src/places.ts'
import { Receipts } from '../src/receipts.ts'
import { ACTS, type Route } from '../src/routes.ts'
import type { Surface } from '../src/surface.ts'
import { actingStub, homeFor } from './harness.ts'

const PARK: Route = ACTS.find((one) => one.verb === 'park') as Route

const SURFACE: Surface = {
  enabled: true,
  bind: 'loopback',
  port: 7654,
  trustedHosts: [],
  publicName: null,
  passkeyMs: 0,
  acting: true,
  talking: false,
  installing: false,
  keepsView: false,
  pushing: false,
  pushDetails: false,
}

/** A park on an agent at ipax: its target, `was` and revision are ipax's own. */
const THERE = {
  place: 'ipax',
  task: 'shop/refund',
  parked: true,
  was: 'r-there',
  key: 'abcdefgh12345678',
  rev: 900,
}

function tile(id: string, over: Partial<Place> = {}): Place {
  return {
    id,
    name: id,
    kind: id === HERE ? 'this' : 'server',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 0,
    rev: 900,
    verbs: ['park'],
    projects: [],
    ...over,
  }
}

/** A rail whose other place answers as the test says, and remembers what it was asked. */
function rail(answer: () => Promise<PlaceActed>) {
  const asked: { place: string; verb: string; body: Record<string, unknown>; from: From }[] = []
  const places: PlaceSource = {
    name: 'scripted',
    capabilities: { acts: true, why: {} },
    places: () => [tile(HERE), tile('ipax')],
    act(place, verb, body, from) {
      asked.push({ place, verb, body, from })
      return answer()
    },
  }
  return { places, asked }
}

const done = (said: string): Promise<PlaceActed> =>
  Promise.resolve({ kind: 'did', outcome: { did: true, rev: 'r2', said } })

async function context(over: Partial<Acted>, what: string): Promise<Acted> {
  const home = await homeFor(what)
  const receipts = new Receipts({ home, epoch: 'one' })
  await receipts.open()
  return {
    // Nothing here may be run on this machine: every verb of it throws.
    acting: actingStub({ unlocked: () => true }),
    receipts,
    surface: SURFACE,
    unlocked: true,
    rev: 4,
    origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
    device: '00112233445566aa',
    now: Date.parse('2026-12-16T09:00:00.000Z'),
    request: 'req-1',
    ...over,
  }
}

describe('a verb for another place', () => {
  it('is carried there as it was sent, less its place, and answered in its words', async () => {
    const { places, asked } = rail(() => done('ipax: set aside'))
    const answered = await carryOut(PARK, THERE, await context({ places }, 'places-carried'))
    expect(answered.refusal).toBeNull()
    expect(answered.body).toEqual({ did: true, rev: 'r2', said: 'ipax: set aside' })
    const { place: _place, ...sent } = THERE
    expect(asked).toEqual([
      {
        place: 'ipax',
        verb: 'park',
        body: sent,
        from: { how: 'remote', device: '00112233445566aa' },
      },
    ])
    // Its line names where it went, and the target is that place's own.
    expect(answered.did).toMatchObject({ tool: 'park', task: 'shop/refund', machine: 'ipax' })
  })

  it('never asks this machine’s own revision of a screen that is another place’s', async () => {
    // `rev: 900` is ipax's; this device's own projection is at 4.
    const { places } = rail(() => done('ok'))
    const answered = await carryOut(PARK, THERE, await context({ places }, 'places-rev'))
    expect(answered.refusal).toBeNull()
  })

  it('is carried once per key: a repeat is answered with what came of the first', async () => {
    const { places, asked } = rail(() => done('ipax: set aside'))
    const ctx = await context({ places }, 'places-again')
    await carryOut(PARK, THERE, ctx)
    const again = await carryOut(PARK, THERE, ctx)
    expect(again.body).toEqual({ did: true, rev: 'r2', said: 'ipax: set aside' })
    expect(asked).toHaveLength(1)
    // A place the rail does not list is no such place, whatever the key.
    const elsewhere = await carryOut(PARK, { ...THERE, place: 'lab' }, ctx)
    expect(elsewhere.refusal?.error).toBe('no_such')
  })

  it('says not done in the place’s words, never as a yes', async () => {
    const { places } = rail(async () => ({ kind: 'not', said: 'ipax: that task moved on' }))
    const answered = await carryOut(PARK, THERE, await context({ places }, 'places-not'))
    expect(answered.body).toEqual({ did: false, rev: '', said: 'ipax: that task moved on' })
  })

  it('is unsure where the place may have done it, and that key is never carried again', async () => {
    const { places, asked } = rail(async () => ({ kind: 'unsure', said: 'no answer in time' }))
    const ctx = await context({ places }, 'places-unsure')
    expect((await carryOut(PARK, THERE, ctx)).refusal?.error).toBe('unsure')
    expect((await carryOut(PARK, THERE, ctx)).refusal?.error).toBe('unsure')
    expect(asked).toHaveLength(1)
  })

  it('is no such place where the rail does not list it, or there is no rail', async () => {
    const { places, asked } = rail(() => done('ok'))
    const nowhere = await carryOut(
      PARK,
      { ...THERE, place: 'nowhere' },
      await context({ places }, 'places-nowhere'),
    )
    expect(nowhere.refusal?.error).toBe('no_such')
    const norail = await carryOut(PARK, THERE, await context({}, 'places-none'))
    expect(norail.refusal?.error).toBe('no_such')
    expect(asked).toEqual([])
  })

  it('is refused with acting off before anything is carried', async () => {
    const { places, asked } = rail(() => done('ok'))
    const answered = await carryOut(
      PARK,
      THERE,
      await context({ places, unlocked: false }, 'places-locked'),
    )
    expect(answered.refusal?.error).toBe('locked')
    expect(asked).toEqual([])
  })

  it('is a malformed body where what it carries is not the verb’s', async () => {
    const { places, asked } = rail(() => done('ok'))
    const answered = await carryOut(
      PARK,
      { ...THERE, extra: 1 },
      await context({ places }, 'places-malformed'),
    )
    expect(answered.refusal?.error).toBe('malformed')
    expect(asked).toEqual([])
  })

  it('is this machine’s own where the body names this place, as one naming none', async () => {
    const calls: unknown[] = []
    const acting = actingStub({
      unlocked: () => true,
      park: async (call): Promise<Outcome> => {
        calls.push(call)
        return { did: true, rev: 'p1', said: 'set aside' }
      },
    })
    const { places, asked } = rail(() => done('ok'))
    const here = { ...THERE, place: HERE, task: 'tade/fix', rev: 4 }
    const answered = await carryOut(PARK, here, await context({ places, acting }, 'places-here'))
    expect(answered.body).toEqual({ did: true, rev: 'p1', said: 'set aside' })
    expect(calls).toHaveLength(1)
    expect(asked).toEqual([])
  })
})
