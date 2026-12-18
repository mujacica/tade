import { readFileSync } from 'node:fs'
import type { PlaceReport, PlaceSession, Relayed } from '@tade/protocol/place'
import type { Device } from '@tade/protocol/serve'
import {
  type PlaceRig,
  type PlaceWorld,
  placeSourceConformance,
  type WorldPlace,
} from '@tade/web/conformance-places'
import { HERE } from '@tade/web/places'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Hub, placesPath } from '../src/hub.ts'

// The machine rail's R2 source (`hub`): the shared suite over a world, then
// what is the server's own — only a user's own laptops, never one revoked,
// and each one's last word kept past its link and the server's restart.

const USER = 'u_1'

function deviceOf(id: string, over: Partial<Device> = {}): Device {
  return {
    id,
    user: USER,
    kind: 'local',
    label: id,
    key: 'k',
    linked: '2026-12-16T08:00:00.000Z',
    revoked: false,
    ...over,
  }
}

/** A world's place as a laptop would report it. */
function reportOf(one: WorldPlace): PlaceReport {
  let inbox = 0
  for (const project of one.projects)
    for (const agent of project.agents)
      if (agent.mark === 'needs-you' || agent.mark === 'failed') inbox++
  return {
    name: one.name,
    rev: one.rev,
    inbox,
    projects: one.projects.map((project) => ({
      name: project.name,
      title: project.title,
      rev: project.rev,
      can: [...project.can],
      cannot: [...project.cannot],
      agents: project.agents.map((agent) => ({
        task: agent.task,
        title: agent.title,
        mark: agent.mark,
        reason: agent.reason,
        movedAt: agent.movedAt === null ? null : new Date(agent.movedAt).toISOString(),
        rev: agent.rev,
        queued: agent.queued,
        parked: agent.parked,
        can: [...agent.can],
        cannot: [...agent.cannot],
      })),
      agentsMore: 0,
    })),
    projectsMore: 0,
    talk: [],
    talkMore: 0,
  }
}

function rigOf(world: PlaceWorld): PlaceRig {
  let now = 0
  const hub = new Hub({ home: tmp('tade-hub-'), clock: () => now })
  const asked: PlaceRig['asked'] = []
  let known: Device[] = []
  let here = world.here
  const leaves = new Map<string, () => void>()
  const lay = (next: PlaceWorld) => {
    here = next.here
    for (const [id, leave] of leaves) {
      leave()
      hub.forget(id)
    }
    leaves.clear()
    known = next.others.map((one) => deviceOf(one.id))
    for (const one of next.others) {
      const session: PlaceSession = {
        device: one.id,
        act: async (verb, body): Promise<Relayed> => {
          const sent = body as Record<string, unknown>
          asked.push({ place: one.id, verb, body: sent })
          const answer = one.answers?.(verb, sent) ?? { kind: 'not', said: 'no answer set' }
          if (answer.kind === 'did') return { outcome: answer.outcome, again: false, refused: null }
          if (answer.kind === 'not') return { outcome: null, again: false, refused: answer.said }
          throw new Error(answer.said)
        },
        tell: async (text, key): Promise<Relayed> => {
          const sent = { text, key }
          asked.push({ place: one.id, verb: 'tell', body: sent })
          const answer = one.answers?.('tell', sent) ?? { kind: 'not', said: 'no answer set' }
          if (answer.kind === 'did') return { outcome: answer.outcome, again: false, refused: null }
          if (answer.kind === 'not') return { outcome: null, again: false, refused: answer.said }
          throw new Error(answer.said)
        },
        view: async (task, seen) => {
          asked.push({ place: one.id, verb: 'view', body: { task, seen } })
          const answer = one.looks?.(task, seen) ?? { kind: 'not', said: 'no answer set' }
          return answer.kind === 'seen'
            ? { agent: answer.view, refused: null }
            : { agent: null, refused: answer.said }
        },
        read: async (ask) => {
          asked.push({ place: one.id, verb: 'read', body: { ...ask } })
          const answer = one.reads?.(ask) ?? { kind: 'not', said: 'no answer set' }
          return answer.kind === 'read'
            ? { body: answer.body, refused: null }
            : { body: null, refused: answer.said }
        },
      }
      const leave = hub.join({ user: USER, device: one.id, name: one.name }, session)
      leaves.set(one.id, leave)
      if (one.heard) {
        now = one.asOf ?? 0
        hub.reported({ device: one.id, name: one.name, user: USER }, reportOf(one))
      }
      // Not answering now: drawn from what it last said, or from nothing.
      if (one.state !== 'live') leave()
    }
  }
  lay(world)
  const source = hub.placesFor(USER, { here: () => here, known: () => known })
  return { source, asked, move: lay }
}

placeSourceConformance('hub', rigOf)

describe('the hub', () => {
  it('lists only this user’s own local Tades, and never one revoked', async () => {
    const hub = await Hub.open({ home: tmp('tade-hub-') })
    const session: PlaceSession = {
      device: 'x',
      act: async () => ({ outcome: null, again: false, refused: 'no' }),
    }
    hub.join({ user: USER, device: 'mine', name: 'macbook' }, session)
    hub.join({ user: 'u_2', device: 'theirs', name: 'studio' }, session)
    hub.join({ user: USER, device: 'gone', name: 'old' }, session)
    const known = [
      deviceOf('mine'),
      deviceOf('theirs', { user: 'u_2' }),
      deviceOf('gone', { revoked: true }),
    ]
    const places = hub
      .placesFor(USER, { here: () => ({ name: 'ipax', inbox: 0 }), known: () => known })
      .places()
    expect(places.map((one) => one.id)).toEqual([HERE, 'mine'])
    expect(places[1]).toMatchObject({ name: 'macbook', kind: 'local', state: 'live', inbox: null })
  })

  it('keeps each laptop’s last word past its link and the server’s restart, until it is forgotten', async () => {
    const home = tmp('tade-hub-')
    let now = Date.parse('2026-12-16T09:12:00.000Z')
    const hub = await Hub.open({ home, clock: () => now })
    const leave = hub.join(
      { user: USER, device: 'mine', name: 'macbook' },
      {
        device: 'mine',
        act: async () => ({ outcome: null, again: false, refused: 'no' }),
      },
    )
    const report: PlaceReport = {
      name: 'Amirs-MacBook',
      rev: 12,
      inbox: 1,
      projects: [],
      projectsMore: 0,
      talk: [
        { who: 'tade', text: 'two agents are working', cut: 0, at: '2026-12-16T09:11:00.000Z' },
      ],
      talkMore: 0,
    }
    hub.reported({ device: 'mine', name: 'macbook', user: USER }, report)
    leave()
    now += 60_000
    await hub.settled()
    expect(JSON.parse(readFileSync(placesPath(home), 'utf8'))).toHaveProperty('mine')

    const again = await Hub.open({ home })
    const tile = again
      .placesFor(USER, {
        here: () => ({ name: 'ipax', inbox: 0 }),
        known: () => [deviceOf('mine')],
      })
      .places()[1]
    expect(tile).toMatchObject({
      name: 'Amirs-MacBook',
      state: 'stale',
      asOf: Date.parse('2026-12-16T09:12:00.000Z'),
      inbox: 1,
      rev: 12,
      talk: [
        { who: 'tade', text: 'two agents are working', at: Date.parse('2026-12-16T09:11:00.000Z') },
      ],
    })
    // Asleep: nothing is relayed, and that is said as not done.
    const acted = await again
      .placesFor(USER, {
        here: () => ({ name: 'ipax', inbox: 0 }),
        known: () => [deviceOf('mine')],
      })
      .act('mine', 'park', {}, { how: 'remote', device: 'phone' })
    expect(acted).toMatchObject({ kind: 'not' })

    again.forget('mine')
    await again.settled()
    expect(JSON.parse(readFileSync(placesPath(home), 'utf8'))).toEqual({})
  })

  it('says what a laptop’s report left out, so its tile never reads as all of it', () => {
    const hub = new Hub({ home: tmp('tade-hub-') })
    const world = threePlacesOne()
    const report = { ...reportOf(world), projectsMore: 4, talkMore: 30 }
    report.projects = report.projects.map((project) => ({ ...project, agentsMore: 7 }))
    hub.join(
      { user: USER, device: 'mine', name: 'macbook' },
      { device: 'mine', act: async () => ({ outcome: null, again: false, refused: 'no' }) },
    )
    hub.reported({ device: 'mine', name: 'macbook', user: USER }, report)
    const tile = hub
      .placesFor(USER, {
        here: () => ({ name: 'ipax', inbox: 0 }),
        known: () => [deviceOf('mine')],
      })
      .places()[1]
    expect(tile).toMatchObject({ projectsMore: 4, talkMore: 30 })
    expect(tile?.projects[0]?.agentsMore).toBe(7)
  })

  it('says a laptop that shows no agent runs an older Tade, and asks it nothing', async () => {
    const hub = new Hub({ home: tmp('tade-hub-') })
    hub.join(
      { user: USER, device: 'mine', name: 'macbook' },
      { device: 'mine', act: async () => ({ outcome: null, again: false, refused: 'no' }) },
    )
    const source = hub.placesFor(USER, {
      here: () => ({ name: 'ipax', inbox: 0 }),
      known: () => [deviceOf('mine')],
    })
    const seen = await source.view?.('mine', 'shop/a', null, { how: 'remote', device: 'phone' })
    expect(seen).toMatchObject({ kind: 'not' })
    if (seen?.kind === 'not') expect(seen.said).toMatch(/older Tade/)
  })
})

/** One laptop with one project, as a world has it. */
function threePlacesOne(): WorldPlace {
  return {
    id: 'mine',
    name: 'macbook',
    state: 'live',
    heard: true,
    asOf: 1_000,
    said: null,
    rev: 3,
    projects: [{ name: 'shop', title: 'Shop', rev: 'p1', can: [], cannot: [], agents: [] }],
  }
}
