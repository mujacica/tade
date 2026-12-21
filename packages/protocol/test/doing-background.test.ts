import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient, type NodeUplink, type SocketMaker } from '../src/client.ts'
import type { ServerFrame } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import type { LaneDoing } from '../src/node.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A boxed agent between turns with work it left running — a background
// command, a watch — is working, not waiting for you, and only its node can
// say so: what it left running goes on its lane's `doing`. A server older than
// that field reads such a `doing` as malformed and ends the socket, so the node
// sends it only where the welcome says `background`.

const TIMEOUT = 10_000
const LANE = 'demo/one/agent'

let backend: ScriptedBackend
let server: LinkServer
let url: string
let client: LinkClient | null = null

beforeEach(async () => {
  backend = new ScriptedBackend()
  server = await LinkServer.open({ backend })
  url = `http://127.0.0.1:${await server.listen(0)}`
})
afterEach(async () => {
  await client?.close()
  client = null
  await server.close()
})

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + TIMEOUT
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${TIMEOUT} ms`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** A node linked to the server, its sockets counted and its welcome rewritten by `rewrite`. */
async function linkedNode(rewrite: (frame: ServerFrame) => ServerFrame = (frame) => frame) {
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'node', kind: 'node' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const sockets: WebSocket[] = []
  class Watched {
    constructor(at: string) {
      const socket = new WebSocket(at)
      sockets.push(socket)
      Object.defineProperty(socket, 'onmessage', {
        set(read: (message: { data: unknown }) => void) {
          socket.addEventListener('message', (message) => {
            if (typeof message.data !== 'string') return read({ data: message.data })
            read({ data: JSON.stringify(rewrite(JSON.parse(message.data) as ServerFrame)) })
          })
        },
      })
      // biome-ignore lint/correctness/noConstructorReturn: a socket the client drives as its own
      return socket
    }
  }
  let uplink: NodeUplink | null = null
  client = new LinkClient({
    url,
    device: polled.linked.device,
    sign: (text) => signWith(keys.privateKey, text),
    WebSocket: Watched as unknown as SocketMaker,
    node: {
      linked: (up) => {
        uplink = up
      },
      ask: async () => {
        throw new Error('nothing asked here')
      },
      attach: async () => 'no lanes here',
    },
  })
  client.connect()
  await client.ready()
  await until(() => uplink !== null, 'link as a node')
  return { up: uplink as unknown as NodeUplink, sockets }
}

const now: LaneDoing = {
  task: 'demo/one',
  run: 'r_00000001',
  startedAt: 1,
  turn: 'idle',
  inLane: null,
  did: [],
  ends: [{ at: 2, status: 'ok' }],
  background: [
    { kind: 'command', id: 'b1', until: null },
    { kind: 'wakeup', id: 'w1', until: 9_000 },
  ],
}

it('tells a server that takes it what a lane’s agent left running', async () => {
  const { up } = await linkedNode()
  up.doing(LANE, now)
  await until(() => backend.doings.has(LANE), 'the lane told')
  expect(backend.doings.get(LANE)).toEqual(now)
})

it('tells an older server the lane without it, and keeps its socket', async () => {
  const older = (frame: ServerFrame): ServerFrame => {
    if (frame.t !== 'welcome') return frame
    const { background: _, ...caps } = frame.caps
    return { ...frame, caps }
  }
  const { up, sockets } = await linkedNode(older)
  up.doing(LANE, now)
  await until(() => backend.doings.has(LANE), 'the lane told')
  const { background: _, ...without } = now
  expect(backend.doings.get(LANE)).toEqual(without)
  // A second frame after it is heard on the same socket: the first did not end it.
  up.doing(LANE, { ...now, turn: 'running' })
  await until(() => backend.doings.get(LANE)?.turn === 'running', 'the lane told again')
  expect(sockets).toHaveLength(1)
})

it.each([true, false])(
  'keeps the lane linked after an external turn (supported: %s)',
  async (supported) => {
    const { up, sockets } = await linkedNode((frame) => {
      if (supported || frame.t !== 'welcome') return frame
      const caps = { ...frame.caps }
      delete caps.turnExternal
      return { ...frame, caps }
    })
    const end = { at: 3, status: 'aborted' as const }
    up.doing(LANE, { ...now, ends: [...now.ends, { ...end, external: true }] })
    await until(() => backend.doings.has(LANE), 'the aborted turn reported')
    expect(backend.doings.get(LANE)).toEqual({
      ...now,
      ends: [...now.ends, supported ? { ...end, external: true } : end],
    })
    up.doing(LANE, { ...now, turn: 'running' })
    await until(() => backend.doings.get(LANE)?.turn === 'running', 'the next turn reported')
    expect(sockets).toHaveLength(1)
  },
)
