import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { DevicesSaid, ListsSaid, NotesSaid, PlainSaid, SkillsSaid } from '@tade/protocol/pages'
import { ChecksSaid } from '@tade/protocol/trees'
import { UsageSaid } from '@tade/protocol/usage'
import { Server } from '@tade/server'
import type { BoxedAgents } from '@tade/workbench/boxed'
import { afterEach, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  type StandIn,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { openServerTade, type ServerTade } from '../src/server-tade.ts'

// What a phone reads of a Tade Server's own work and pages, from the person's own Tade held
// there (`heart.away.readsHere()`): a project's checks and usage over a window (`trees`, `usage`),
// a settings group, the notes, the slash list, the extensions' sections and the person's devices —
// the very reads a laptop answers — and a nudge when what a glance shows moves (`changed`). Real:
// the server, its journal, `tade/1`, a linked device and the server's Tade; the model is the
// stand-in, and nothing here starts an agent.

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

it('reads its own trees, usage and pages for a phone, and nudges it when a glance moves', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-pages-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-pages-pi-')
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
    label: 'the phone',
    kind: 'phone',
  })
  let nudged = 0
  const phone = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
    onChanged: () => {
      nudged++
    },
  })
  closing.push(() => phone.close())
  phone.connect()
  await phone.ready()
  // Every one of them said, before its Tade runs too: the reads wait on it in words.
  for (const cap of [
    'trees',
    'usage',
    'plainPages',
    'notes',
    'skills',
    'answers',
    'chatFind',
    'saidFind',
    'lists',
    'docComments',
    'documentDownloads',
    'devices',
    'changed',
  ] as const)
    expect(phone.welcome?.caps[cap], cap).toBe(true)
  // A share is the laptop's that made it, and a server opens no project from a device: said why.
  expect(phone.welcome?.caps.roots).toBe(false)
  expect(phone.welcome?.why.roots).toBeTruthy()
  expect(phone.welcome?.caps.documentShares).toBe(false)
  expect(phone.welcome?.why.documentShares).toContain('the laptop that made it')
  expect(phone.welcome?.caps.shareEdits).toBe(false)
  expect(phone.welcome?.why.shareEdits).toContain('the laptop that made it')
  expect(phone.welcome?.caps.linkAddress).toBe(false)
  expect(phone.welcome?.why.linkAddress).toContain('its own address')
  // A background job's command and output are one machine's own.
  expect(phone.welcome?.caps.jobOpen).toBe(false)
  expect(phone.welcome?.why.jobOpen).toContain('its own machine')
  const read = (name: string, task: string, query = '') =>
    phone.read('here', { name: name as never, task, n: null, query })
  // The devices are the server's own list, whatever runs.
  const devices = DevicesSaid.parse(JSON.parse((await read('devices', 'here')).body ?? '{}'))
  expect(devices.devices.map((one) => [one.label, one.you])).toEqual([['the phone', true]])

  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  tade.client.remember('the refunds service retries three times', null, 'you')

  const body = async (name: string, task: string, query = '') => {
    const got = await until(`a ${name} read`, async () => {
      const one = await read(name, task, query)
      return one.body === null ? null : one
    })
    return JSON.parse(got.body ?? '{}') as unknown
  }
  // A project's checks, with the revision `check` and `overrule` compare, `unknown` never green.
  const checks = ChecksSaid.parse(await body('tree', PROJECT, 'kind=checks'))
  expect(['pass', 'fail', 'unknown']).toContain(checks.state)
  // Usage over a window, grouped as the Spend panel's tabs.
  const usage = UsageSaid.parse(await body('usage', 'here', 'window=7d&by=project'))
  expect([usage.window, usage.by]).toEqual(['7d', 'project'])
  // A settings group as the window draws it, each row it may change with its `was`.
  const group = PlainSaid.parse(await body('plain', 'settings', 'at=agents'))
  expect(group.parts.flatMap((part) => part.rows).length).toBeGreaterThan(0)
  // No path of the server's goes to a phone, whatever page it is.
  expect(JSON.stringify(group)).not.toContain(home)
  const notes = NotesSaid.parse(await body('notes', 'here'))
  expect(notes.notes.map((one) => one.text)).toContain('the refunds service retries three times')
  SkillsSaid.parse(await body('skills', 'here'))
  ListsSaid.parse(await body('lists', 'here'))
  // A project the server does not have is said to have no tree, never another's checks.
  const none = ChecksSaid.parse(await body('tree', 'elsewhere', 'kind=checks'))
  expect([none.tree, none.checks]).toEqual([null, []])

  // And told when what its glance shows has moved, rather than glancing every five seconds.
  const before = nudged
  await tade.client.createTask({
    project: PROJECT,
    slug: 'later',
    intent: 'later',
    start: { after: [], prompt: 'Look at the refunds.', touches: [] },
    parked: true,
  })
  await until('a nudge', async () => {
    await tade.heart.live?.refresh()
    tade.heart.away.beat()
    return nudged > before ? true : null
  })
})
