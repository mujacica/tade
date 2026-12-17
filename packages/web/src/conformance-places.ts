import { describe, expect, it } from 'vitest'
import type { From } from './acting.ts'
import {
  HERE,
  inboxThere,
  NoSuchPlace,
  PLACE_KINDS,
  PLACE_STATES,
  type PlaceActed,
  type PlaceProject,
  type PlaceSource,
  type PlaceState,
} from './places.ts'

// The shared suite every `PlaceSource` must pass, written before either source
// (R1's `links`, R2's `hub`). It holds the contract the rail and the act path
// read through: this place first and once, the others in order and each once,
// a place that stopped answering drawn from its last word rather than as
// nothing, a badge counted by one rule and `null` where nothing was heard,
// and a verb carried to another place exactly as it was sent — never to this
// one, never to a place it does not list, and never asked of one that is down.
//
// Written for `links` and held by `hub` too (`@tade/server`'s `hub.ts`), so
// what it asks of another place is what both can say: never its kind beyond
// "not this one", and why it is not live in words, never which words.
//
// A source is handed a world rather than built by the test, so each
// implementation adapts the same world to what it reads (the window's linked
// servers, a Server's reports) and the assertions are about the port alone.

/** Another place, as a test's world has it. */
export interface WorldPlace {
  id: string
  name: string
  state: PlaceState
  /** It has said anything at all: rows to draw, link up or not. */
  heard: boolean
  asOf: number | null
  said: string | null
  rev: number | null
  projects: PlaceProject[]
  /**
   * What it answers a verb with, where it is asked one — and the person's
   * words, asked as the verb `tell` with `{ text, key }` for a body.
   */
  answers?: (verb: string, body: Record<string, unknown>) => PlaceActed
}

/** What a test's world holds: this place, and the others in the order the person set. */
export interface PlaceWorld {
  here: { name: string; inbox: number | null }
  others: WorldPlace[]
}

/** A source over a world, and what the world was asked. */
export interface PlaceRig {
  source: PlaceSource
  /** Every verb a place was asked, in order, with the body it got; words as `tell`, `{ text, key }`. */
  asked: { place: string; verb: string; body: Record<string, unknown> }[]
  /** The world moved: the next `places()` reads this one. */
  move(world: PlaceWorld): void
}

const FROM: From = { how: 'remote', device: '0123456789abcdef' }

/** An agent there, for a test's world. */
export function agentThere(
  task: string,
  mark: PlaceProject['agents'][number]['mark'],
): PlaceProject['agents'][number] {
  return {
    task,
    title: null,
    mark,
    reason: mark,
    movedAt: 1_000,
    rev: `r-${task}`,
    queued: false,
    parked: false,
    can: ['park', 'stop'],
    cannot: [{ verb: 'merge', why: 'nothing to merge' }],
  }
}

/** A world with a live server, a stale one and a down one. */
export function threePlaces(): PlaceWorld {
  return {
    here: { name: 'laptop', inbox: 2 },
    others: [
      {
        id: 'ipax',
        name: 'ipax',
        state: 'live',
        heard: true,
        asOf: 5_000,
        said: null,
        rev: 41,
        projects: [
          {
            name: 'shop',
            title: 'Shop',
            rev: 'p-shop',
            can: ['add'],
            cannot: [],
            agents: [
              agentThere('shop/a', 'needs-you'),
              agentThere('shop/b', 'working'),
              agentThere('shop/c', 'failed'),
            ],
          },
        ],
        answers: (verb) => ({
          kind: 'did',
          outcome: { did: true, rev: 'r2', said: `${verb} done there` },
        }),
      },
      {
        id: 'lab',
        name: 'lab',
        state: 'stale',
        heard: true,
        asOf: 3_000,
        said: null,
        rev: 7,
        projects: [
          {
            name: 'site',
            title: null,
            rev: 'p-site',
            can: [],
            cannot: [],
            agents: [agentThere('site/x', 'needs-you')],
          },
        ],
      },
      {
        id: 'old',
        name: 'old',
        state: 'down',
        heard: false,
        asOf: null,
        said: 'signed out',
        rev: null,
        projects: [],
      },
    ],
  }
}

export function placeSourceConformance(name: string, make: (world: PlaceWorld) => PlaceRig): void {
  describe(`PlaceSource conformance: ${name}`, () => {
    it('declares its name and capabilities, with a reason for each it lacks', () => {
      const { source } = make(threePlaces())
      expect(source.name).toBe(name)
      if (!source.capabilities.acts) expect(source.capabilities.why.acts).toMatch(/\w+ \w+/)
      if (source.capabilities.tells !== true) {
        expect(source.capabilities.why.tells).toMatch(/\w+ \w+/)
        expect(source.tell).toBeUndefined()
      } else expect(source.tell).toBeTypeOf('function')
    })

    it('lists this place first and once, as itself', () => {
      const places = make(threePlaces()).source.places()
      expect(places[0]?.id).toBe(HERE)
      expect(places.filter((one) => one.id === HERE)).toHaveLength(1)
      const here = places[0]
      expect(here).toMatchObject({
        name: 'laptop',
        kind: 'this',
        state: 'live',
        asOf: null,
        said: null,
        inbox: 2,
        rev: null,
        projects: [],
      })
    })

    it('lists every other place once, in the order the person set, with its own words', () => {
      const places = make(threePlaces()).source.places()
      expect(places.map((one) => one.id)).toEqual([HERE, 'ipax', 'lab', 'old'])
      expect(new Set(places.map((one) => one.id)).size).toBe(places.length)
      for (const one of places) {
        expect(PLACE_KINDS).toContain(one.kind)
        expect(PLACE_STATES).toContain(one.state)
      }
      const [, ipax, lab, old] = places
      // Another place is a Server on a laptop's rail (`links`) and a laptop on a
      // Server's (`hub`): never this one, and each source says which.
      for (const one of [ipax, lab, old]) expect(one?.kind).not.toBe('this')
      expect(ipax).toMatchObject({ state: 'live', said: null, rev: 41 })
      expect(lab).toMatchObject({ state: 'stale', asOf: 3_000, rev: 7 })
      expect(lab?.said).toMatch(/\w/)
      // Why it is down, in words: the place's own where it said any, the source's where not.
      expect(old).toMatchObject({ state: 'down' })
      expect(old?.said).toMatch(/\w+ \w+/)
    })

    it('draws a place that stopped answering from what it last said, never as nothing', () => {
      const lab = make(threePlaces()).source.places()[2]
      expect(lab?.projects.map((one) => one.name)).toEqual(['site'])
      expect(lab?.projects[0]?.agents.map((one) => one.task)).toEqual(['site/x'])
      expect(lab?.inbox).toBe(1)
    })

    it('counts a badge by the Inbox’s rule, and says null where nothing was heard', () => {
      const [, ipax, , old] = make(threePlaces()).source.places()
      expect(ipax?.inbox).toBe(2)
      expect(ipax?.inbox).toBe(inboxThere(true, ipax?.projects ?? []))
      expect(old?.inbox).toBeNull()
    })

    it('carries each agent’s target, revision and verbs as the place said them', () => {
      const ipax = make(threePlaces()).source.places()[1]
      const agent = ipax?.projects[0]?.agents[0]
      expect(agent).toMatchObject({
        task: 'shop/a',
        mark: 'needs-you',
        rev: 'r-shop/a',
        can: ['park', 'stop'],
        cannot: [{ verb: 'merge', why: 'nothing to merge' }],
      })
      expect(ipax?.projects[0]).toMatchObject({ rev: 'p-shop', can: ['add'] })
      for (const verb of ['park', 'stop', 'add']) expect(ipax?.verbs).toContain(verb)
    })

    it('hands back the same list until the world moves, and the new one after', () => {
      const rig = make(threePlaces())
      expect(rig.source.places()).toBe(rig.source.places())
      const world = threePlaces()
      world.others = world.others.filter((one) => one.id !== 'lab')
      rig.move(world)
      // A link forgotten takes its tile off at once.
      expect(rig.source.places().map((one) => one.id)).toEqual([HERE, 'ipax', 'old'])
    })

    it('never carries a verb for this place or for one it does not list', async () => {
      const rig = make(threePlaces())
      await expect(rig.source.act(HERE, 'park', {}, FROM)).rejects.toBeInstanceOf(NoSuchPlace)
      await expect(rig.source.act('nowhere', 'park', {}, FROM)).rejects.toBeInstanceOf(NoSuchPlace)
      expect(rig.asked).toEqual([])
    })

    it('asks nothing of a place that is not live, and says it was not done', async () => {
      const rig = make(threePlaces())
      for (const place of ['lab', 'old']) {
        const acted = await rig.source.act(place, 'park', { task: 'site/x' }, FROM)
        expect(acted.kind).toBe('not')
        if (acted.kind === 'not') expect(acted.said).toContain(place)
      }
      expect(rig.asked).toEqual([])
    })

    it('carries a verb to a live place as it was sent, and hands back what it answered', async () => {
      const rig = make(threePlaces())
      if (!rig.source.capabilities.acts) return
      const body = { task: 'shop/a', was: 'r-shop/a', key: 'k_12345678', rev: 41, parked: true }
      const acted = await rig.source.act('ipax', 'park', body, FROM)
      expect(acted).toEqual({
        kind: 'did',
        outcome: { did: true, rev: 'r2', said: 'park done there' },
      })
      expect(rig.asked).toEqual([{ place: 'ipax', verb: 'park', body }])
    })

    it('passes a refusal on in the place’s own words, as not done', async () => {
      const world = threePlaces()
      const ipax = world.others[0]
      if (ipax) ipax.answers = () => ({ kind: 'not', said: 'that task moved on' })
      const rig = make(world)
      if (!rig.source.capabilities.acts) return
      const acted = await rig.source.act('ipax', 'stop', { task: 'shop/b' }, FROM)
      expect(acted.kind).toBe('not')
      if (acted.kind === 'not') expect(acted.said).toContain('that task moved on')
    })

    it('carries the person’s words to a live place as they were said, and never anywhere else', async () => {
      const rig = make(threePlaces())
      const { source } = rig
      if (source.capabilities.tells !== true || !source.tell) return
      const tell = (place: string, text: string) => source.tell?.(place, text, 'k_12345678', FROM)
      await expect(tell(HERE, 'hello')).rejects.toBeInstanceOf(NoSuchPlace)
      await expect(tell('nowhere', 'hello')).rejects.toBeInstanceOf(NoSuchPlace)
      for (const place of ['lab', 'old']) {
        const told = await tell(place, 'hello')
        expect(told?.kind).toBe('not')
        if (told?.kind === 'not') expect(told.said).toContain(place)
      }
      expect(rig.asked).toEqual([])
      expect(await tell('ipax', 'What is running?')).toEqual({
        kind: 'did',
        outcome: { did: true, rev: 'r2', said: 'tell done there' },
      })
      expect(rig.asked).toEqual([
        { place: 'ipax', verb: 'tell', body: { text: 'What is running?', key: 'k_12345678' } },
      ])
    })

    it('says a place that may have done it is not known, never that it was not done', async () => {
      const world = threePlaces()
      const ipax = world.others[0]
      if (ipax) ipax.answers = () => ({ kind: 'unsure', said: 'no answer in time' })
      const rig = make(world)
      if (!rig.source.capabilities.acts) return
      const acted = await rig.source.act('ipax', 'stop', { task: 'shop/b' }, FROM)
      expect(acted.kind).toBe('unsure')
    })
  })
}
