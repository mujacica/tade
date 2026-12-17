import { agentThere } from '@tade/web/conformance-places'
import { HERE, type Place, type PlaceSource } from '@tade/web/places'
import { describe, expect, it } from 'vitest'
import { deskPlaces } from '../src/desk-places.ts'

// What the desk's rail is sent (`GET /v1/places`): every place as the away
// view's rail crosses, with what each agent there waits on laid over its row
// so the desk can answer it, and every count of what a report left out.

const asked = {
  id: 'ask_1',
  kind: 'question' as const,
  says: 'Which stores?',
  questions: [
    {
      ask: 'Which stores?',
      header: null,
      many: true,
      options: [
        { label: 'EU', detail: null },
        { label: 'US', detail: null },
      ],
    },
  ],
  pressable: true,
  why: null,
}

function sourceOf(places: Place[]): PlaceSource {
  return {
    name: 'hub',
    capabilities: { acts: true, why: {} },
    places: () => places,
    act: async () => ({ kind: 'not', said: 'not here' }),
  }
}

const laptop = (over: Partial<Place> = {}): Place => ({
  id: 'a1b2c3d4e5f60708',
  name: 'Amirs-MacBook',
  kind: 'local',
  state: 'live',
  asOf: 1_000,
  said: null,
  inbox: 1,
  rev: 40,
  verbs: ['park', 'reply'],
  projects: [
    {
      name: 'shop',
      title: 'Shop',
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [
        {
          ...agentThere('shop/a', 'needs-you'),
          approval: { id: 'call_1', tool: 'bash', command: 'pnpm test', notShown: 0 },
          asked,
        },
        agentThere('shop/b', 'working'),
      ],
      agentsMore: 3,
    },
  ],
  talk: [{ who: 'tade', text: 'the cart waits on your yes', at: 2_000 }],
  talkMore: 12,
  projectsMore: 2,
  ...over,
})

const here: Place = {
  id: HERE,
  name: 'ipax',
  kind: 'this',
  state: 'live',
  asOf: null,
  said: null,
  inbox: 0,
  rev: null,
  verbs: [],
  projects: [],
}

describe('the desk’s rail as it crosses', () => {
  it('carries what an agent waits on, so the desk can answer it there', () => {
    const { places } = deskPlaces(sourceOf([here, laptop()]))
    const [first, second] = places[1]?.projects[0]?.agents ?? []
    expect(first).toMatchObject({
      task: 'shop/a',
      approval: { id: 'call_1', command: 'pnpm test', notShown: 0 },
      asked: { id: 'ask_1', questions: [{ many: true }] },
    })
    // An agent that waits on nothing carries nothing of it.
    expect(second).not.toHaveProperty('approval')
    expect(second).not.toHaveProperty('asked')
  })

  it('counts what the report left out, and what the rail itself cut, never more than it says', () => {
    const { places } = deskPlaces(sourceOf([here, laptop()]))
    expect(places[1]).toMatchObject({ projectsMore: 2, talkMore: 12 })
    expect(places[1]?.projects[0]?.agentsMore).toBe(3)
    // This server's own tile left out nothing.
    expect(places[0]).toMatchObject({ projectsMore: 0, talkMore: 0 })
    // Lines past what the rail holds are counted with the ones the laptop left out.
    const long = laptop({
      talk: Array.from({ length: 25 }, (_, i) => ({ who: 'tade' as const, text: `${i}`, at: i })),
    })
    const cut = deskPlaces(sourceOf([here, long])).places[1]
    expect(cut?.talk).toHaveLength(20)
    expect(cut?.talk?.[0]?.text).toBe('5')
    expect(cut?.talkMore).toBe(12 + 5)
  })
})
