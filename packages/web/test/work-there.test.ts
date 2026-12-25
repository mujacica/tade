import { afterEach, describe, expect, it } from 'vitest'
import {
  HERE,
  type Place,
  type PlaceReadAsk,
  type PlaceReaded,
  type PlaceSource,
} from '../src/places.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// An agent of another place on the rail (`?m=<place>`): its work is read
// there, by the same route's query, and answered with the JSON that route
// answers — or with a page with nothing in it that says why, never an empty
// page that reads as an agent who said nothing (`readThere`, `server.ts`).

afterEach(closeAll)

function tile(id: string): Place {
  return {
    id,
    name: id,
    kind: id === HERE ? 'this' : 'server',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 0,
    rev: 1,
    verbs: [],
    projects: [],
  }
}

/** A rail with one other place, `ipax`, whose reads answer as the test says. */
function rail(read: (ask: PlaceReadAsk) => Promise<PlaceReaded>) {
  const asked: { place: string; ask: PlaceReadAsk }[] = []
  const places: PlaceSource = {
    name: 'scripted',
    capabilities: { acts: false, reads: true, why: {} },
    places: () => [tile(HERE), tile('ipax')],
    act: () => Promise.reject(new Error('nothing is acted here')),
    read: (place: string, one: PlaceReadAsk) => {
      asked.push({ place, ask: one })
      return read(one)
    },
  } as PlaceSource
  return { places, asked }
}

const WORK = '/api/agent/shop/refunds/work'

describe('an agent’s work at another place', () => {
  it('is read there, by the same query less the place, and answered as it came', async () => {
    const { places, asked } = rail(async () => ({ kind: 'read', body: '{"there":true}' }))
    const one = await start({}, { owned: { places } })
    const { cookie } = await pair(one)
    const got = await ask(one, `${WORK}?m=ipax&record=R`, { headers: { cookie } })
    expect(got.status).toBe(200)
    expect(JSON.parse(got.text)).toEqual({ there: true })
    expect(asked).toEqual([
      { place: 'ipax', ask: { name: 'work', task: 'shop/refunds', n: null, query: 'record=R' } },
    ])

    const piece = await ask(one, `${WORK}/at/7?m=ipax`, { headers: { cookie } })
    expect(piece.status).toBe(200)
    expect(asked.at(-1)?.ask).toMatchObject({ name: 'work text', n: 7 })
    await ask(one, `${WORK}/find?m=ipax&q=x`, { headers: { cookie } })
    expect(asked.at(-1)?.ask).toMatchObject({ name: 'work find', query: 'q=x' })
  })

  it('says why where the place answers nothing, and what it said', async () => {
    const { places } = rail(async () => ({ kind: 'not', said: 'ipax is not linked now' }))
    const one = await start({}, { owned: { places } })
    const { cookie } = await pair(one)
    const got = JSON.parse((await ask(one, `${WORK}?m=ipax`, { headers: { cookie } })).text)
    expect(got).toMatchObject({ why: 'off', said: 'ipax is not linked now', events: [] })
  })

  it('says a read that failed in words, to the page and to the journal', async () => {
    const { places } = rail(async () => {
      throw new Error('the socket closed')
    })
    const one = await start({}, { owned: { places } })
    const { cookie } = await pair(one)
    const got = JSON.parse((await ask(one, `${WORK}/find?m=ipax`, { headers: { cookie } })).text)
    expect(got.why).toBe('unread')
    expect(got.said).toContain('the socket closed')
    expect(JSON.stringify(one.told)).toContain('could not be asked for shop/refunds')
  })

  it('is refused for a place the rail does not list', async () => {
    const { places, asked } = rail(async () => ({ kind: 'read', body: '{}' }))
    const one = await start({}, { owned: { places } })
    const { cookie } = await pair(one)
    expect((await ask(one, `${WORK}?m=elsewhere`, { headers: { cookie } })).status).toBe(404)
    expect(asked).toEqual([])
  })
})
