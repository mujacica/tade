import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient, type LinkState, type SocketMaker } from '../src/client.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A server that cannot read a hello says `malformed` (or `version`). That was
// taken as the end: on 17 Dec a laptop whose hello named `tells` was refused by
// an older ipax, stopped dialling, and stayed "signed out" for two days after
// ipax was upgraded and would have welcomed it. What one side cannot read is two
// builds apart, which an upgrade mends; so it is said, and dialled again.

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

async function until(what: () => boolean, label: string): Promise<void> {
  const by = Date.now() + TIMEOUT
  while (!what()) {
    if (Date.now() > by) throw new Error(`no ${label} within ${TIMEOUT} ms`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

for (const why of ['malformed', 'version'] as const) {
  it(`dials again after the server ends the link as ${why}, and is welcomed once it can read it`, async () => {
    const keys = makeDeviceKey()
    const given = await askToLink({ url, key: keys.publicKey, label: 'laptop', kind: 'local' })
    await server.claim(given.user_code)!.finish(true)
    const polled = await pollOnce(url, given.device_code)
    if (!('linked' in polled)) throw new Error('not linked')
    // The first socket hears the server refuse it, as an older server did; the next goes through.
    let made = 0
    class OlderFirst {
      constructor(at: string) {
        const socket = new WebSocket(at)
        if (made++ === 0) {
          let heard: ((event: MessageEvent) => void) | null = null
          Object.defineProperty(socket, 'onmessage', {
            set(fn: (event: MessageEvent) => void) {
              heard = fn
            },
          })
          socket.addEventListener('open', () => {
            heard?.(new MessageEvent('message', { data: JSON.stringify({ t: 'bye', why }) }))
            socket.close()
          })
        }
        // biome-ignore lint/correctness/noConstructorReturn: a socket the client drives as its own
        return socket
      }
    }
    const said: Array<[LinkState, string | null]> = []
    const backoffs: number[] = []
    client = new LinkClient({
      url,
      device: polled.linked.device,
      sign: (text) => signWith(keys.privateKey, text),
      WebSocket: OlderFirst as unknown as SocketMaker,
      backoff: (attempt) => {
        backoffs.push(attempt)
        return 10
      },
      onState: (state, words) => said.push([state, words]),
    })
    client.connect()
    await until(() => made >= 2, 'second dial')
    await client.ready()
    expect(client.status).toBe('open')
    expect(said.map(([state]) => state)).not.toContain('closed')
    expect(said.map(([state]) => state)).not.toContain('revoked')
    expect(said).toContainEqual([
      'offline',
      `the server ended the link: ${why} — this Tade and the server may be on different versions; trying again`,
    ])
    // Asked again at the slowest pace, never hammered.
    expect(backoffs[0]).toBeGreaterThanOrEqual(7)
  })
}
