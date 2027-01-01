import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_MARKS, WAITING_GROUP_WORDS, WAITING_GROUPS, WAITING_KINDS } from '@tade/core'
import { LinkClient } from '@tade/protocol/client'
import {
  GLANCE_MARKS,
  GLANCE_WAITING_GROUP_WORDS,
  GLANCE_WAITING_GROUPS,
  GLANCE_WAITING_KINDS,
  GLANCE_WORDS,
  type Glance,
  Glance as GlanceSchema,
} from '@tade/protocol/glance'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { NOBODY_GLANCING } from '@tade/server/glances'
import type { Snapshot } from '@tade/web/protocol'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { afterEach, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { glanceOf, NOT_LOOKED_YET } from '../src/server-glance.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// The server desk's "For you" and a project's queue: what waits on the person
// and how each queue stands on a Tade Server, as its own Tade says it over
// `tade/1` (`glance`) — read off the away view's own projection, so the rows
// are the ones the web Desk draws. Real: the server, its journal, `tade/1`, a
// linked device and the server's Tade; the model is the stand-in, and nothing
// here starts an agent.

const PROJECT = 'demo'

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until<T>(what: string, check: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const found = await check()
    if (found !== null) return found
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

it('holds its marks to the ones the window draws', () => {
  expect([...GLANCE_MARKS]).toEqual([...AGENT_MARKS])
})

it('holds its Inbox kinds, groups and headings to the ones every surface says', () => {
  expect([...GLANCE_WAITING_KINDS]).toEqual([...WAITING_KINDS])
  expect([...GLANCE_WAITING_GROUPS]).toEqual([...WAITING_GROUPS])
  expect(GLANCE_WAITING_GROUP_WORDS).toEqual(WAITING_GROUP_WORDS)
})

it('says nothing before the window has looked, in words', () => {
  expect(glanceOf(null)).toBe(NOT_LOOKED_YET)
})

it('says what waits on the person and how the queue stands, off the projection the Desk draws', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-glance-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-glance-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  ${PROJECT}:`,
      `    root: ${repo.root}`,
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
      '',
    ].join('\n'),
  )
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  closing.push(() => server.close())
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }

  // A device its key alone signs in: a browser holds a session only inside a
  // passkey login (`Desk.loginUntil`), which is the door's to test, not this.
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'the desk',
    kind: 'local',
  })
  const desk = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
  })
  closing.push(() => desk.close())
  desk.connect()
  await desk.ready()
  expect(desk.welcome?.caps.glances).toBe(true)
  expect(desk.welcome?.caps.queuedPages).toBe(true)
  expect(desk.welcome?.caps.finishSaid).toBe(true)
  expect(desk.welcome?.caps.origin).toBe(true)
  expect(desk.welcome?.caps.createdAt).toBe(true)
  expect(desk.welcome?.caps.taskWaits).toBe(true)
  expect(desk.welcome?.caps.gateLooks).toBe(true)
  expect(desk.welcome?.caps.documentGallery).toBe(true)
  expect(desk.welcome?.caps.documentFiles).toBe(true)
  expect(desk.welcome?.caps.documentVersions).toBe(true)
  expect(desk.welcome?.caps.handedOver).toBe(true)
  // Its thread lines are on the thread's own stream, and it keeps no to-do list: each says why.
  expect(desk.welcome?.why.inThread).toBeTruthy()
  expect(desk.welcome?.why.todoParts).toBeTruthy()
  expect(desk.welcome?.why.todoWork).toBeTruthy()
  expect(desk.welcome?.why.todoKept).toBeTruthy()
  expect(desk.welcome?.why.todoLeftOut).toBeTruthy()
  // Before its Tade runs, nothing can be said: in words, never "nothing needs you".
  await expect(desk.glance()).rejects.toThrow(NOBODY_GLANCING)

  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  // Queued work set aside, so nothing starts it: held work, for the person.
  await tade.client.createTask({
    project: PROJECT,
    slug: 'later',
    intent: 'later',
    start: { after: [], prompt: 'Look at the refunds.', touches: [] },
    parked: true,
  })
  const glanced: Glance = await until('the parked work', async () => {
    await tade.heart.live?.refresh()
    const glance = await desk.glance()
    return glance.queue.some((one) => one.task === `${PROJECT}/later`) ? glance : null
  })
  // Every row is the schema's, read by the socket, and the project is said with its counts.
  expect(GlanceSchema.parse(glanced)).toEqual(glanced)
  expect(glanced.projects).toEqual([
    expect.objectContaining({ name: PROJECT, open: true, paused: null }),
  ])
  // The project's revision is the one the away view's `close` compares `was` against.
  expect(glanced.projects[0]?.rev).toBe(tade.heart.away.projectRevOf(PROJECT))
  expect(glanced.projects[0]?.rev).toMatch(/^o1\.c\d+$/)
  // The queue's own state, never a word of the page's: set aside, so `parked`.
  expect(glanced.queue).toEqual([
    {
      task: `${PROJECT}/later`,
      project: PROJECT,
      state: { kind: 'paused', all: false, parked: true },
      order: null,
      place: expect.any(Number),
      waitsOn: [],
      page: {
        madeAt: expect.any(Number),
        finished: [],
        needs: [],
        notBefore: null,
        runs: { size: null, model: expect.any(String) },
        rev: expect.any(String),
      },
      // Its place in the SMART QUEUE's tree, as the window draws it: alone, so at the front.
      tree: {
        parent: null,
        depth: 0,
        ahead: 0,
        by: { kind: 'you', name: 'you' },
        told: 'later',
        at: 0,
      },
    },
  ])
  const own = tade.heart.away.own()
  expect(own).not.toBeNull()
  const parked = glanced.tasks.find((one) => one.task === `${PROJECT}/later`)
  // The task's revision is the one the away view's verbs compare `was` against.
  expect(parked?.rev).toBe(tade.heart.away.taskRevOf(`${PROJECT}/later`))
  expect(parked?.parked).toBe(true)
  // When it was made, down the link to a device that says it reads it (`createdAt`).
  expect(Number.isNaN(Date.parse(parked?.createdAt ?? ''))).toBe(false)

  // A command waiting on the person goes first, cleaned as the away view
  // cleans it and cut to what one glance carries, with the rest counted.
  const snapshot = own as Snapshot
  const row = snapshot.tasks.find((one) => one.id === `${PROJECT}/later`)!
  const long = 'x'.repeat(GLANCE_WORDS + 10)
  const asking = {
    ...row,
    id: `${PROJECT}/asks`,
    name: 'asks',
    parked: false,
    mark: 'needs-you' as const,
    wantsYou: true,
    approval: {
      id: 'ap1',
      tool: 'bash',
      since: '2026-12-10T07:00:00.000Z',
      command: { text: long, notShown: 5 },
    },
  }
  const finished = {
    ...row,
    id: `${PROJECT}/over`,
    name: 'over',
    finished: true,
    finishSaid: { words: 'Refunds are charged once.', more: false },
  }
  const said = glanceOf({ ...snapshot, tasks: [row, finished, asking] }) as Glance
  // A finished task is listed too, last, as the TUI's side and the away view's Agents keep it.
  expect(said.tasks.map((one) => one.task)).toEqual([
    `${PROJECT}/asks`,
    `${PROJECT}/later`,
    `${PROJECT}/over`,
  ])
  // An agent's name is its task's id whole, past where a queued row cuts it.
  const parent = `${PROJECT}/${'long-'.repeat(40)}name`
  const child = { ...row, origin: { kind: 'agent' as const, name: parent } }
  const nested = glanceOf({ ...snapshot, tasks: [child] }) as Glance
  expect(nested.tasks[0]?.origin).toEqual({ kind: 'agent', name: parent })
  expect(GlanceSchema.parse(nested)).toEqual(nested)
  expect(said.tasks[2]?.finishSaid).toBe('Refunds are charged once.')
  // When each was made, as the page's team panel orders them by it.
  expect(said.tasks.map((one) => one.createdAt)).toEqual(
    [asking, row, finished].map((one) => one.createdAt),
  )
  expect(said.tasks[1]).not.toHaveProperty('finishSaid')
  expect(said.tasks[0]?.approval).toEqual({
    id: 'ap1',
    tool: 'bash',
    since: '2026-12-10T07:00:00.000Z',
    command: 'x'.repeat(GLANCE_WORDS),
    notShown: 15,
  })
  expect(GlanceSchema.parse(said)).toEqual(said)
})

// ipax's orchestrator put its questions in ipax's own Inbox, which the person
// never saw from the laptop: its glance carries them, and a question it took
// back is gone from the next one.
it('carries the questions waiting on the person, and drops one its orchestrator withdrew', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-asked-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-asked-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  ${PROJECT}:`,
      `    root: ${repo.root}`,
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
      '',
    ].join('\n'),
  )
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  closing.push(() => server.close())
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'the laptop',
    kind: 'local',
  })
  const laptop = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
  })
  closing.push(() => laptop.close())
  laptop.connect()
  await laptop.ready()
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  await tade.client.log.append({
    type: 'question_asked',
    urgency: 'blocking',
    detail: {
      id: 'q-route',
      question: 'Which model route?',
      options: ['A', 'B'],
      recommended: 0,
      to: 'person',
      by: 'orchestrator',
    },
  })
  const asked = await until('the question', async () => {
    await tade.heart.live?.refresh()
    const glance = await laptop.glance()
    return glance.asked?.some((one) => one.id === 'q-route') ? glance : null
  })
  expect(GlanceSchema.parse(asked)).toEqual(asked)
  expect(asked.asked).toEqual([
    expect.objectContaining({ id: 'q-route', question: 'Which model route?', options: ['A', 'B'] }),
  ])
  await tade.client.log.append({
    type: 'question_withdrawn',
    detail: { id: 'q-route', withdrawing: 'decided it: A' },
  })
  await until('the question gone', async () => {
    await tade.heart.live?.refresh()
    const glance = await laptop.glance()
    return glance.asked?.length === 0 ? glance : null
  })
})
