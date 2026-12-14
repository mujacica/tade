import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient, type LinkState, type SocketMaker } from '../src/client.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A dial with no deadline waited for ever. On ipax (14 Dec) the node dialled
// while its server was being restarted and stayed `connecting`, with nothing
// said after it, until somebody restarted the node: no boxes were reopened and
// nothing started. A dial now gives up after `dialMs`, says why, and tries again.

const DIAL_MS = 300
const TIMEOUT = 10_000

let server: LinkServer
let url: string
let client: LinkClient | null = null

beforeEach(async () => {
  server = await LinkServer.open({ backend: new ScriptedBackend() })
  url = `http://127.0.0.1:${await server.listen(0)}`
})
afterEach(async () => {
  await client?.close()
  client = null
  await server.close()
})

async function link(): Promise<{ device: string; privateKey: string }> {
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'node', kind: 'node' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  return { device: polled.linked.device, privateKey: keys.privateKey }
}

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + TIMEOUT
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${TIMEOUT} ms`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function dialling(
  me: { device: string; privateKey: string },
  extra: { fetch?: typeof fetch; WebSocket?: SocketMaker },
  said: Array<[LinkState, string | null]>,
): LinkClient {
  const made = new LinkClient({
    url,
    device: me.device,
    sign: (text) => signWith(me.privateKey, text),
    dialMs: DIAL_MS,
    backoff: () => 10,
    onState: (state, why) => said.push([state, why]),
    ...extra,
  })
  made.connect()
  return made
}

it('gives up a session request the server never answers, says so, and dials again', async () => {
  const me = await link()
  let asked = 0
  // The first dial's requests hang until they are aborted; the next go through.
  const hanging: typeof fetch = (input, init) => {
    asked++
    if (asked > 1) return fetch(input, init)
    return new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
    })
  }
  const said: Array<[LinkState, string | null]> = []
  client = dialling(me, { fetch: hanging }, said)
  await client.ready()
  expect(said).toContainEqual(['offline', `the server did not answer within ${DIAL_MS}ms`])
  expect(client.status).toBe('open')
})

it('closes a socket the server never welcomes, says so, and dials again', async () => {
  const me = await link()
  const sockets: WebSocket[] = []
  // The first socket opens and hears nothing: whatever the server says is dropped.
  class Deaf {
    constructor(at: string) {
      const socket = new WebSocket(at)
      const deaf = sockets.length === 0
      sockets.push(socket)
      if (deaf)
        Object.defineProperty(socket, 'onmessage', {
          set() {},
        })
      // biome-ignore lint/correctness/noConstructorReturn: a socket the client drives as its own
      return socket
    }
  }
  const said: Array<[LinkState, string | null]> = []
  client = dialling(me, { WebSocket: Deaf as unknown as SocketMaker }, said)
  await until(() => sockets.length >= 2, 'second dial')
  await client.ready()
  expect(said).toContainEqual(['offline', `the server did not answer within ${DIAL_MS}ms`])
  expect(client.status).toBe('open')
})

it('leaves a welcomed link alone past the deadline', async () => {
  const me = await link()
  const said: Array<[LinkState, string | null]> = []
  client = dialling(me, {}, said)
  await client.ready()
  // Past the dial's deadline, three times over: still the one link, never offline.
  const by = Date.now() + DIAL_MS * 3
  await until(() => Date.now() > by, 'the deadline to pass')
  expect(client.status).toBe('open')
  expect(said.map(([state]) => state)).not.toContain('offline')
})
