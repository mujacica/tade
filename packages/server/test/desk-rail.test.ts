import { describe, expect, it } from 'vitest'
import {
  answerOf,
  bodyOf,
  elsewhere,
  HERE,
  monogram,
  pressesOf,
  projectsOf,
  type RailAgent,
  type RailPlace,
  standingOf,
  tilesOf,
} from '../src/desk/rail.js'

// The machine rail on the server's own page (R2): this server, then each of
// your own linked laptops, as `/v1/places` sends them. The words, the badges
// and the bodies a press on a laptop sends; the drawing is `rail-view.js`'s.

const agent = (task: string, over: Partial<RailAgent> = {}): RailAgent => ({
  task,
  title: null,
  mark: 'working',
  reason: 'working',
  movedAt: null,
  rev: `r-${task}`,
  queued: false,
  parked: false,
  can: ['park', 'stop'],
  cannot: [],
  ...over,
})

const here: RailPlace = {
  id: HERE,
  name: 'ipax',
  kind: 'this',
  state: 'live',
  asOf: null,
  said: null,
  inbox: null,
  rev: null,
  verbs: [],
  projects: [],
  talk: null,
}

const laptop = (over: Partial<RailPlace> = {}): RailPlace => ({
  id: 'a1b2c3d4e5f60708',
  name: 'Amirs-MacBook',
  kind: 'local',
  state: 'live',
  asOf: '2026-12-16T09:12:00.000Z',
  said: null,
  inbox: 2,
  rev: 40,
  verbs: ['park', 'stop'],
  projects: [
    {
      name: 'shop',
      title: 'Shop',
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [
        agent('shop/a'),
        agent('shop/b', { mark: 'needs-you' }),
        agent('shop/c', { mark: 'failed' }),
      ],
    },
    { name: 'empty', title: null, rev: null, can: [], cannot: [], agents: [] },
  ],
  talk: [],
  ...over,
})

describe('the desk’s machine rail', () => {
  it('draws this server first with the page’s own Inbox, and a laptop by what it reported', () => {
    const tiles = tilesOf([here, laptop()], HERE, 3)
    expect(tiles.map((one) => [one.mono, one.on, one.badge?.text])).toEqual([
      ['IP', true, '3'],
      ['AM', false, '2'],
    ])
    expect(tiles[1]?.label).toBe('Amirs-MacBook, up, 2 waiting')
    // Not counted is never drawn as nought.
    expect(tilesOf([laptop({ inbox: null })], HERE, 0)[0]?.badge).toBeNull()
    expect(tilesOf([laptop({ inbox: 120 })], HERE, 0)[0]?.badge).toEqual({ dot: true, text: '' })
  })

  it('says a laptop that went quiet is drawn from its last word, with when', () => {
    const asleep = laptop({ state: 'stale' })
    expect(tilesOf([asleep], HERE, 0, Date.parse('2026-12-16T10:00:00.000Z'))[0]?.label).toMatch(
      /^Amirs-MacBook, last heard .+, 2 waiting$/,
    )
    expect(standingOf(asleep)).toMatch(/^Asleep or away: drawn from what it said at /)
    expect(standingOf(laptop({ state: 'down', said: 'not linked now' }))).toBe('not linked now')
  })

  it('counts what needs you on every place but the one chosen, for the phone’s pill', () => {
    expect(elsewhere([here, laptop()], HERE, 3)).toBe(2)
    expect(elsewhere([here, laptop()], 'a1b2c3d4e5f60708', 3)).toBe(3)
  })

  it('lists what needs you first, and leaves out a project with nothing listed', () => {
    const [shop, ...rest] = projectsOf(laptop())
    expect(rest).toEqual([])
    expect(shop?.name).toBe('Shop')
    expect(shop?.agents.map((one) => one.task)).toEqual(['shop/b', 'shop/c', 'shop/a'])
  })

  it('offers only what the laptop said may be asked, and Stop with one more press', () => {
    expect(pressesOf(agent('x', { can: ['stop', 'merge'] }))).toEqual([
      { verb: 'stop', word: 'Stop', sure: true },
    ])
    expect(pressesOf(agent('x', { parked: true, can: ['park'] }))[0]?.word).toBe('Pick up again')
  })

  it('sends a press with the laptop’s own revisions and `place`, or nothing where it said none', () => {
    const one = laptop()
    const a = agent('shop/a')
    expect(bodyOf('park', one, a, 'k_12345678')).toEqual({
      place: 'a1b2c3d4e5f60708',
      task: 'shop/a',
      was: 'r-shop/a',
      key: 'k_12345678',
      rev: 40,
      parked: true,
    })
    expect(bodyOf('stop', one, a, 'k_12345678')).toMatchObject({ confirm: true })
    expect(bodyOf('park', laptop({ rev: null }), a, 'k')).toBeNull()
    expect(bodyOf('park', one, agent('x', { rev: null }), 'k')).toBeNull()
  })

  it('says what a press came to in the laptop’s own words', () => {
    expect(answerOf({ outcome: { did: true, rev: 'r2', said: 'parked' }, refused: null })).toEqual({
      ok: true,
      said: 'parked',
    })
    expect(answerOf({ outcome: null, refused: 'that task moved on' })).toEqual({
      ok: false,
      said: 'that task moved on',
    })
  })

  it('makes two letters of any name', () => {
    expect(monogram('studio-mac')).toBe('SM')
    expect(monogram('ipax')).toBe('IP')
    expect(monogram('')).toBe('?')
  })
})
