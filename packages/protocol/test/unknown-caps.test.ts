import { afterEach, beforeEach, expect, it } from 'vitest'
import { LinkClient, type LinkState } from '../src/client.ts'
import { type Capability, ClientFrame, PROTOCOL, ServerFrame } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// A side newer than the one it talks to names capabilities the older never
// heard of. Refusing them ended a laptop's hello as `malformed`, so a laptop
// updated before its Server could not link at all; a name not known is a
// capability not had, and is dropped.

const SESSION = 'x'.repeat(43)

it('reads a hello naming a capability it does not know, without it', () => {
  const frame = ClientFrame.parse({
    t: 'hello',
    v: PROTOCOL,
    session: SESSION,
    caps: { streams: true, 'from-a-later-tade': true },
    why: { terminal: 'not here', 'from-a-later-tade': 'never mind' },
  })
  expect(frame).toMatchObject({ caps: { streams: true }, why: { terminal: 'not here' } })
  if (frame.t !== 'hello') throw new Error('not a hello')
  expect(Object.keys(frame.caps)).toEqual(['streams'])
  expect(Object.keys(frame.why)).toEqual(['terminal'])
})

it('reads a welcome naming a capability it does not know, without it', () => {
  const frame = ServerFrame.parse({
    t: 'welcome',
    v: PROTOCOL,
    user: 'u_1',
    device: 'd',
    epoch: 'e',
    until: new Date(0).toISOString(),
    caps: { hub: true, 'from-a-later-tade': true },
    why: {},
  })
  if (frame.t !== 'welcome') throw new Error('not a welcome')
  expect(frame.caps).toEqual({ hub: true })
})

it('still refuses a capability whose answer is not a yes or a no', () => {
  const hello = { t: 'hello', v: PROTOCOL, session: SESSION, why: {} }
  expect(ClientFrame.safeParse({ ...hello, caps: { streams: 'yes' } }).success).toBe(false)
  expect(ClientFrame.safeParse({ ...hello, caps: { 'from-a-later-tade': 1 } }).success).toBe(false)
  expect(ClientFrame.safeParse({ ...hello, caps: { ['x'.repeat(41)]: true } }).success).toBe(false)
})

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

it('welcomes a client whose hello names a capability the server does not know', async () => {
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'laptop', kind: 'node' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  const states: LinkState[] = []
  client = new LinkClient({
    url,
    device: polled.linked.device,
    sign: (text) => signWith(keys.privateKey, text),
    caps: { streams: true, says: true, ['from-a-later-tade' as Capability]: true },
    onState: (state) => states.push(state),
  })
  client.connect()
  await client.ready()
  expect(client.status).toBe('open')
  expect(states).not.toContain('offline')
})
