// The machine rail's rules on the page (`assets/next/rail.js`): which place is
// chosen, what each tile says and counts, the pill's count of what needs you
// elsewhere, and the body a press carries to another place.

import { describe, expect, it } from 'vitest'
import {
  ALL_MACHINES,
  badgeSaid,
  badgesOf,
  bodyThere,
  chosenOf,
  edgeOf,
  elsewhereNeed,
  HERE,
  hashOf,
  inboxFace,
  MACHINE_TONE_COUNT,
  monogramOf,
  nthPlace,
  type PlaceRow,
  pillSaid,
  placePath,
  railShown,
  tilesOf,
} from '../src/assets/next/rail.js'
import { actsThere, pressesThere, pressThere, whereOn } from '../src/assets/next/rail-there.js'
import { machineTades, tadesOf } from '../src/assets/next/talks.js'

const NOW = Date.parse('2026-12-16T12:00:00Z')

function agent(task: string, mark: string, over: object = {}) {
  return {
    task,
    title: null,
    mark,
    reason: mark === 'needs-you' ? 'asks which branch' : 'working on it',
    movedAt: '2026-12-16T11:50:00.000Z',
    rev: `r-${task}`,
    queued: false,
    parked: false,
    can: ['park', 'stop'],
    cannot: [],
    ...over,
  }
}

function places(): PlaceRow[] {
  return [
    {
      id: HERE,
      name: 'MacBook',
      kind: 'this',
      state: 'live',
      asOf: null,
      said: null,
      inbox: 1,
      rev: null,
      verbs: ['park'],
      projects: [],
    },
    {
      id: 'ipax',
      name: 'ipax',
      kind: 'server',
      state: 'live',
      asOf: '2026-12-16T11:59:00.000Z',
      said: null,
      inbox: 4,
      rev: 41,
      verbs: ['park', 'stop'],
      projects: [
        {
          name: 'shop',
          title: 'Shop',
          rev: 'p',
          can: [],
          cannot: [],
          agents: [agent('shop/b', 'working'), agent('shop/a', 'needs-you')],
        },
      ],
    },
    {
      id: 'lab',
      name: 'lab',
      kind: 'server',
      state: 'stale',
      asOf: '2026-12-16T11:48:00.000Z',
      said: null,
      inbox: null,
      rev: 7,
      verbs: [],
      projects: [],
    },
  ]
}

describe('the machine rail', () => {
  it('is drawn only where there is more than one place', () => {
    expect(railShown(undefined)).toBe(false)
    expect(railShown([places()[0]])).toBe(false)
    expect(railShown(places())).toBe(true)
  })

  it('chooses the place the address names, and this machine for any other', () => {
    expect(chosenOf('?m=ipax', places())).toBe('ipax')
    expect(chosenOf('', places())).toBe(HERE)
    expect(chosenOf('?m=nowhere', places())).toBe(HERE)
    expect(chosenOf('?m=here', places())).toBe(HERE)
    expect(chosenOf('?m=ipax', undefined)).toBe(HERE)
    expect(placePath('ipax')).toBe('/?m=ipax')
    expect(placePath('ipax', { project: 'shop', task: 'shop/a' })).toBe(
      '/?m=ipax&v=agents&j=shop&t=shop/a',
    )
    expect(placePath(HERE)).toBe('/')
  })

  it('names a tile by two letters', () => {
    expect(monogramOf('MacBook')).toBe('MB')
    expect(monogramOf('ipax')).toBe('ip')
    expect(monogramOf('build-box')).toBe('BB')
    expect(monogramOf('')).toBe('?')
  })

  it('counts this machine by its own Inbox and another by what it said', () => {
    const tiles = tilesOf(places(), 'ipax', 3, NOW)
    expect(tiles.map((one) => [one.id, one.need, one.on])).toEqual([
      [HERE, 3, false],
      ['ipax', 4, true],
      ['lab', null, false],
    ])
    expect(tiles[2]?.said).toBe(
      'lab · reconnecting · last heard 12 min ago · cannot count what needs you · Tade Server',
    )
    expect(tiles[1]?.said).toBe('ipax · 1 running · 1 waiting · 4 need you · Tade Server')
  })

  it('says under each tile what is going on there, as the window’s rail does', () => {
    const tiles = tilesOf(places(), 'ipax', 0, NOW, [
      { mark: 'working' },
      { mark: 'working', stalled: true },
      { mark: 'queued' },
    ])
    expect(tiles[0]?.line).toBe('1 running · 1 failing · 1 queued · this machine')
    // Under the tile, one count, what matters most, in its own tone.
    expect([tiles[0]?.tip, tiles[0]?.tipTone]).toEqual(['1 failing', 'failing'])
    expect([tiles[1]?.tip, tiles[1]?.tipTone]).toEqual(['1 waiting', 'waiting'])
    // Never heard from: nothing, rather than idle about a machine nobody asked.
    expect([tiles[2]?.tip, tiles[2]?.status]).toEqual(['', null])
    expect(tilesOf(places(), HERE, 0, NOW)[0]?.tip).toBe('idle')
  })

  it('says what a place that stopped answering last said, after when, and quietly', () => {
    const [here, ipax] = places()
    const stale = { ...ipax!, state: 'stale' as const }
    const tiles = tilesOf([here, stale], HERE, 0, NOW)
    expect(tiles[1]?.line).toBe(
      'reconnecting · last heard 1 min ago · 1 running · 1 waiting · 4 need you · Tade Server',
    )
    expect([tiles[1]?.tip, tiles[1]?.tipTone]).toEqual(['1 waiting', null])
  })

  it('counts on the pill only what needs you elsewhere, and never a null as nought', () => {
    expect(elsewhereNeed(tilesOf(places(), 'ipax', 3, NOW))).toBe(3)
    expect(elsewhereNeed(tilesOf(places(), HERE, 3, NOW))).toBe(4)
  })

  it('says All machines on this machine’s Inbox, which already lists every machine', () => {
    const here = tilesOf(places(), HERE, 3, NOW)
    expect(pillSaid(here, true)).toMatchObject({
      name: ALL_MACHINES,
      n: 0,
      said: 'All machines: choose a machine',
    })
    // Off the Inbox it is the chosen machine, with what needs you on the others.
    expect(pillSaid(here, false)).toMatchObject({ name: 'MacBook', n: 4 })
    // Another machine's screen is that machine's, Inbox or not.
    expect(pillSaid(tilesOf(places(), 'ipax', 3, NOW), true)).toMatchObject({ name: 'ipax', n: 3 })
    expect(pillSaid([], true)).toBeNull()
  })

  it('draws a badge past 99 as a dot, and nothing at nought or unknown', () => {
    expect(badgeSaid(4)).toBe('4')
    expect(badgeSaid(120)).toBe('')
    expect(badgeSaid(0)).toBe('')
    expect(badgeSaid(null)).toBe('')
  })
})

describe('another place, chosen', () => {
  it('offers the presses its place said it may be asked, and no other', () => {
    expect(pressesThere(agent('x/y', 'idle', { can: ['merge'] }))).toEqual([])
    expect(
      pressesThere(agent('x/y', 'idle', { can: ['stop', 'park'] })).map((one) => one.verb),
    ).toEqual(['park', 'stop'])
  })

  it('carries the place, its target, `was` and revision on every press', () => {
    const ipax = places()[1] as PlaceRow
    const one = agent('shop/a', 'needs-you')
    expect(bodyThere('park', ipax, one, 'k_12345678')).toEqual({
      place: 'ipax',
      task: 'shop/a',
      was: 'r-shop/a',
      key: 'k_12345678',
      rev: 41,
      parked: true,
    })
    expect(bodyThere('stop', ipax, one, 'k_12345678')).toMatchObject({ confirm: true })
    // Not enough said to act on: no body, rather than one with a `was` made up.
    expect(bodyThere('park', ipax, { ...one, rev: null }, 'k')).toBeNull()
    expect(bodyThere('park', { ...ipax, rev: null }, one, 'k')).toBeNull()
  })
})

describe('the keys and ⌘K across the rail', () => {
  it('chooses the nth tile with a digit, and nothing where there is no rail or no tile', () => {
    expect(nthPlace(places(), 1)).toBe(HERE)
    expect(nthPlace(places(), 2)).toBe('ipax')
    expect(nthPlace(places(), 3)).toBe('lab')
    expect(nthPlace(places(), 4)).toBeNull()
    expect(nthPlace(places(), 0)).toBeNull()
    expect(nthPlace(places(), Number('k'))).toBeNull()
    expect(nthPlace([places()[0]], 1)).toBeNull()
    expect(nthPlace(undefined, 1)).toBeNull()
  })

  it('offers the chosen place’s presses, and with Tab every place’s but this one’s', () => {
    const chosen = actsThere(places(), 'ipax', false)
    expect(chosen.map((one) => [one.name, one.where, one.place, one.verb, one.sure])).toEqual([
      ['Set aside: b', 'ipax · Shop', 'ipax', 'park', false],
      ['Stop: b', 'ipax · Shop', 'ipax', 'stop', false],
      ['Set aside: a', 'ipax · Shop', 'ipax', 'park', false],
      ['Stop: a', 'ipax · Shop', 'ipax', 'stop', false],
    ])
    expect(actsThere(places(), HERE, false)).toEqual([])
    expect(actsThere(places(), HERE, true).map((one) => one.key)).toEqual(
      chosen.map((one) => one.key),
    )
  })

  it('says which machine a result is on', () => {
    expect(whereOn('MacBook', 'shop')).toBe('MacBook · shop')
    expect(whereOn('MacBook', '')).toBe('MacBook')
    expect(whereOn('MacBook', undefined)).toBe('MacBook')
    expect(whereOn('', 'shop')).toBe('shop')
  })

  it('says why a press from ⌘K cannot be carried, rather than nothing', async () => {
    const ipax = places()[1] as PlaceRow
    const never = { ask: () => Promise.reject(new Error('asked')) }
    expect(await pressThere(never, ipax, 'shop/gone', 'park')).toBe(
      'ipax no longer lists shop/gone.',
    )
    expect(await pressThere(never, { ...ipax, rev: null }, 'shop/a', 'park')).toBe(
      'ipax has not said enough about shop/a to act on it yet.',
    )
  })
})

describe('the rail as the window draws it', () => {
  it('gives each machine the window’s letter and tone: this one first, the rest by name', () => {
    const badges = badgesOf([
      { id: HERE, name: 'this Mac' },
      { id: 'lab', name: 'lab' },
      { id: 'lambda', name: 'lambda' },
    ])
    expect(badges.map((one) => one.letter)).toEqual(['M', 'L', 'A'])
    expect(badges[0]?.tone).toBe(0)
    expect(new Set(badges.map((one) => one.tone)).size).toBe(3)
    expect(badgesOf([{ id: 'lab', name: 'lab' }])[0]?.tone).toBe(hashOf('lab') % MACHINE_TONE_COUNT)
  })

  it('draws a machine’s edge in its most severe mark, and none where it is not reached', () => {
    expect(edgeOf(['working', 'needs-you', 'failed'])).toBe('need')
    expect(edgeOf(['working', 'failed'])).toBe('fail')
    expect(edgeOf(['idle', 'working'])).toBe('work')
    expect(edgeOf(['idle', 'done'])).toBeNull()
    expect(edgeOf(['needs-you'], false)).toBeNull()
  })

  it('says the Inbox’s mood as the window’s tile: amber clear or deciding, violet new or seen', () => {
    expect(inboxFace({ total: 0, unseen: 0, tade: 0 })).toMatchObject({ mood: 'clear', label: '✓' })
    expect(inboxFace({ total: 0, unseen: 0, tade: 2 })).toMatchObject({ mood: 'tade', label: '◆' })
    expect(inboxFace({ total: 3, unseen: 1, tade: 0 })).toMatchObject({ mood: 'new', label: '3' })
    expect(inboxFace({ total: 3, unseen: 0, tade: 0 })).toMatchObject({
      mood: 'seen',
      edge: 'need',
    })
    expect(inboxFace({ total: 140, unseen: 1, tade: 0 }).label).toBe('99')
  })

  it('says what is in the Inbox by kind, as the window’s tile does, and clear when nothing is', () => {
    const groups = [{ group: 'asks' }, { group: 'asks' }, { group: 'decide' }]
    const face = inboxFace({ total: 3, unseen: 1, tade: 0 }, groups)
    expect(face.line).toBe('2 questions · 1 document')
    expect([face.tip, face.tipTone]).toEqual(['2 ask', 'asks'])
    expect(face.said).toBe('Inbox, 3 waiting · 2 questions · 1 document · 1 new')
    const clear = inboxFace({ total: 0, unseen: 0, tade: 0 }, [])
    expect([clear.line, clear.tip, clear.said]).toEqual(['clear', 'clear', 'Inbox · clear'])
  })

  it('names the Inbox’s tile by the words it shows, in the order it shows them', () => {
    // WCAG 2.5.3, label in name: axe-core 4.14 calls `Inbox · 9 new` over a
    // tile showing `Inbox 9` serious, because the count is not in the name where
    // it is on screen. The tile reads its word, then its count.
    expect(inboxFace({ total: 9, unseen: 3, tade: 0 }).said).toBe('Inbox, 9 waiting · 3 new')
    expect(inboxFace({ total: 4, unseen: 0, tade: 0 }).said).toBe('Inbox, 4 waiting · 4 seen')
    expect(inboxFace({ total: 140, unseen: 0, tade: 0 }).said).toBe('Inbox, 99+ waiting · 140 seen')
    expect(inboxFace({ total: 0, unseen: 0, tade: 2 }).said).toBe('Inbox · 2 with Tade')
    expect(inboxFace({ total: 0, unseen: 0, tade: 0 }).said).toBe('Inbox · all clear')
    for (const total of [1, 9, 99, 140]) {
      const face = inboxFace({ total, unseen: 1, tade: 0 })
      expect(face.said.startsWith(`Inbox, ${face.label}`), face.said).toBe(true)
    }
  })
})

describe('the orchestrators under the machine they run on', () => {
  const two = tadesOf(
    [
      { id: null, name: 'Tade', busy: false, on: true, fresh: false, projects: [] },
      { id: 'northwind', name: 'Northwind', busy: false, on: false, fresh: true, projects: [] },
    ],
    [],
    false,
    'MacBook',
  )
  const drawn = (list: PlaceRow[], chosen: string, talking = true) =>
    machineTades(tilesOf(list, chosen, 0, NOW), two, chosen, talking)

  it('are listed only on a machine that has several, each machine by its own count', () => {
    const [here, ipax] = drawn(places(), HERE)
    expect(here.tades.map((one: any) => [one.name, one.place, one.on])).toEqual([
      ['Tade', HERE, true],
      ['Northwind', HERE, false],
    ])
    expect(ipax.tades).toEqual([])
    const one = machineTades(tilesOf(places(), HERE, 0, NOW), tadesOf([], []), HERE, true)
    expect(one.map((tile) => tile.tades)).toEqual([[], [], []])
  })

  it('leave another machine’s only one a press away, and none on the machine you are on', () => {
    const press = (all: any[]) => all.map((tile) => tile.talk?.href ?? null)
    expect(press(drawn(places(), HERE))).toEqual([null, '/?m=ipax&v=tade', '/?m=lab&v=tade'])
    // Several are listed, so this machine has no press either.
    expect(press(drawn(places(), 'ipax'))).toEqual([null, null, '/?m=lab&v=tade'])
    const one = machineTades(tilesOf(places(), 'ipax', 0, NOW), tadesOf([], []), 'ipax', true)
    expect(press(one)).toEqual(['/?v=tade', null, '/?m=lab&v=tade'])
  })

  it('light the one whose conversation is the screen, on the machine it is of', () => {
    const lit = (all: any[]) =>
      all.flatMap((tile) => tile.tades.filter((one: any) => one.on).map(() => tile.id))
    expect(lit(drawn(places(), 'ipax'))).toEqual([])
    expect(lit(drawn(places(), HERE))).toEqual([HERE])
    expect(lit(drawn(places(), HERE, false))).toEqual([])
  })

  it('are all under the one machine where there is one, and move no digit off a machine', () => {
    const one = drawn(places().slice(0, 1), HERE)
    expect(one).toHaveLength(1)
    expect(one[0].tades).toHaveLength(2)
    expect(nthPlace(places(), 2)).toBe('ipax')
  })
})
