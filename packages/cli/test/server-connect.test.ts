import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { LinkClient } from '@tade/protocol/client'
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

// A device's Connect on Away's Tool servers row, on a Tade Server whose own
// Tade holds it: the act rides `tade/1` to the held Tade's acting half, whose
// screenless face now answers the page and begins the sign-in through the
// server's own door (`mcp-oauth.ts`) — the one the desk's Setup row presses —
// begun for the asking user, against a fake authorization server that is
// really listening. Real: the server, its journal, `tade/1`, a linked device,
// the server's Tade and its acting half; the model is the stand-in, and
// nothing here starts an agent.

const PROJECT = 'demo'

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

let n = 0
const key = () => `connect${String(++n).padStart(8, '0')}`

/** A fake authorization server on loopback: discovery, registration, authorize. */
async function fakeAuthorization(): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const body = (): Promise<string> =>
      new Promise((resolve) => {
        let read = ''
        req.on('data', (chunk) => (read += chunk))
        req.on('end', () => resolve(read))
      })
    void (async () => {
      if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return json({ resource: `${origin}/mcp`, authorization_servers: [origin] })
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
        })
      }
      if (url.pathname === '/register' && req.method === 'POST') {
        const sent = JSON.parse(await body()) as { redirect_uris?: string[] }
        return json({ client_id: 'client-1', redirect_uris: sent.redirect_uris })
      }
      return json({ error: 'not here' }, 404)
    })().catch(() => json({ error: 'broke' }, 500))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const at = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${at.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

it('begins a tool server’s sign-in through the server’s own door, from a device’s Connect on the held Tade', async () => {
  const repo = mkrepo()
  repo.commit('first')
  const home = tmp('tade-server-connect-')
  const fake = await fakeAuthorization()
  closing.push(() => fake.close())
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-connect-pi-')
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
      'mcp:',
      '  servers:',
      '    hosted:',
      '      enabled: true',
      '      transport: http',
      `      url: ${fake.origin}/mcp`,
      '      auth: oauth',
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
    label: 'the phone',
    kind: 'local',
  })
  const device1 = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: device.id,
    sign: (text) => signWith(key0.privateKey, text),
  })
  closing.push(() => device1.close())
  device1.connect()
  await device1.ready()

  const tade: ServerTade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())

  // The connect the row's press sends, with the `was` the row carried: no
  // sign-in kept yet.
  const connect = (name: string, was: string) =>
    device1.act('connect', { machine: 'here', name, was, key: key(), rev: 0 })
  const begun = await connect('hosted', 'unsigned')
  expect(begun.refused).toBeNull()
  expect(begun.outcome).toMatchObject({ did: true, rev: 'unsigned' })
  // The answer is the address the person's browser is sent to, begun through
  // the server's own door for the asking user.
  expect(begun.outcome?.said).toContain(`${fake.origin}/authorize`)
  expect(begun.outcome?.said).toContain('hosted')

  // A screen that moved on is answered before the door is asked again.
  const stale = await connect('hosted', 'signed')
  expect(stale.outcome).toMatchObject({ did: false, rev: 'unsigned' })
  // No such server that signs in through a browser.
  const none = await connect('nowhere', 'unsigned')
  expect(none.outcome).toMatchObject({ did: false, rev: 'gone' })
})
