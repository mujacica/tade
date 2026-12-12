import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient, type LinkState, type SocketMaker } from '../src/client.ts'
import type { ServerFrame } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A session lapses every `SESSION_MS`, and the server ends a socket with its
// session. Renewing by redialling dropped a node's link every hour, and with it
// every lane it carried and every tool call in flight; a session renewed on the
// open socket (`renew`) drops nothing.

/** Long enough to see a renewal or two, short enough that the test is quick. */
const SESSION_MS = 2_500
/** The client renews a second into each session: the shortest it waits. */
const RENEW_BEFORE_MS = SESSION_MS - 1_000
const TIMEOUT = 10_000

let server: LinkServer
let url: string
let client: LinkClient | null = null

beforeEach(async () => {
  server = await LinkServer.open({ backend: new ScriptedBackend(), sessionMs: SESSION_MS })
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

/** Every socket the client opens, and every frame the server sent on them. */
function watched(rewrite: (frame: ServerFrame) => ServerFrame = (frame) => frame) {
  const sockets: WebSocket[] = []
  const heard: ServerFrame[] = []
  class Watched {
    constructor(at: string) {
      const socket = new WebSocket(at)
      sockets.push(socket)
      // The client reads frames through `onmessage`: what it is handed is what was heard, rewritten.
      Object.defineProperty(socket, 'onmessage', {
        set(read: (message: { data: unknown }) => void) {
          socket.addEventListener('message', (message) => {
            if (typeof message.data !== 'string') return read({ data: message.data })
            const frame = rewrite(JSON.parse(message.data) as ServerFrame)
            heard.push(frame)
            read({ data: JSON.stringify(frame) })
          })
        },
      })
      // biome-ignore lint/correctness/noConstructorReturn: a socket the client drives as its own
      return socket
    }
  }
  return { sockets, heard, maker: Watched as unknown as SocketMaker }
}

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + TIMEOUT
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${TIMEOUT} ms`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

function linkedClient(
  me: { device: string; privateKey: string },
  maker: SocketMaker,
  states: LinkState[],
): LinkClient {
  const made = new LinkClient({
    url,
    device: me.device,
    sign: (text) => signWith(me.privateKey, text),
    WebSocket: maker,
    renewBeforeMs: RENEW_BEFORE_MS,
    onState: (state) => states.push(state),
  })
  made.connect()
  return made
}

it('renews a session on the open socket, past the end of the one it opened on', async () => {
  const me = await link()
  const { sockets, heard, maker } = watched()
  const states: LinkState[] = []
  client = linkedClient(me, maker, states)
  await client.ready()
  const opened = Date.parse(
    (heard.find((frame) => frame.t === 'welcome') as Extract<ServerFrame, { t: 'welcome' }>).until,
  )
  // Three renewals a second apart outlast the first session's end, which would have ended the socket.
  await until(() => heard.filter((frame) => frame.t === 'renewed').length >= 3, 'third renewal')
  const renewed = heard.filter((frame) => frame.t === 'renewed')
  expect(Date.parse(renewed.at(-1)!.until)).toBeGreaterThan(opened)
  expect(sockets).toHaveLength(1)
  expect(states).not.toContain('offline')
  expect(client.status).toBe('open')
})

it('redials to renew at a server whose welcome does not say renew', async () => {
  const me = await link()
  const older = watched((frame) => {
    if (frame.t !== 'welcome') return frame
    const { renew: _, ...caps } = frame.caps
    return { ...frame, caps }
  })
  const states: LinkState[] = []
  client = linkedClient(me, older.maker, states)
  await client.ready()
  await until(() => older.sockets.length >= 2, 'redial')
  await client.ready()
  expect(older.heard.some((frame) => frame.t === 'renewed')).toBe(false)
})

it('redials when a renewal cannot be minted, and says why', async () => {
  const me = await link()
  const { sockets, maker } = watched()
  let minted = 0
  const said: Array<string | null> = []
  client = new LinkClient({
    url,
    device: me.device,
    sign: (text) => signWith(me.privateKey, text),
    WebSocket: maker,
    renewBeforeMs: RENEW_BEFORE_MS,
    // The dial's session is minted; the renewal's is refused, as a server that is busy refuses it.
    fetch: async (input, init) => {
      if (String(input).endsWith('/v1/sessions') && ++minted === 2)
        return new Response('{}', { status: 503 })
      return fetch(input, init)
    },
    onState: (state, why) => {
      if (state === 'offline') said.push(why)
    },
  })
  client.connect()
  await client.ready()
  await until(() => sockets.length >= 2, 'redial')
  expect(said[0]).toMatch(/^its session could not be renewed: .*503/)
})

/** A socket on the server, said `hello` with `token` and welcomed. */
async function socketWith(token: string): Promise<{ socket: WebSocket; heard: ServerFrame[] }> {
  const at = new URL('/v1/link', url)
  at.protocol = 'ws:'
  const socket = new WebSocket(at)
  const heard: ServerFrame[] = []
  socket.addEventListener('message', (message) =>
    heard.push(JSON.parse(String(message.data)) as ServerFrame),
  )
  await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))
  socket.send(JSON.stringify({ t: 'hello', v: 'tade/1', session: token, caps: {}, why: {} }))
  await until(() => heard.some((frame) => frame.t === 'welcome'), 'welcome')
  return { socket, heard }
}

it('takes only a session of the same device, and ends the socket on any other', async () => {
  const me = await link()
  const other = await link()
  const { socket, heard } = await socketWith(server.sessionFor(me.device).token)
  const welcome = heard[0] as Extract<ServerFrame, { t: 'welcome' }>
  expect(welcome.caps.renew).toBe(true)

  const mine = server.sessionFor(me.device)
  socket.send(JSON.stringify({ t: 'renew', session: mine.token }))
  await until(() => heard.some((frame) => frame.t === 'renewed'), 'renewed')
  expect(heard.find((frame) => frame.t === 'renewed')).toEqual({ t: 'renewed', until: mine.until })

  const closed = new Promise((resolve) => socket.addEventListener('close', resolve, { once: true }))
  socket.send(JSON.stringify({ t: 'renew', session: server.sessionFor(other.device).token }))
  await closed
  expect(heard.at(-1)).toEqual({ t: 'bye', why: 'no_session' })
})
