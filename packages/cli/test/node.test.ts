import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import { Server } from '@tade/server'
import { afterEach, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

// `tade node` as a service manager runs it: the real binary, linked to a real
// server in this process, answering what the server asks over tade/1.

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

interface Ran {
  child: ChildProcess
  out: () => string
  err: () => string
  exited: Promise<number | null>
}

const started: Ran[] = []
const servers: Server[] = []
afterEach(async () => {
  for (const { child } of started.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
  for (const one of servers.splice(0)) await one.close().catch(() => {})
})

function tade(args: string[], env: Record<string, string> = {}): Ran {
  const child = spawn(process.execPath, [bin, ...args], {
    env: { ...process.env, TADE_HOME: tmp('tade-local-'), NOTIFY_SOCKET: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
    out += chunk
  })
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
    err += chunk
  })
  const exited = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)))
  const ran = { child, out: () => out, err: () => err, exited }
  started.push(ran)
  return ran
}

async function until(what: string, ok: () => boolean, ran: Ran): Promise<void> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    if (ok()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`timed out waiting for ${what}; it printed:\n${ran.err()}`)
}

it('prints the unit it runs under, and writes nothing', async () => {
  const ran = tade([
    'node',
    'unit',
    '--home',
    '/var/lib/tade-node',
    '--exec',
    '/usr/bin/tade node run',
  ])
  expect(await ran.exited).toBe(0)
  expect(ran.out()).toContain('ExecStart=/usr/bin/tade node run')
  expect(ran.out()).toContain('KillMode=mixed')
  // Its keys are read by the node itself, at every call, never once by the unit.
  expect(ran.out()).not.toContain('EnvironmentFile')
})

it('refuses to run a node linked to no server, and says how to link it', async () => {
  const home = tmp('tade-node-home-')
  const ran = tade(['node', 'run', '--home', home, '--provider', 'none'])
  expect(await ran.exited).toBe(1)
  expect(ran.err()).toContain(`run tade node link <url> --home ${home} first`)
})

it('runs a linked node: welcomed by its server, asked what it holds, and stopped by a signal', async () => {
  const server = await Server.open({
    home: tmp('tade-node-server-'),
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  servers.push(server)
  const url = `http://127.0.0.1:${server.port}`
  // Linked as the person would approve it at the desk.
  const key = makeDeviceKey()
  const device = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: 'ipax',
    kind: 'node',
  })
  const home = tmp('tade-node-home-')
  await keepLinked(join(home, 'master'), {
    name: 'ipax',
    url,
    device: device.id,
    user: server.owner,
    key,
    linked: new Date().toISOString(),
  })
  const ran = tade(['node', 'run', '--home', home, '--provider', 'none'], {
    TADE_NODE_KEY_ANTHROPIC: 'sk-ant-api03-FAKE-cli-node',
  })
  await until('the node linked', () => server.nodes.linked.includes(device.id), ran)
  expect(ran.err()).toContain('boxes from none (none)')
  expect(await server.nodes.of(device.id)?.ask('boxes', {})).toEqual({ boxes: [] })
  // Nothing it was given is said back.
  expect(ran.err()).not.toContain('FAKE-cli-node')
  ran.child.kill('SIGTERM')
  expect(await ran.exited).toBe(0)
  expect(ran.out()).toBe('')
  expect(ran.err()).toContain('its boxes are left as they are')
  await until('the node gone from its server', () => server.nodes.linked.length === 0, ran)
}, 60_000)

it('links a node to a server on this machine through its socket, with no code to approve', async () => {
  const serverHome = tmp('tade-node-local-server-')
  const server = await Server.open({
    home: serverHome,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  servers.push(server)
  const home = tmp('tade-node-local-home-')
  const ran = tade([
    'node',
    'link',
    '--local',
    serverHome,
    '--home',
    home,
    '--name',
    'ipax',
    '--json',
  ])
  expect(await ran.exited).toBe(0)
  const said = JSON.parse(ran.out()) as { name: string; url: string; device: string }
  expect(said).toEqual({
    name: 'ipax',
    url: `http://127.0.0.1:${server.port}`,
    device: said.device,
  })
  const devices = server.linked!.devicesOf(server.owner)
  expect(devices.find((one) => one.id === said.device)).toMatchObject({
    kind: 'node',
    label: 'ipax',
  })
  // Kept as a node linked any other way is, so `tade node run` dials it.
  const { readLinked } = await import('@tade/protocol/linked')
  expect(await readLinked(join(home, 'master'))).toMatchObject({
    device: said.device,
    url: said.url,
  })
  // And once is enough: a second link is refused, and nothing more is enrolled.
  const again = tade(['node', 'link', '--local', serverHome, '--home', home])
  expect(await again.exited).not.toBe(0)
  expect(again.err()).toContain('linked to a server already')
  expect(server.linked!.devicesOf(server.owner)).toHaveLength(devices.length)
}, 60_000)

it('links a second node with no name as node-2, keeps that name, and says why', async () => {
  const serverHome = tmp('tade-node-names-server-')
  const server = await Server.open({
    home: serverHome,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0 },
  })
  servers.push(server)
  const { readLinked } = await import('@tade/protocol/linked')
  const homes = [tmp('tade-node-names-one-'), tmp('tade-node-names-two-')]
  const said: Array<{ name: string; device: string }> = []
  const errs: string[] = []
  for (const home of homes) {
    const ran = tade(['node', 'link', '--local', serverHome, '--home', home, '--json'])
    expect(await ran.exited).toBe(0)
    said.push(JSON.parse(ran.out()) as { name: string; device: string })
    errs.push(ran.err())
  }
  expect(said.map((one) => one.name)).toEqual(['node', 'node-2'])
  expect(errs[0]).not.toContain('linked to that server already')
  expect(errs[1]).toContain(
    'A node called node is linked to that server already, so this one is called node-2 there.',
  )
  // What the node calls itself is what its server does, so its journal is taken as its own.
  expect(await readLinked(join(homes[1] as string, 'master'))).toMatchObject({
    name: 'node-2',
    device: said[1]?.device,
  })
  expect(
    server.linked
      ?.devicesOf(server.owner)
      .filter((one) => one.kind === 'node')
      .map((one) => one.label),
  ).toEqual(['node', 'node-2'])
}, 60_000)

it('runs a node linked through the socket of a server with a public origin', async () => {
  // ipax: the server is reached at https://next… behind Caddy and checks every
  // proof against that origin, while its node dials it on loopback. A node that
  // signed for the address it dialled was refused every session (401).
  const serverHome = tmp('tade-node-public-server-')
  const server = await Server.open({
    home: serverHome,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0, origin: 'https://next.tade.example' },
  })
  servers.push(server)
  const home = tmp('tade-node-public-home-')
  const linked = tade(['node', 'link', '--local', serverHome, '--home', home, '--json'])
  expect(await linked.exited).toBe(0)
  const { device } = JSON.parse(linked.out()) as { device: string }
  const ran = tade(['node', 'run', '--home', home, '--provider', 'none'])
  await until('the node linked', () => server.nodes.linked.includes(device), ran)
  expect(ran.err()).not.toContain('would not mint a session')
  // It dials loopback and signs for the origin the server checks.
  const { readLinked } = await import('@tade/protocol/linked')
  expect(await readLinked(join(home, 'master'))).toMatchObject({
    url: `http://127.0.0.1:${server.port}`,
    origin: 'https://next.tade.example',
  })
  ran.child.kill('SIGTERM')
  expect(await ran.exited).toBe(0)
}, 60_000)

it('says why a node cannot link through the socket of a server that takes no devices', async () => {
  const serverHome = tmp('tade-node-local-nolisten-')
  servers.push(await Server.open({ home: serverHome, journal: { batch: { events: 64, ms: 1 } } }))
  const ran = tade(['node', 'link', '--local', serverHome, '--home', tmp('tade-node-local-none-')])
  expect(await ran.exited).not.toBe(0)
  expect(ran.err()).toContain('takes no devices')
  const named = tade([
    'node',
    'link',
    '--local',
    serverHome,
    '--name',
    'Not a name!',
    '--home',
    tmp('tade-node-local-named-'),
  ])
  expect(await named.exited).not.toBe(0)
  expect(named.err()).toContain('lower case letters, digits and dashes')
}, 60_000)
