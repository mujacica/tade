import { writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { loadConfig } from '@tade/core'
import { brokerFor } from '@tade/orchestrator'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import type { PlainPage, PlainPress, WebPlain } from '@tade/web'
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
      if (url.pathname === '/mcp') {
        if (req.method === 'DELETE') {
          res.writeHead(204)
          return res.end()
        }
        const asked = JSON.parse(await body()) as { id?: number; method?: string }
        if (asked.method === 'initialize') {
          return json({
            jsonrpc: '2.0',
            id: asked.id,
            result: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              serverInfo: { name: 'hosted', version: '1' },
            },
          })
        }
        if (asked.method === 'tools/list') {
          return json({
            jsonrpc: '2.0',
            id: asked.id,
            result: {
              tools: [{ name: 'search', description: 'Find.', inputSchema: { type: 'object' } }],
            },
          })
        }
        res.writeHead(202)
        return res.end()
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

/** The same plain projection the away listener hands its routes. */
async function plainPage(tade: ServerTade, at: string): Promise<PlainPage> {
  const half = (tade.heart.away as unknown as { plainHalf(): { plain: WebPlain } }).plainHalf()
  return half.plain.read('extensions', { at, find: '', from: 0 })
}

function pressIn(page: PlainPage, name: string, words: string): PlainPress {
  const press = page.parts
    .flatMap((part) => [...part.presses, ...part.rows.flatMap((row) => row.presses)])
    .find((one) => one.words === words && one.typed.name === name)
  if (!press) throw new Error(`no ${words} press on ${name}`)
  return press
}

async function pressed(device: LinkClient, press: PlainPress) {
  return device.act(press.verb, {
    machine: 'here',
    ...press.typed,
    was: press.was,
    key: key(),
    rev: 0,
  })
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

it('lets the owner turn a tool server off and on through the held heart’s write path', async () => {
  const home = tmp('tade-server-connect-owner-')
  const fake = await fakeAuthorization()
  closing.push(() => fake.close())
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-connect-owner-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
      'orchestrator:',
      `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
      'mcp:',
      '  servers:',
      '    hosted:',
      '      enabled: true',
      '      transport: http',
      `      url: ${fake.origin}/mcp`,
      '      auth: none',
      '',
    ].join('\n'),
  )
  // A real answer from the server, so all of what turning it on would bring
  // is known and can be shown before the press.
  const loaded = await loadConfig(join(home, 'config.yaml'))
  if (!loaded.ok) throw new Error('the test config did not load')
  const broker = brokerFor({ config: loaded.config, home })
  await broker.warm()
  await broker.close()

  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  closing.push(() => server.close())
  const key0 = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key0.publicKey,
    label: 'the owner’s phone',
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
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade = await openServerTade({ server, agents: boxes, trouble: () => {} })
  closing.push(() => tade.close())

  const off = pressIn(await plainPage(tade, 'one/server/hosted'), 'hosted', 'Turn it off')
  expect(off.off).toBe('')
  const turnedOff = await pressed(device1, off)
  expect(turnedOff.refused).toBeNull()
  expect(turnedOff.outcome).toMatchObject({ did: true, rev: 'soff' })
  let read = await loadConfig(join(home, 'config.yaml'))
  expect(read.ok && read.config.mcp.servers.hosted?.enabled).toBe(false)

  const on = pressIn(await plainPage(tade, 'on/server/hosted'), 'hosted', 'Turn it on')
  expect(on.off).toBe('')
  const turnedOn = await pressed(device1, on)
  expect(turnedOn.refused).toBeNull()
  expect(turnedOn.outcome?.did).toBe(true)
  read = await loadConfig(join(home, 'config.yaml'))
  expect(read.ok && read.config.mcp.servers.hosted?.enabled).toBe(true)
  await vi.waitFor(async () => {
    const changes = await tade.client.events({ types: ['config_changed'] })
    expect(changes.filter((one) => one.detail?.path === 'mcp.servers.hosted.enabled').length).toBe(
      2,
    )
  })
}, 120_000)

it('shows a member the switch disabled with why, and refuses their crafted press', async () => {
  const home = tmp('tade-server-connect-member-')
  const fake = await fakeAuthorization()
  closing.push(() => fake.close())
  const standIn: StandIn = await startStandIn()
  closing.push(() => standIn.close())
  const piDir = tmp('tade-server-connect-member-pi-')
  writeStandInModels(piDir, standIn.url)
  vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
  closing.push(async () => vi.unstubAllEnvs())
  writeFileSync(
    join(home, 'config.yaml'),
    [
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
  await server.team.setMode(server.owner, 'team')
  const member = await server.team.accept(
    (await server.team.invite(server.owner, { role: 'member' })).secret,
  )
  const key0 = makeDeviceKey()
  const device = await server.linked!.enrol(member.id, {
    key: key0.publicKey,
    label: 'the member’s phone',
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
  const boxes: BoxedAgents = {
    start: async () => {
      throw new Error('no agent is started here')
    },
    stop: async () => true,
  }
  const tade = await openServerTade({
    server,
    user: member.id,
    agents: boxes,
    trouble: () => {},
  })
  closing.push(() => tade.close())

  const reason = 'Only the server’s owner can turn tool servers on or off.'
  const page = await plainPage(tade, 'one/server/hosted')
  const off = pressIn(page, 'hosted', 'Turn it off')
  expect(off.off).toBe(reason)
  expect(pressIn(page, 'hosted', 'Connect').off).toBe('')
  const refused = await pressed(device1, off)
  expect(refused.refused).toContain('owner')
  const read = await loadConfig(join(home, 'config.yaml'))
  expect(read.ok && read.config.mcp.servers.hosted?.enabled).toBe(true)
}, 120_000)
