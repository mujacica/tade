import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import type { ProjectStanding } from '@tade/protocol/standing'
import { Server } from '@tade/server'
import { NOBODY_LOOKING } from '@tade/server/looks'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { readTaskFile } from '@tade/workbench/tasks'
import { afterEach, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// "Plan then schedule and execute everything from my local tade": where a
// project's queued work, schedules and checks stand on a Tade Server, as its
// own Tade says it over `tade/1` (`look`), and local Tade acting on each with
// the `was` that look carried — a retell, a schedule paused and renamed, its
// checks run — each refused once the screen it came from has moved on. Real:
// the server, its journal, `tade/1`, a linked device, the server's Tade and its
// acting half; the model is the stand-in, and nothing here starts an agent.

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

let n = 0
const key = () => `standing${String(++n).padStart(8, '0')}`

it('says where a project stands on the server, and local Tade acts on each with the `was` it said', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-standing-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-standing-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  ${PROJECT}:`,
      `    root: ${repo.root}`,
      'workers:',
      '  sizes:',
      '    small: openrouter/google/flash',
      '    medium: openai/sol',
      '    large: anthropic/opus',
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

  const key0 = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key0.publicKey,
    label: 'the laptop',
    kind: 'local',
  })
  const local = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key0.privateKey, text),
  })
  closing.push(() => local.close())
  local.connect()
  await local.ready()
  expect(local.welcome?.caps.looks).toBe(true)
  // Before its Tade runs, nothing can be said: in words, never an empty project.
  await expect(local.look(PROJECT)).rejects.toThrow(NOBODY_LOOKING)

  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  // Queued work that waits for its time, set aside so nothing starts it, and a schedule.
  await tade.client.createTask({
    project: PROJECT,
    slug: 'later',
    intent: 'later',
    size: 'small',
    start: { after: [], prompt: 'Look at the refunds.', touches: [], at: '2030-01-02T09:00:00Z' },
    parked: true,
  })
  await tade.client.setSchedule(
    {
      id: 'morning',
      name: 'morning',
      project: PROJECT,
      said: 'ask me how it is going each morning',
      when: { every: '1d' },
      does: { kind: 'ask', prompt: 'How is it going?' },
      missed: 'once',
      by: 'you',
      created: '2026-12-09T08:00:00.000Z',
    },
    'you',
  )
  await tade.heart.live?.refresh()
  const look = (what: string, ok: (standing: ProjectStanding) => boolean) =>
    until(what, async () => {
      await tade.heart.live?.refresh()
      const standing = await local.look(PROJECT)
      return ok(standing) ? standing : null
    })

  const first = await look('the queued work and the schedule', (one) =>
    one.queued.some((each) => each.task === `${PROJECT}/later`),
  )
  expect(first.startSizes).toEqual([
    {
      task: `${PROJECT}/later`,
      current: 'small',
      choices: [
        { size: 'small', model: 'openrouter/google/flash' },
        { size: 'medium', model: 'openai/sol' },
        { size: 'large', model: 'anthropic/opus' },
      ],
    },
  ])
  expect(first.queued).toEqual([
    {
      task: `${PROJECT}/later`,
      told: 'Look at the refunds.',
      cut: 0,
      after: [],
      parked: true,
      // When it starts crosses too, so a row there says it as a row here does.
      at: '2030-01-02T09:00:00.000Z',
      // How it stands there now, by that Tade's own rule: parked is paused.
      state: { kind: 'paused', all: false },
      rev: expect.any(String),
    },
  ])
  const morning = (one: ProjectStanding) => one.schedules.find((each) => each.id === 'morning')
  // What it runs crosses too, so a row there says what it is for.
  expect(morning(first)).toMatchObject({
    name: 'morning',
    kind: 'ask',
    paused: false,
    prompt: 'How is it going?',
  })
  await expect(local.look('elsewhere')).rejects.toThrow(/no project called elsewhere/)

  // Retold with the `was` it said; the same `was` again is a screen that moved on.
  const queued = first.queued[0]!
  const retell = {
    project: PROJECT,
    was: queued.rev,
    task: queued.task,
    change: 'told',
    words: 'Look at the refunds, and the receipts.',
    rev: 0,
  }
  expect((await local.act('retell', { ...retell, key: key() })).outcome).toMatchObject({
    did: true,
  })
  expect((await readTaskFile(home, queued.task))?.start?.prompt).toBe(
    'Look at the refunds, and the receipts.',
  )
  // Once its Tade has read the file again, the same `was` is a screen that moved on.
  await look('the words retold', (one) => one.queued[0]?.told.endsWith('receipts.') === true)
  const again = await local.act('retell', { ...retell, key: key() })
  expect(again.outcome?.did).toBe(false)

  // Paused with its clock's `was`, and renamed with its timer's.
  const schedule = morning(first)!
  const clock = { project: PROJECT, was: schedule.clock, clock: schedule.id, rev: 0 }
  expect(
    (await local.act('clock', { ...clock, change: 'pause', key: key() })).outcome,
  ).toMatchObject({ did: true })
  const paused = await look('the schedule paused', (one) => morning(one)?.paused === true)
  expect(morning(paused)?.clock).not.toBe(schedule.clock)
  expect((await local.act('clock', { ...clock, change: 'resume', key: key() })).outcome?.did).toBe(
    false,
  )
  const renamed = await local.act('timer', {
    project: PROJECT,
    was: morning(paused)!.timer,
    clock: schedule.id,
    change: 'rename',
    name: 'mornings',
    rev: 0,
    key: key(),
  })
  expect(renamed.outcome).toMatchObject({ did: true })
  await look('the schedule renamed', (one) => morning(one)?.name === 'mornings')

  // Its checks: what its own checkout says, and a stale `was` refused.
  const checked = await look('its checks', (one) => one.checks !== null || one.checksSaid !== null)
  if (checked.checks !== null) {
    const stale = await local.act('check', {
      project: PROJECT,
      was: `${checked.checks.rev}-moved`,
      task: '',
      rev: 0,
      key: key(),
    })
    expect(stale.outcome?.did ?? false).toBe(false)
  }

  const task = (await local.glance()).tasks.find((row) => row.task === queued.task)!
  expect(
    await local.act('queue', {
      task: queued.task,
      was: task.rev,
      key: key(),
      rev: 0,
      change: 'start',
      size: 'large',
    }),
  ).toMatchObject({ refused: null, outcome: { did: true } })
  expect(await readTaskFile(home, queued.task)).toMatchObject({ size: 'large', parked: false })
})
