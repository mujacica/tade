import type { Glance, GlanceProject, GlanceQueued, GlanceTask } from '@tade/protocol/glance'
import type { Place, PlaceSource } from '@tade/web/places'
import { describe, expect, it } from 'vitest'
import { Glances, NOBODY_GLANCING } from '../src/glances.ts'
import { mayRead, setGrant } from '../src/grants.ts'
import type { People } from '../src/home.ts'

const project = (name: string): GlanceProject => ({
  name,
  open: true,
  tasks: 1,
  wantsYou: 0,
  working: 1,
  queued: 1,
  limit: null,
  paused: null,
})

const task = (name: string, project: string): GlanceTask => ({
  task: name,
  project,
  title: null,
  mark: 'working',
  reason: 'its agent is working',
  wantsYou: false,
  question: false,
  stalled: false,
  parked: false,
  checks: 'unknown',
  approval: null,
  asked: null,
  movedAt: null,
  rev: 'r1',
})

const queued = (name: string, project: string): GlanceQueued => ({
  task: name,
  project,
  state: { kind: 'ready' },
  order: null,
  place: 1,
  waitsOn: [],
})

const everything: Glance = {
  projects: [project('app'), project('payments')],
  projectsMore: 0,
  tasks: [task('app/fix', 'app'), task('payments/fix', 'payments')],
  tasksMore: 0,
  queue: [queued('app/next', 'app'), queued('payments/next', 'payments')],
  queueMore: 0,
}

describe('a glance is held to its person grants', () => {
  // The owner restricts payments to `u_2`; `u_3`'s Tade, like every user's, reads it all.
  const team: People = {
    users: [
      { id: 'u_1', role: 'owner' },
      { id: 'u_2', role: 'member' },
      { id: 'u_3', role: 'member' },
    ],
  }
  const people = setGrant(team, 'team', 'u_1', 'payments', 'u_2', 'read').people
  const glances = new Glances({
    mayRead: (user, name) => mayRead(people, 'team', user, name),
  })
  glances.hold('u_2', async () => everything)
  glances.hold('u_3', async () => everything)

  it('names, counts and queues no project restricted to others', async () => {
    const said = (await glances.glance('u_3')) as Glance
    expect(said.projects.map((one) => one.name)).toEqual(['app'])
    expect(said.tasks.map((one) => one.task)).toEqual(['app/fix'])
    expect(said.queue.map((one) => one.task)).toEqual(['app/next'])
  })

  it('says everything a granted user may read', async () => {
    const said = (await glances.glance('u_2')) as Glance
    expect(said.projects.map((one) => one.name)).toEqual(['app', 'payments'])
    expect(said.tasks).toHaveLength(2)
    expect(said.queue).toHaveLength(2)
  })

  it('still says why in words when nobody holds the glance', async () => {
    expect(await glances.glance('u_4')).toBe(NOBODY_GLANCING)
  })
})

const tile = (over: Partial<Place> & Pick<Place, 'id' | 'name' | 'kind'>): Place => ({
  state: 'live',
  asOf: null,
  said: null,
  inbox: null,
  rev: null,
  verbs: [],
  projects: [],
  ...over,
})

/** One person's rail as the server's hub draws it: this server, then their own laptop. */
const rail = (): PlaceSource => ({
  name: 'hub',
  capabilities: { acts: false, tells: false, views: false, reads: false, why: {} },
  places: () => [
    tile({ id: 'here', name: 'the server', kind: 'this' }),
    tile({
      id: 'd_laptop',
      name: 'Amir’s laptop',
      kind: 'local',
      state: 'stale',
      asOf: Date.parse('2026-12-27T09:00:00Z'),
      said: 'not linked now: drawn from what it last said',
      inbox: 1,
      projects: [
        {
          name: 'shop',
          title: null,
          rev: null,
          can: [],
          cannot: [],
          agents: [
            {
              task: 'shop/a',
              title: null,
              mark: 'working',
              reason: 'working',
              movedAt: null,
              rev: null,
              queued: false,
              parked: false,
              can: [],
              cannot: [],
            },
          ],
        },
      ],
    }),
  ],
  act: () => Promise.reject(new Error('not here')),
})

describe('a glance’s places, limits and spend on a Tade Server', () => {
  const team: People = {
    users: [
      { id: 'u_1', role: 'owner' },
      { id: 'u_2', role: 'member' },
      { id: 'u_3', role: 'member' },
    ],
  }
  const people = setGrant(team, 'team', 'u_1', 'payments', 'u_2', 'read').people
  const glances = new Glances({
    mayRead: (user, name) => mayRead(people, 'team', user, name),
    places: () => rail(),
  })
  const held: Glance = {
    ...everything,
    // What the held Tade's own Away says: itself alone, knowing nothing of the server's laptops.
    places: [
      {
        id: 'here',
        name: 'its own name',
        kind: 'this',
        link: 'live',
        asOf: null,
        said: null,
        wantsYou: 2,
        working: 2,
      },
    ],
    placesMore: 0,
    limits: [],
    limitsMore: 0,
    spend: {
      since: '2026-12-27T00:00:00.000Z',
      usd: 4,
      mark: '',
      floor: false,
      tokens: 100,
      tokensOnPlan: 0,
    },
    foot: {
      cpu: 37,
      memory: null,
      disk: null,
      away: { on: true, devices: 1 },
      model: 'claude-opus-5-5',
      thinking: null,
      atList: { usd: 41.2, floor: false },
      plan: null,
      jev: { reviews: 3, findings: 1, said: 'jev 3/1', tone: 'quiet' },
    },
  }
  glances.hold('u_2', async () => held)
  glances.hold('u_3', async () => held)

  it('says the server’s rail: itself counted by its Tade, then the person’s own laptops from what each last said', async () => {
    const said = (await glances.glance('u_2')) as Glance
    expect(said.places).toEqual([
      {
        id: 'here',
        name: 'the server',
        kind: 'this',
        link: 'live',
        asOf: null,
        said: null,
        wantsYou: 2,
        working: 2,
      },
      {
        id: 'd_laptop',
        name: 'Amir’s laptop',
        kind: 'local',
        link: 'stale',
        asOf: '2026-12-27T09:00:00.000Z',
        said: 'not linked now: drawn from what it last said',
        wantsYou: 1,
        working: 1,
      },
    ])
    expect(said.spend?.usd).toBe(4)
    expect(said.foot?.atList?.usd).toBe(41.2)
  })

  it('says nothing machine-wide to somebody a project was kept from: no count of it, no spend', async () => {
    const said = (await glances.glance('u_3')) as Glance
    // Counted from what they may read: app's one working task, and what waits there not counted.
    expect(said.places?.[0]).toMatchObject({ id: 'here', working: 1, wantsYou: null })
    expect(said.spend).toBeNull()
    // The strip's day at list and Jev's counts are every project's: not said. The machine's are.
    expect(said.foot).toMatchObject({ cpu: 37, atList: null, jev: null })
  })
})

describe('a person’s own laptops’ tasks on a Tade Server’s glance', () => {
  const glances = new Glances({ mayRead: () => true, places: () => rail() })
  glances.hold('u_1', async () => ({
    ...everything,
    // What the held Tade's own Away says of other machines, which knows nothing of the server's laptops.
    elsewhere: [{ ...task('nowhere/x', 'nowhere'), machine: 'its-own-idea' }],
    elsewhereMore: 0,
  }))

  it('are the hub’s, from each laptop’s report: partial, on the laptop’s place, what it cannot say absent', async () => {
    const said = (await glances.glance('u_1')) as Glance
    expect(said.elsewhere).toEqual([
      {
        task: 'shop/a',
        project: 'shop',
        title: null,
        mark: 'working',
        reason: 'working',
        wantsYou: false,
        parked: false,
        checks: 'unknown',
        movedAt: null,
        rev: null,
        machine: 'd_laptop',
        partial: true,
      },
    ])
    expect(said.elsewhereMore).toBe(0)
    // Never the server's own place, and never what the held Tade made up.
    expect(said.elsewhere?.some((one) => one.machine === 'here')).toBe(false)
  })

  it('are none where the server keeps no rail, rather than what the held Tade said', async () => {
    const alone = new Glances({ mayRead: () => true })
    alone.hold('u_1', async () => ({ ...everything, elsewhere: [], elsewhereMore: 0 }))
    const said = (await alone.glance('u_1')) as Glance
    expect(said).not.toHaveProperty('elsewhere')
  })
})
