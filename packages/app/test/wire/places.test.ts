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

  // A server's own orchestrator's questions (its glance's `asked`, cbbba8d39)
  // are on its tile, counted beside its agents, so the tile and its Inbox rows
  // agree; an agent that asked is its question, never counted twice.
  it('carries the questions its orchestrator put and counts them on its tile', () => {
    const ipax = threePlaces().others[0] as WorldPlace
    const machine = machineOf(ipax)
    const asking = machine.projects[0]?.agents.find((one) => one.mark === 'needs-you')
    const without = placeOfMachine(machine).inbox ?? 0
    const asked = [
      {
        id: 'q-1',
        question: 'Ship tonight?',
        options: ['Yes', 'No'],
        recommended: 0,
        project: 'shop',
        task: null,
        since: 1,
      },
      ...(asking
        ? [
            {
              id: 'q-2',
              question: 'Which branch?',
              options: [],
              recommended: null,
              project: 'shop',
              task: asking.id,
              since: 1,
            },
          ]
        : []),
    ]
    const tile = placeOfMachine({ ...machine, detail: { asked } })
    expect(tile.asked?.map((one) => one.id)).toEqual(asked.map((one) => one.id))
    // Each question is one item; the agent that asked is its question, not a second.
    expect(tile.inbox).toBe(without + asked.length - (asking ? 1 : 0))
    // A server that said nothing of its questions carries none, and is not counted as none.
    expect(placeOfMachine(machine).asked).toBeUndefined()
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

describe('a look at a linked server’s checkout for the rail', () => {
  const from = { how: 'remote', device: 'd1' } as const
  const ask = { project: 'shop', task: null, open: null }
  const links = (peek?: Parameters<typeof placeSourceFor>[1]['peek']) =>
    placeSourceFor('links', {
      here: () => ({ name: 'laptop', inbox: 0 }),
      machines: () => ({ here: 'this Mac', remotes: threePlaces().others.map(machineOf) }),
      act: async () => ({ kind: 'not', said: 'never asked' }),
      ...(peek === undefined ? {} : { peek }),
    })

  it('hands back what it saw, and a refusal as its words', async () => {
    const peek = {
      ...{ where: null, base: null, changes: [], changesMore: 0, files: null, filesMore: 0 },
      unread: null,
    }
    const source = links(async () => peek)
    expect(source.capabilities.peeks).toBe(true)
    expect(await source.peek?.('ipax', ask, from)).toEqual({ kind: 'peeked', peek })
    const older = links(() => Promise.reject(new Error('that server is older: update it')))
    expect(await older.peek?.('ipax', ask, from)).toEqual({
      kind: 'not',
      said: 'that server is older: update it',
    })
  })

  it('asks nothing of one that is not linked now, and rejects this machine', async () => {
    const asked: string[] = []
    const source = links((machine) => {
      asked.push(machine)
      return null
    })
    const down = threePlaces().others.find((one) => one.state === 'down')?.id ?? ''
    expect(await source.peek?.(down, ask, from)).toMatchObject({
      kind: 'not',
      said: expect.stringContaining('not linked right now'),
    })
    await expect(source.peek?.('here', ask, from)).rejects.toThrow()
    expect(asked).toEqual([])
  })

  it('is not there where the window wires none, with why', () => {
    expect(links().peek).toBeUndefined()
    expect(links().capabilities.why.peeks).toMatch(/\w+ \w+/)
  })
})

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
