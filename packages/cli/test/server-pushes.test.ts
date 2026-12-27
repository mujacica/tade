import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { NOBODY_PUSHING } from '@tade/server/pushes'
import { readPushes } from '@tade/web'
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

// Where a phone's app is pushed on a Tade Server: said over `tade/1` (`push`),
// kept by the person's own Tade there among its subscriptions, and dropped
// when the phone is revoked on the server. Real: the server, `tade/1`, a phone
// linked by its key, and the server's Tade; nothing is sent to Apple.

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

const token = (n: number) => n.toString(16).padStart(2, '0').repeat(32)

it('keeps a phone’s tokens with the server’s Tade, and pushes it nothing once it is revoked', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-pushes-')
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-pushes-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'projects:',
      `  demo:`,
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
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'the phone',
    kind: 'phone',
  })
  const phone = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key.privateKey, text),
  })
  closing.push(() => phone.close())
  phone.connect()
  await phone.ready()
  expect(phone.welcome?.caps.pushes).toBe(true)
  // Before its Tade runs, nothing is kept: said, never answered as if it were.
  await expect(phone.push({ kind: 'start', token: token(2), sandbox: true })).rejects.toThrow(
    NOBODY_PUSHING,
  )

  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())
  const registered = await phone.push({
    kind: 'register',
    service: 'apns',
    token: token(1),
    sandbox: true,
  })
  expect(registered.did).toBe(true)
  await phone.push({ kind: 'activity', task: null, token: token(3), sandbox: true })
  // Kept under the phone that asked, in the server Tade's own home.
  const read = await readPushes(tade.client.home)
  expect(read.pushes).toMatchObject([{ device: device.id, token: token(1), forgotten: null }])
  expect(read.lives).toMatchObject([{ device: device.id, what: 'activity', token: token(3) }])
  expect(tade.heart.away.pushTokens(device.id).sort()).toEqual([token(1), token(3)])

  // Revoked on the server: pushed nothing at all, at once.
  await server.linked!.revoke(device.id)
  expect(tade.heart.away.pushTokens(device.id)).toEqual([])
})
