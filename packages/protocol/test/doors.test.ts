import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ACT_PATH, LINK_PATH, PROTOCOL, type ServerFrame, sessionProof } from '../src/frames.ts'
import { makeDeviceKey, signWith } from '../src/keys.ts'
import { askToLink, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { type DoorAt, LinkServer } from '../src/serve.ts'

// A server reached at more than one door (`LinkServerOptions.doorOf`), as a
// laptop's Away is — its loopback, its `.local` name, a public name — says
// which door each request is at, and a session is **bound to the door it was
// minted at**: a device signs for that door's origin, a session minted where
// nothing more is asked is never welcomed where a login is, and a door that
// decides a login (`DoorAt.loginUntil`) decides it for sessions minted there.
//
// The doors here are told by a header, which only a test may do: an embedder
// decides a door from its own listener and guard, never from what a request says.

const DOOR = 'x-test-door'

/** The two doors this test's server answers at. */
const DOORS: Record<string, DoorAt> = {
  here: { origin: 'http://here.test', bound: 'here', said: { door: 'here' } },
  away: { origin: 'https://away.test', bound: 'away', said: { door: 'away' } },
}

let server: LinkServer
let url: string
let backend: ScriptedBackend
let doors: Record<string, DoorAt>

beforeEach(async () => {
  doors = { ...DOORS }
  backend = new ScriptedBackend()
  server = await LinkServer.open({
    backend,
    // A socket's door is read off its query: the global WebSocket sends no header of a test's.
    doorOf: (req) => {
      const query = new URL(req.url ?? '/', 'http://x').searchParams.get('door')
      return doors[query ?? String(req.headers[DOOR] ?? 'here')] ?? DOORS.here!
    },
  })
  url = `http://127.0.0.1:${await server.listen(0)}`
})
afterEach(async () => {
  await server.close()
})

async function link(): Promise<{ id: string; privateKey: string }> {
  const keys = makeDeviceKey()
  const given = await askToLink({ url, key: keys.publicKey, label: 'phone', kind: 'phone' })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  return { id: polled.linked.device, privateKey: keys.privateKey }
}

async function post(path: string, body: unknown, door: string) {
  const answer = await fetch(new URL(path, url), {
    method: 'POST',
    headers: { 'content-type': 'application/json', [DOOR]: door },
    body: JSON.stringify(body),
  })
  return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
}

/** A session minted at one door, signed for the origin given (that door's own unless said). */
async function sessionAt(
  device: { id: string; privateKey: string },
  door: string,
  origin = doors[door]!.origin,
) {
  const nonce = (await post('/v1/sessions/challenge', { device: device.id }, door)).json
    .nonce as string
  return post(
    '/v1/sessions',
    {
      device: device.id,
      nonce,
      signature: signWith(device.privateKey, sessionProof(origin, device.id, nonce)),
    },
    door,
  )
}

/** The first frame a socket at a door is answered with, for a hello with this session. */
async function helloAt(token: string, door: string): Promise<ServerFrame> {
  const at = new URL(LINK_PATH, url)
  at.protocol = 'ws:'
  at.searchParams.set('door', door)
  const ws = new WebSocket(at)
  const first = new Promise<ServerFrame>((resolve, reject) => {
    ws.onmessage = (message) => resolve(JSON.parse(String(message.data)) as ServerFrame)
    ws.onerror = () => reject(new Error('the socket would not open'))
  })
  await new Promise<void>((resolve) => {
    ws.onopen = () => resolve()
  })
  ws.send(
    JSON.stringify({ t: 'hello', v: PROTOCOL, session: token, caps: { streams: true }, why: {} }),
  )
  const got = await first
  ws.close()
  return got
}

describe('a server reached at more than one door', () => {
  it('mints a session only for a signature over the origin of the door it was asked at', async () => {
    const device = await link()
    expect((await sessionAt(device, 'here')).status).toBe(201)
    expect((await sessionAt(device, 'away')).status).toBe(201)
    // Signed for the other door's origin: no session here.
    const crossed = await sessionAt(device, 'here', DOORS.away!.origin)
    expect(crossed.status).toBe(401)
  })

  it('welcomes a session only at the door it was minted at', async () => {
    const device = await link()
    const here = (await sessionAt(device, 'here')).json.token as string
    expect((await helloAt(here, 'here')).t).toBe('welcome')
    const elsewhere = await helloAt(here, 'away')
    expect(elsewhere).toMatchObject({ t: 'bye', why: 'no_session' })
  })

  it('takes the login a door decides, for the sessions minted there alone', async () => {
    const device = await link()
    doors.away = { ...DOORS.away!, loginUntil: () => 0 }
    const refused = await sessionAt(device, 'away')
    expect(refused.status).toBe(401)
    expect(refused.json.why).toBe('login_lapsed')
    expect((await sessionAt(device, 'here')).status).toBe(201)
  })

  it('lasts a session as long as its login where the door says the signature is the login', async () => {
    const device = await link()
    const login = Date.now() + 12 * 3_600_000
    doors.away = { ...DOORS.away!, loginUntil: () => login, lasting: 'login' }
    const minted = await sessionAt(device, 'away')
    expect(minted.status).toBe(201)
    expect(Date.parse(minted.json.until as string)).toBe(login)
    // A door that does not say so keeps the hour, inside its login.
    doors.away = { ...DOORS.away!, loginUntil: () => login }
    const hour = Date.parse((await sessionAt(device, 'away')).json.until as string)
    expect(hour).toBeLessThan(login)
  })

  it('takes one act without the socket only at the door its session was minted at', async () => {
    const device = await link()
    const here = (await sessionAt(device, 'here')).json.token as string
    const seen: unknown[] = []
    const act = backend.act.bind(backend)
    backend.act = (asker, ...rest) => {
      seen.push(asker.door)
      return act(asker, ...rest)
    }
    const once = (door: string) =>
      fetch(new URL(ACT_PATH, url), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${here}`,
          [DOOR]: door,
        },
        body: JSON.stringify({
          verb: 'park',
          body: { task: 'demo/one', was: 'r1', key: 'k-doors-1', rev: 0, parked: true },
        }),
      })
    expect((await once('away')).status).toBe(401)
    expect(seen).toEqual([])
    const acted = await once('here')
    expect(acted.status).toBe(200)
    expect(await acted.json()).toMatchObject({ refused: null, outcome: { did: true } })
    expect(seen).toEqual([{ door: 'here' }])
  })

  it('carries what the door decided on the asker of every socket opened there', async () => {
    const device = await link()
    const token = (await sessionAt(device, 'away')).json.token as string
    const seen: unknown[] = []
    const follow = backend.follow.bind(backend)
    backend.follow = (asker, ...rest) => {
      seen.push(asker.door)
      return follow(asker, ...rest)
    }
    const at = new URL(LINK_PATH, url)
    at.protocol = 'ws:'
    at.searchParams.set('door', 'away')
    const ws = new WebSocket(at)
    const frames: ServerFrame[] = []
    ws.onmessage = (message) => frames.push(JSON.parse(String(message.data)) as ServerFrame)
    await new Promise<void>((resolve) => {
      ws.onopen = () => resolve()
    })
    ws.send(
      JSON.stringify({ t: 'hello', v: PROTOCOL, session: token, caps: { streams: true }, why: {} }),
    )
    ws.send(JSON.stringify({ t: 'sub', id: 's1', stream: 'tasks', from: null }))
    const by = Date.now() + 5_000
    while (!frames.some((one) => one.t === 'caught')) {
      if (Date.now() > by) throw new Error('never caught up')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    ws.close()
    expect(seen).toEqual([{ door: 'away' }])
  })
})
