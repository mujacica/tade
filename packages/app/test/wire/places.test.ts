import type { PlaceActed } from '@tade/web'
import {
  type PlaceRig,
  type PlaceWorld,
  placeSourceConformance,
  threePlaces,
  type WorldPlace,
} from '@tade/web/conformance-places'
import { describe, expect, it } from 'vitest'
import type { Machine, Machines } from '../../src/machines.ts'
import type { ServerActed, ServerHeld, ServerSource } from '../../src/servers.ts'
import { placeOfMachine, placeSourceFor, stateOf } from '../../src/wire/places.ts'
import { actThere } from '../../src/wire/server-acts.ts'

// The machine rail's R1 source (`links`): the shared suite over a world, then
// what is the window's own — a linked server folded into a tile, and a verb
// carried over `tade/1` answered as a place answers.

/** A world's place as the window's fold has it (`Servers.machines()`). */
function machineOf(one: WorldPlace): Machine {
  return {
    name: one.id,
    link: one.state === 'live' ? 'live' : one.state === 'stale' ? 'linking' : 'down',
    rev: one.rev,
    said: one.said,
    asOf: one.asOf,
    heard: one.heard,
    projects: one.projects.map((project) => ({
      name: project.name,
      title: project.title,
      rev: project.rev,
      can: project.can,
      cannot: project.cannot,
      more: 0,
      agents: project.agents.map((agent) => ({
        id: agent.task,
        name: agent.task.slice(agent.task.indexOf('/') + 1),
        title: agent.title,
        mark: agent.mark,
        counts: agent.mark,
        queued: agent.queued,
        reason: agent.reason,
        movedAt: agent.movedAt,
        rev: agent.rev,
        parked: agent.parked,
        can: agent.can,
        cannot: agent.cannot,
      })),
    })),
    talk: null,
    detail: {},
  }
}

function rig(first: PlaceWorld): PlaceRig {
  let world = first
  let machines: Machines = { here: 'this Mac', remotes: world.others.map(machineOf) }
  const asked: PlaceRig['asked'] = []
  const source = placeSourceFor('links', {
    here: () => world.here,
    machines: () => machines,
    act: async (place, verb, body) => {
      asked.push({ place, verb, body })
      const there = world.others.find((one) => one.id === place)
      return there?.answers?.(verb, body) ?? { kind: 'not', said: `${place} answered nothing` }
    },
  })
  return {
    source,
    asked,
    move(next) {
      world = next
      machines = { here: 'this Mac', remotes: next.others.map(machineOf) }
    },
  }
}

placeSourceConformance('links', rig)

describe('the links source', () => {
  it('is asked of the registry by name, which says the names it has', () => {
    const opts = {
      here: () => ({ name: 'laptop', inbox: 0 }),
      machines: (): Machines => ({ here: 'this Mac', remotes: [] }),
      act: async (): Promise<PlaceActed> => ({ kind: 'not', said: 'never asked' }),
    }
    expect(placeSourceFor('links', opts).name).toBe('links')
    expect(() => placeSourceFor('nowhere', opts)).toThrow(/links/)
  })

  it('draws a link’s word as a tile’s', () => {
    expect(stateOf('live')).toBe('live')
    expect(stateOf('linking')).toBe('stale')
    expect(stateOf('down')).toBe('down')
    expect(stateOf('ended')).toBe('down')
  })

  it('lists only the agents the window lists there: never a server’s history', () => {
    const ipax = threePlaces().others[0] as WorldPlace
    const project = ipax.projects[0]
    const first = project?.agents[0]
    if (project && first)
      project.agents = [...project.agents, { ...first, task: 'shop/old', mark: 'done' }]
    const tile = placeOfMachine(machineOf(ipax))
    expect(tile.projects[0]?.agents.map((one) => one.task)).not.toContain('shop/old')
    expect(tile.verbs).toEqual(['add', 'park', 'stop'])
  })

  it('never lists a server linked under this place’s own id as a second this', () => {
    const world = threePlaces()
    world.others.push({ ...(world.others[0] as WorldPlace), id: 'here', name: 'here' })
    const ids = rig(world)
      .source.places()
      .map((one) => one.id)
    expect(ids.filter((one) => one === 'here')).toHaveLength(1)
  })
})

// ── Carried over `tade/1` ────────────────────────────────────────────────────

const LIVE: ServerHeld = { name: 'ipax', link: 'live', said: null, asOf: 1, lines: [] }

function linked(answer: () => Promise<ServerActed>, held: ServerHeld = LIVE) {
  const asked: { verb: string; body: Record<string, unknown> }[] = []
  const source: ServerSource = {
    open() {},
    held: () => [held],
    act(_server, verb, body) {
      asked.push({ verb, body })
      return answer()
    },
    say: () => Promise.reject(new Error('not asked here')),
    interrupt: () => Promise.reject(new Error('not asked here')),
    terminal: () => 'not asked here',
    peek: () => Promise.reject(new Error('not asked here')),
    forget: () => Promise.reject(new Error('not asked here')),
    async forgotten() {},
    async close() {},
  }
  return { source, asked }
}

describe('a verb carried to a linked server for the rail', () => {
  it('hands back the server’s own outcome, said as that server’s', async () => {
    const { source, asked } = linked(async () => ({
      outcome: { did: true, rev: 'r2', said: 'parked' },
      refused: null,
    }))
    const acted = await actThere({ source }, 'ipax', 'park', { task: 'shop/a' })
    expect(acted).toEqual({ kind: 'did', outcome: { did: true, rev: 'r2', said: 'ipax: parked' } })
    expect(asked).toEqual([{ verb: 'park', body: { task: 'shop/a' } }])
  })

  it('says a refusal in the server’s words, as not done', async () => {
    const { source } = linked(async () => ({ outcome: null, refused: 'that task moved on' }))
    expect(await actThere({ source }, 'ipax', 'park', {})).toEqual<PlaceActed>({
      kind: 'not',
      said: 'ipax: that task moved on',
    })
  })

  it('asks nothing of a server that is not linked now, or not linked at all', async () => {
    const down = linked(async () => ({ outcome: null, refused: null }), { ...LIVE, link: 'down' })
    expect((await actThere({ source: down.source }, 'ipax', 'park', {})).kind).toBe('not')
    expect((await actThere({ source: down.source }, 'lab', 'park', {})).kind).toBe('not')
    expect(down.asked).toEqual([])
  })

  it('says it is not known where the server did not answer in time, never that it was not done', async () => {
    const { source } = linked(() => new Promise<ServerActed>(() => {}))
    const acted = await actThere({ source, within: 5 }, 'ipax', 'stop', {})
    expect(acted.kind).toBe('unsure')
  })

  it('says not done where nothing could be asked, as the source rejects', async () => {
    const { source } = linked(() => Promise.reject(new Error('socket closed')))
    expect(await actThere({ source }, 'ipax', 'stop', {})).toEqual({
      kind: 'not',
      said: 'ipax: socket closed',
    })
  })
})
