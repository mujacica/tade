import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import {
  boxLine,
  bytesSaid,
  environmentSaid,
  fleetLine,
  lostCount,
  nodeLine,
  nodeState,
  slotsOf,
  spentSaid,
} from '../src/desk/nodes.js'
import {
  type DeskFleet,
  drainWrite,
  type EnvironmentNow,
  fleetOf,
  fleetRead,
  fleetRefusal,
  type NodesRouteContext,
  rebuildRefusal,
  rebuildWrite,
} from '../src/desk-nodes.ts'
import type { People } from '../src/home.ts'
import type { FleetBox, FleetNode } from '../src/nodes.ts'
import { type Act, MAY } from '../src/people.ts'
import { Server } from '../src/server.ts'

// Boxes & nodes on the server's desk (the Server spike's §3.3, piece 7): the
// fleet as each person may see it — whoever manages the server every box and
// the month's spend, a member their own boxes with the rest counted, a viewer
// nothing — each project's environment with the nodes that hold it, a lost
// node whose boxes all moved shown here though the Inbox leaves it out, and
// Drain as a route for whoever manages the server, written as whoever pressed.

const people: People = {
  users: [
    { id: 'u_1', role: 'owner', name: 'Amir' },
    { id: 'u_2', role: 'admin', name: 'Ada' },
    { id: 'u_3', role: 'member', name: 'Mia' },
    { id: 'u_4', role: 'viewer', name: 'Sara' },
  ],
  grants: { projects: { secret: { u_2: 'start' } } },
}

const box = (task: string, over: Partial<FleetBox> = {}): FleetBox => ({
  box: `b-${task.replace(/\W/g, '-')}`,
  task,
  working: true,
  claimed: true,
  person: null,
  doing: null,
  movedFrom: null,
  ...over,
})

const node = (name: string, over: Partial<FleetNode> = {}): FleetNode => ({
  name,
  linked: true,
  heardMs: 4_000,
  heardAt: '2026-12-17T09:57:56.000Z',
  lostAt: null,
  local: null,
  provider: { name: 'gvisor', boundary: 'userspace-kernel', billing: 'own-hardware' },
  labels: [],
  draining: false,
  maxBoxes: 4,
  load: 1.5,
  cpus: 8,
  memoryFree: 9 * 1024 ** 3,
  diskFree: 141 * 1024 ** 3,
  environments: [],
  version: '0.9.3',
  spent: { usd: 41.2, unpriced: 0 },
  boxes: [],
  lost: null,
  ...over,
})

/** A fleet: hetz holds the owner's, Mia's and one nobody claims; studio was lost and both its boxes moved to hetz. */
const fleet: FleetNode[] = [
  node('hetz', {
    environments: ['e1'],
    boxes: [
      box('tade/webhooks'),
      box('vrolta/alerts', {
        person: 'u_3',
        doing: { turn: 'running', wants: false, last: 'Editing alerts.ts' },
      }),
      box('vrolta/moved', { person: 'u_3', movedFrom: 'studio' }),
      box('shop/stray', { claimed: false, working: false }),
    ],
  }),
  node('studio', {
    heardMs: 6 * 60_000,
    heardAt: '2026-12-17T09:50:00.000Z',
    lostAt: '2026-12-17T09:51:00.000Z',
    boxes: [box('tade/old'), box('vrolta/moved', { person: 'u_3' })],
    lost: [
      { task: 'tade/old', state: 'moved', to: 'hetz', why: null },
      { task: 'vrolta/moved', state: 'moved', to: 'hetz', why: null },
    ],
  }),
]

const environments: EnvironmentNow[] = [
  {
    project: 'tade',
    state: 'ready',
    where: null,
    at: '2026-12-17T08:00:00.000Z',
    proposals: 0,
    environment: 'e1',
  },
  {
    project: 'vrolta',
    state: 'failed',
    where: 'pnpm install',
    at: '2026-12-17T07:00:00.000Z',
    proposals: 1,
    environment: null,
  },
]

const as = (user: string, manage: boolean) =>
  fleetOf(fleet, environments, { user, people, owner: 'u_1', manage })

describe('the fleet, as each person may see it', () => {
  it('shows whoever manages the server every box, whose each is, and the month’s spend', () => {
    const read = as('u_2', true)
    expect(read.manage).toBe(true)
    const hetz = read.nodes.find((one) => one.name === 'hetz')!
    expect(hetz).toMatchObject({ held: 4, working: 3, others: 0, spent: { usd: 41.2 } })
    expect(hetz.boxes.map((one) => [one.task, one.whose?.name ?? null, one.yours])).toEqual([
      ['tade/webhooks', 'Amir', false],
      ['vrolta/alerts', 'Mia', false],
      ['vrolta/moved', 'Mia', false],
      ['shop/stray', null, false],
    ])
    expect(hetz.boxes[2]?.movedFrom).toBe('studio')
    // The report's environments are the page's only as the nodes that hold each.
    expect('environments' in hetz).toBe(false)
  })

  it('calls a nameless owner owner, as Records and Grants do, and a name nobody has by its id', () => {
    const nameless: People = {
      ...people,
      users: people.users.map((one) =>
        one.role === 'owner' ? { id: one.id, role: one.role } : one,
      ),
    }
    const read = fleetOf(fleet, environments, {
      user: 'u_2',
      people: nameless,
      owner: 'u_1',
      manage: true,
    })
    const boxes = read.nodes.flatMap((one) => one.boxes)
    expect(boxes.find((one) => one.task === 'tade/webhooks')?.whose).toEqual({
      id: 'u_1',
      name: 'owner',
    })
    expect(boxes.find((one) => one.task === 'vrolta/alerts')?.whose?.name).toBe('Mia')
    const gone = fleetOf([node('far', { boxes: [box('x/y', { person: 'u_9' })] })], [], {
      user: 'u_1',
      people: nameless,
      owner: 'u_1',
      manage: true,
    })
    expect(gone.nodes[0]?.boxes[0]?.whose).toEqual({ id: 'u_9', name: 'u_9' })
  })

  it('shows a member their own boxes, counts the rest, and keeps the money from them', () => {
    const read = as('u_3', false)
    const hetz = read.nodes.find((one) => one.name === 'hetz')!
    expect(hetz.boxes.map((one) => one.task)).toEqual(['vrolta/alerts', 'vrolta/moved'])
    expect(hetz.boxes.every((one) => one.yours)).toBe(true)
    expect(hetz).toMatchObject({ held: 4, others: 2, spent: null })
    const studio = read.nodes.find((one) => one.name === 'studio')!
    expect(studio.lost?.map((one) => one.task)).toEqual(['vrolta/moved'])
    expect(studio.lostOthers).toBe(1)
  })

  it('puts a lost node first, even one whose boxes all moved, which the Inbox leaves out', () => {
    const read = as('u_1', true)
    expect(read.nodes.map((one) => one.name)).toEqual(['studio', 'hetz'])
    expect(read.nodes[0]?.lost?.every((one) => one.state === 'moved')).toBe(true)
    // When it was last seen and when it was taken as lost, so its going is never silent.
    expect(read.nodes[0]).toMatchObject({
      heardAt: '2026-12-17T09:50:00.000Z',
      lostAt: '2026-12-17T09:51:00.000Z',
    })
    expect(nodeState(read.nodes[0]!)).toMatchObject({ word: 'Lost', tone: 'fail' })
    expect(lostCount(read)).toBe(1)
  })

  it('says which nodes up now hold a ready environment, and none for one that failed', () => {
    const read = as('u_1', true)
    expect(read.environments).toEqual([
      {
        project: 'tade',
        state: 'ready',
        where: null,
        at: '2026-12-17T08:00:00.000Z',
        proposals: 0,
        on: ['hetz'],
      },
      {
        project: 'vrolta',
        state: 'failed',
        where: 'pnpm install',
        at: '2026-12-17T07:00:00.000Z',
        proposals: 1,
        on: [],
      },
    ])
  })
})

/** A route context for `user`, as `people.yaml` says their role, with the fleet above and a drain and a build again that record what they were asked. */
function context(
  user: string,
  drained: unknown[][] = [],
  refuse: string | null = null,
  rebuilt: string[] = [],
) {
  const role = people.users.find((one) => one.id === user)?.role ?? null
  const ctx: NodesRouteContext = {
    user,
    may: (act: Act) => role !== null && MAY[role].has(act),
    role,
    people,
    mode: 'team',
    owner: 'u_1',
    fleet: async () => fleet,
    environment: async (project) =>
      project === 'secret'
        ? { state: 'none' }
        : project === 'broken'
          ? Promise.reject(new Error('no repository'))
          : { state: 'ready', environment: 'e1', at: '2026-12-17T08:00:00.000Z', proposals: 0 },
    projects: () => ['tade', 'secret', 'broken'],
    drain: async (...asked) => {
      if (refuse !== null) throw new Error(refuse)
      drained.push(asked)
    },
    rebuild: async (project, by) => {
      if (refuse !== null) throw new Error(refuse)
      rebuilt.push(`${project} as ${by}`)
    },
  }
  return ctx
}

describe('the Boxes & nodes routes, by role', () => {
  it('refuses a viewer the read, in words, and lets a member read', async () => {
    expect(fleetRefusal(context('u_4'))).toMatch(/a viewer starts no work/)
    expect(await fleetRead(context('u_4'))).toMatchObject({ status: 403 })
    expect(fleetRefusal(context('u_9'))).toBe('you do not use this server now')
    const read = await fleetRead(context('u_3'))
    expect(read.status).toBe(200)
    expect((read.body as DeskFleet).manage).toBe(false)
  })

  it('reads only the environments a member may read, and says one that cannot be looked at failed', async () => {
    const member = (await fleetRead(context('u_3'))).body as DeskFleet
    expect(member.environments.map((one) => one.project)).toEqual(['broken', 'tade'])
    expect(member.environments[0]).toMatchObject({
      state: 'failed',
      where: 'looking at it (no repository)',
    })
    const admin = (await fleetRead(context('u_2'))).body as DeskFleet
    expect(admin.environments.map((one) => one.project)).toEqual(['broken', 'secret', 'tade'])
  })

  it('refuses Drain to a member whatever the page offered, and asks the nodes nothing', async () => {
    const drained: unknown[][] = []
    const answered = await drainWrite(context('u_3', drained), { node: 'hetz', draining: true })
    expect(answered).toEqual({
      status: 403,
      body: { why: 'draining a node is for whoever manages the server' },
    })
    expect(drained).toEqual([])
  })

  it('drains as whoever pressed, reads the body as the socket does, and hands a refusal back', async () => {
    const drained: unknown[][] = []
    const yes = await drainWrite(context('u_2', drained), { node: 'hetz', draining: true })
    expect(yes.status).toBe(200)
    expect((yes.body as { said: string }).said).toMatch(/hetz is draining: no new box goes on it/)
    expect(drained).toEqual([['hetz', true, 'u_2']])
    expect(
      await drainWrite(context('u_2', drained), { node: 'Hetz!', draining: true }),
    ).toMatchObject({ status: 400 })
    expect(
      await drainWrite(context('u_2', drained), { node: 'hetz', draining: true, by: 'u_1' }),
    ).toMatchObject({ status: 400 })
    const no = await drainWrite(
      context('u_1', [], 'no node called hetz is linked to this server now'),
      { node: 'hetz', draining: false },
    )
    expect(no).toEqual({
      status: 409,
      body: { why: 'no node called hetz is linked to this server now' },
    })
  })
})

describe('Build again, by role', () => {
  it('refuses a member and a viewer in the rule’s own words, whatever the page offered, and builds nothing', async () => {
    const rebuilt: string[] = []
    expect(rebuildRefusal(context('u_3'))).toBe(
      'a member may not build an environment again: that is the owner’s or an admin’s',
    )
    expect(await rebuildWrite(context('u_3', [], null, rebuilt), { project: 'tade' })).toEqual({
      status: 403,
      body: {
        why: 'a member may not build an environment again: that is the owner’s or an admin’s',
      },
    })
    expect(
      await rebuildWrite(context('u_4', [], null, rebuilt), { project: 'tade' }),
    ).toMatchObject({ status: 403, body: { why: /^a viewer may not build an environment again/ } })
    expect(rebuildRefusal(context('u_9'))).toBe('you do not use this server now')
    expect(rebuilt).toEqual([])
  })

  it('builds again for the owner or an admin, reads only a project the server has, and hands a refusal back', async () => {
    const rebuilt: string[] = []
    const yes = await rebuildWrite(context('u_2', [], null, rebuilt), { project: 'tade' })
    expect(yes).toEqual({
      status: 200,
      body: {
        project: 'tade',
        said: 'tade’s environment is building again: Read again says how it went',
      },
    })
    expect(
      await rebuildWrite(context('u_1', [], null, rebuilt), { project: 'broken' }),
    ).toMatchObject({ status: 200 })
    // Built again as whoever pressed, which `environment_retried` writes down.
    expect(rebuilt).toEqual(['tade as u_2', 'broken as u_1'])
    expect(await rebuildWrite(context('u_1', [], null, rebuilt), { project: 'elsewhere' })).toEqual(
      {
        status: 404,
        body: { why: 'there is no project called elsewhere' },
      },
    )
    expect(await rebuildWrite(context('u_1'), { project: 'tade', by: 'u_2' })).toMatchObject({
      status: 400,
    })
    expect(await rebuildWrite(context('u_1'), {})).toMatchObject({ status: 400 })
    expect(rebuilt).toEqual(['tade as u_2', 'broken as u_1'])
    const no = await rebuildWrite(
      context(
        'u_1',
        [],
        'tade’s environment has not failed, so there is nothing to build again: it is ready',
      ),
      { project: 'tade' },
    )
    expect(no).toEqual({
      status: 409,
      body: {
        why: 'tade’s environment has not failed, so there is nothing to build again: it is ready',
      },
    })
    expect(await rebuildWrite({ ...context('u_1'), rebuild: null }, { project: 'tade' })).toEqual({
      status: 404,
      body: { why: 'this server keeps no environments' },
    })
  })
})

describe('Boxes & nodes’ page, in words', () => {
  const read = as('u_3', false)
  const hetz = read.nodes.find((one) => one.name === 'hetz')!
  const studio = read.nodes.find((one) => one.name === 'studio')!

  it('says a node’s state and line, and draws its slots', () => {
    expect(nodeState(studio)).toMatchObject({ word: 'Lost', tone: 'fail' })
    expect(nodeState(hetz)).toMatchObject({ word: 'Up', tone: 'done' })
    expect(nodeState({ ...hetz, draining: true }).word).toBe('Draining')
    expect(nodeState({ ...hetz, linked: false }).word).toBe('Not linked')
    expect(nodeLine(hetz)).toBe('4 of 4 boxes · load 1.5 of 8 CPUs')
    expect(nodeLine({ ...hetz, local: true, draining: true })).toBe(
      '4 of 4 boxes · load 1.5 of 8 CPUs · this server’s own machine · takes no new box',
    )
    expect(slotsOf(hetz)).toEqual(['w', 'w', 'w', 'i'])
    expect(slotsOf({ maxBoxes: 4, held: 1, working: 0 })).toEqual(['i', '', '', ''])
    expect(slotsOf({ maxBoxes: 64, held: 1, working: 1 })).toBeNull()
    expect(bytesSaid(9.2 * 1024 ** 3)).toBe('9.2 GB')
  })

  it('says a box’s project, whose it is, what it does and where it moved from', () => {
    expect(hetz.boxes.map(boxLine)).toEqual([
      'vrolta · yours · Editing alerts.ts',
      'vrolta · yours · working · moved here from studio',
    ])
    const admin = as('u_2', true).nodes.find((one) => one.name === 'hetz')!
    expect(boxLine(admin.boxes[2]!)).toBe('vrolta · Mia’s · working · moved here from studio')
    expect(boxLine(admin.boxes[3]!)).toBe('shop · no Tade here claims it · idle')
  })

  it('says money it could not price as at least, and none where it is not the reader’s', () => {
    expect(spentSaid({ usd: 41.2, unpriced: 0 })).toBe('$41.20 this month')
    expect(spentSaid({ usd: 3, unpriced: 2 })).toBe('≥ $3.00 this month, 2 calls not priced')
    expect(spentSaid(null)).toBeNull()
  })

  it('says each environment and the fleet in a line', () => {
    const [tade, vrolta] = as('u_1', true).environments
    expect(environmentSaid(tade!).line).toBe('Ready on hetz')
    expect(environmentSaid(vrolta!).line).toBe(
      'Failed at pnpm install · 1 blueprint waiting for Apply',
    )
    expect(fleetLine(read)).toBe('4 of 4 boxes · 1 lost')
  })
})

describe('Boxes & nodes at a real server’s desk', () => {
  const running: Server[] = []
  afterEach(async () => {
    for (const one of running.splice(0)) await one.close()
  })

  it('reads the fleet and the environments as the owner, and Drain and Build again say what is not there', async () => {
    const home = tmp('tade-server-desk-nodes-')
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    running.push(server)
    const url = `http://127.0.0.1:${server.port}`
    // biome-ignore lint/suspicious/noExplicitAny: a JSON answer, read field by field
    const post = async (path: string, body: unknown, token?: string): Promise<any> => {
      const got = await fetch(new URL(path, url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      })
      return { status: got.status, json: await got.json() }
    }
    const passkey = new SoftAuthenticator(-7)
    // biome-ignore lint/suspicious/noExplicitAny: the options a challenge came with
    const ceremony = (options: any) => ({
      challenge: options.challenge as string,
      origin: url,
      rpId: (options.rp?.id ?? options.rpId) as string,
    })
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const create = (await post('/v1/owner/passkey/options', { setup })).json
    await post('/v1/owner/passkey', {
      setup,
      ceremony: create.ceremony,
      credential: passkey.make(ceremony(create.options)),
    })
    const asked = (await post('/v1/desk/passkey/options', {})).json
    passkey.counter++
    const signed = (
      await post('/v1/desk/passkey', {
        ceremony: asked.ceremony,
        assertion: passkey.prove({ ...ceremony(asked.options), counter: passkey.counter }),
        key: makeDeviceKey().publicKey,
        label: 'test browser',
      })
    ).json
    const token = signed.token as string
    expect(token).toBeTruthy()

    expect((await fetch(new URL('/v1/nodes', url))).status).toBe(401)
    const got = await fetch(new URL('/v1/nodes', url), {
      headers: { authorization: `Bearer ${token}` },
    })
    expect(got.status).toBe(200)
    expect(await got.json()).toEqual({ manage: true, nodes: [], environments: [] })

    expect(await post('/v1/nodes/drain', { node: 'hetz', draining: true }, token)).toEqual({
      status: 409,
      json: { why: 'no node called hetz is linked to this server now' },
    })
    // Build again is a route of its own, refused unsigned and answered for a project the server has not.
    expect((await post('/v1/nodes/build', { project: 'shop' })).status).toBe(401)
    expect(await post('/v1/nodes/build', { project: 'shop' }, token)).toEqual({
      status: 404,
      json: { why: 'there is no project called shop' },
    })
  })
})
