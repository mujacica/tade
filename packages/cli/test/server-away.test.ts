import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sessionProof } from '@tade/protocol/frames'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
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

// **Away at a Tade Server's own address, end to end** (Amir, 23 Dec: Away
// replaces the desk at `/`, one login). Real: the server, `tade/1`'s sessions,
// the server's Tade and its own Away — the page a laptop serves, drawn from
// this Tade's own projection — reached at the server's port with the session
// in its cookie. The model is the stand-in, and nothing here starts an agent.

const PROJECT = 'demo'

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

it('serves this Tade’s own Away at the server’s `/`, to a session of the person’s own device', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-away-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-away-pi-')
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
  const origin = server.linked?.originNow ?? ''
  const host = new URL(origin).host

  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  await tade.client.createTask({ project: PROJECT, slug: 'later', intent: 'later', parked: true })
  // Until a look has seen it, looked again after each that has not: on a
  // loaded machine one look came back with the project and none of its tasks —
  // a look whose git ran past its deadline says the project and a warning, not
  // its tasks — and the page then rightly had no task to show. What is tested
  // is the page, so it is asked once Tade has seen the task; the test's own
  // timeout is the ceiling.
  const seenBy = () =>
    tade.heart.live?.world?.projects.some((one) =>
      one.tasks.some((task) => task.id === `${PROJECT}/later`),
    ) === true
  do await tade.heart.live?.refresh()
  while (!seenBy())

  // The page, its worker and its files are Away's now, served to anybody: they carry no data.
  const page = await fetch(`${origin}/`)
  expect(page.status).toBe(200)
  const html = await page.text()
  expect(html).toContain('/assets/next/boot.js')
  // Without a session, nothing of the work.
  const nobody = await fetch(`${origin}/api/devices`, {
    headers: { 'sec-fetch-site': 'same-origin' },
  })
  expect(nobody.status).toBe(401)

  // A device of the person's, whose key alone signs (`local`): the passkey login is the desk's to test.
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'Amir’s laptop browser',
    kind: 'local',
  })
  const challenge = await fetch(`${origin}/v1/sessions/challenge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ device: device.id }),
  })
  const { nonce } = (await challenge.json()) as { nonce: string }
  const minted = await fetch(`${origin}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({
      device: device.id,
      nonce,
      signature: signWith(key.privateKey, sessionProof(origin, device.id, nonce)),
    }),
  })
  expect(minted.status).toBe(204)
  expect(await minted.text()).toBe('')
  const set = minted.headers.get('set-cookie') ?? ''
  expect(set).toContain('HttpOnly')
  expect(set).toContain('SameSite=Strict')
  const cookie = set.split(';')[0] ?? ''

  const asked = (path: string) =>
    fetch(`${origin}${path}`, { headers: { cookie, 'sec-fetch-site': 'same-origin', host } })
  const devices = await asked('/api/devices')
  expect(devices.status).toBe(200)
  const you = ((await devices.json()) as { you: { device: string; passkey: { proven: boolean } } })
    .you
  expect(you.device).toBe(device.id)
  expect(you.passkey.proven).toBe(true)

  // The projection is this Tade's own: its project and its parked work, as a laptop's page shows its own.
  const snapshot = await asked('/api/snapshot')
  expect(snapshot.status).toBe(200)
  const body = (await snapshot.json()) as {
    projects: { name: string }[]
    tasks: { id: string }[]
  }
  expect(body.projects.map((one) => one.name)).toContain(PROJECT)
  expect(body.tasks.map((one) => one.id)).toContain(`${PROJECT}/later`)

  // The server's own routes are its still.
  expect((await fetch(`${origin}/v1/me`)).status).toBe(401)

  // Revoked at the server: refused at the next request.
  await server.linked!.revoke(device.id)
  expect((await asked('/api/snapshot')).status).toBe(401)
  // A server, its Tade and the orchestrator's pi are real processes and real
  // sockets, a few seconds here and many times that on a machine running
  // suites and agents beside it: the suite's own ceiling (`vitest.config.ts`),
  // where a test is stuck rather than slow.
}, 180_000)
