import { readFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { request as tlsRequest } from 'node:https'
import { connect } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { inHere, startPairing } from '../src/assets/next/pair.js'
import { refusedBy, UNTRUSTED } from '../src/assets/passkey.js'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import { type Asking, allowed, type Guarding, ownDoor } from '../src/guard.ts'
import { NETWORK_TLS_DIR } from '../src/network-tls.ts'
import { routeFor, routesFor } from '../src/routes.ts'
import { webServer } from '../src/server.ts'
import type { ServerOptions, WebServer } from '../src/serving.ts'
import type { Surface } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import { type Answer, BASE, closeAll, homeFor, reading, said, start } from './harness.ts'
import { itSetgid, publicDir } from './setgid.ts'

// A browser on **this machine** is the terminal whichever address it opens
// (decided 16 Dec: "on local device it just works"): the home network's
// `.local` name and the machine's own address on a `lan` bind as well as the
// loopback listener. It is let in with no code and nobody asked, and asked no
// passkey. What makes it this machine is the connection's own peer — loopback
// or one of this machine's interfaces, at the request — on a socket nothing
// relayed. Everything else still logs in: a phone on the wifi, a name a proxy
// serves, and **Caddy, which connects from loopback for whoever is outside**.

const NAME = 'studio.local'
const PUBLIC = 'tade.example.com'
const LAN_HERE = '192.168.1.20'
const PHONE = '192.168.1.42'

/** This machine's interfaces, as Node says them. */
const MACHINE = {
  lo0: [
    { address: '127.0.0.1', internal: true },
    { address: '::1', internal: true },
  ],
  en0: [
    { address: LAN_HERE, internal: false },
    { address: 'fe80::1c2b:3a4d:5e6f:7081%en0', internal: false },
  ],
}
const OWN = Object.values(MACHINE).flatMap((each) => each.map((one) => one.address))

const SURFACE: Surface = {
  ...BASE,
  bind: 'lan',
  trustedHosts: [PUBLIC, 'studio.yak-bebop.ts.net'],
  publicName: PUBLIC,
  passkeyMs: 12 * 3_600_000,
  network: { name: NAME, port: 7655 },
}

const NOW = Date.parse('2026-12-17T12:00:00Z')
const READ = route('GET', '/api/snapshot')

function route(method: string, path: string) {
  const found = routeFor(method, path, routesFor(SURFACE))
  if (found === null) throw new Error(`no route ${method} ${path}`)
  return found.route
}

function guarding(over: Partial<Guarding> = {}): Guarding {
  return { surface: SURFACE, bound: [LAN_HERE], session: null, now: NOW, own: OWN, ...over }
}

function asking(over: Partial<Asking> = {}): Asking {
  return {
    method: 'GET',
    path: '/api/snapshot',
    host: `${NAME}:7655`,
    origin: null,
    site: 'same-origin',
    contentType: null,
    token: null,
    cookie: null,
    tls: true,
    from: '127.0.0.1',
    listener: 'public',
    ...over,
  }
}

describe('whose door a request on a listener anybody can reach is', () => {
  it('is this machine’s for a browser here at the .local name, from any of its own addresses', () => {
    for (const from of ['127.0.0.1', '::1', '::ffff:127.0.0.1', LAN_HERE, `::ffff:${LAN_HERE}`])
      expect(ownDoor(asking({ from }), NAME, guarding()), from).toBe(true)
    // A link-local address carries its zone in the interface list and not on the socket.
    expect(ownDoor(asking({ from: 'fe80::1c2b:3a4d:5e6f:7081' }), NAME, guarding())).toBe(true)
  })

  it('is this machine’s at its own address on a lan bind, over plain http', () => {
    const at = asking({ host: `${LAN_HERE}:7654`, tls: false, from: LAN_HERE })
    expect(ownDoor(at, LAN_HERE, guarding())).toBe(true)
  })

  it('is a phone’s from any address this machine does not have', () => {
    for (const from of [PHONE, '10.0.0.7', '2001:db8::7', 'unknown'])
      expect(ownDoor(asking({ from }), NAME, guarding()), from).toBe(false)
  })

  it('is nobody here where the machine could not say its addresses', () => {
    expect(ownDoor(asking(), NAME, guarding({ own: [] }))).toBe(false)
    expect(ownDoor(asking(), NAME, { ...guarding(), own: undefined })).toBe(false)
  })

  it('is never Caddy’s socket, whatever its PROXY header says the client is', () => {
    // Caddy on this box connects from here for whoever is on the internet.
    for (const from of ['127.0.0.1', LAN_HERE])
      expect(
        ownDoor(asking({ host: PUBLIC, tls: false, from, relayed: true }), PUBLIC, guarding()),
        from,
      ).toBe(false)
  })

  it('is never a name a proxy serves, even from here, on any listener', () => {
    for (const host of [PUBLIC, 'studio.yak-bebop.ts.net'])
      expect(ownDoor(asking({ host, tls: false }), host, guarding()), host).toBe(false)
  })

  it('is never the .local name over a plain socket, nor a name the machine does not answer', () => {
    expect(ownDoor(asking({ tls: false }), NAME, guarding())).toBe(false)
    expect(ownDoor(asking({ host: 'elsewhere.local' }), 'elsewhere.local', guarding())).toBe(false)
  })

  it('is decided by the listener on loopback, as it always was', () => {
    // `thisMachine` answers the loopback listener itself: this rule is for the others.
    expect(ownDoor(asking({ listener: 'loopback' }), NAME, guarding())).toBe(false)
  })

  it('lets a session from here read with no passkey login, and a phone’s nothing without one', () => {
    const session = { device: '00112233445566aa', host: `${NAME}:7655`, csrf: 'x', proved: null }
    const cookie = 'tade_away=00112233445566aa.whatever'
    const here = allowed(asking({ cookie }), READ, guarding({ session }))
    expect(here.ok).toBe(true)
    const phone = allowed(asking({ cookie, from: PHONE }), READ, guarding({ session }))
    expect(phone.ok).toBe(false)
    if (!phone.ok) expect(phone.refusal.error).toBe('unproven')
  })
})

// ── over real sockets ───────────────────────────────────────────────────────

const servers: WebServer[] = []
const after: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const one of servers.splice(0)) await one.close()
  for (const one of after.splice(0)) await one()
  await closeAll()
})

/** The home network's door on, bound to loopback, with `interfaces` as this machine's. */
async function homeNetwork(interfaces: ServerOptions['interfaces']) {
  const home = await homeFor('here')
  const asked: unknown[] = []
  const server = webServer({
    home,
    roots: FALLBACK_ROOTS,
    surface: { ...BASE, network: { name: NAME, port: 0 }, passkeyMs: 12 * 3_600_000 },
    readingFor: reading,
    tickets: new Tickets(),
    confirm: async (ask) => {
      asked.push(ask)
      return { let: true }
    },
    networkAt: ['127.0.0.1'],
    interfaces,
  })
  servers.push(server)
  await server.listen()
  const port = Number((server.network ?? '').split(':')[1])
  const ca = await readFile(join(home, NETWORK_TLS_DIR, 'ca.pem'), 'utf8')
  return { server, port, ca, asked }
}

function overTls(
  port: number,
  ca: string,
  path: string,
  over: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((done, failed) => {
    const req = tlsRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: over.method ?? 'GET',
        servername: NAME,
        ca: [ca],
        agent: false,
        headers: { host: `${NAME}:${port}`, 'sec-fetch-site': 'same-origin', ...over.headers },
      },
      (res) => {
        let text = ''
        res.on('data', (chunk) => {
          text += chunk
        })
        const headers = Object.fromEntries(
          Object.entries(res.headers).map(([k, v]) => [
            k,
            Array.isArray(v) ? v.join(', ') : String(v ?? ''),
          ]),
        )
        res.on('end', () => done({ status: res.statusCode ?? 0, headers, text }))
      },
    )
    req.on('error', failed)
    if (over.body !== undefined) req.write(over.body)
    req.end()
  })
}

/** What the pairing page asks first: to be let in as this machine. */
function askHere(port: number, ca: string, origin = `https://${NAME}:${port}`) {
  return overTls(port, ca, '/api/pair', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ here: true, label: 'Mac' }),
  })
}

describe('a browser on this machine at its .local name', () => {
  it('is let in with no code and nobody asked, and reads with no passkey', async () => {
    const { port, ca, asked } = await homeNetwork(() => MACHINE)
    const answer = await askHere(port, ca)
    expect(answer.status).toBe(201)
    expect(asked).toEqual([])
    const cookie = (answer.headers['set-cookie'] ?? '').split(';')[0] ?? ''
    const devices = await overTls(port, ca, '/api/devices', { headers: { cookie } })
    const passkey = (said(devices).you as { passkey: Record<string, unknown> }).passkey
    // Nothing to log in with: this door asks none.
    expect(passkey.asks).toBe(false)
    expect(passkey.offered).toBe(false)
    const snapshot = await overTls(port, ca, '/api/snapshot', { headers: { cookie } })
    expect(snapshot.status).toBe(200)
  })

  it('is still held to the exact Origin, so no page elsewhere can let itself in here', async () => {
    const { port, ca } = await homeNetwork(() => MACHINE)
    const answer = await askHere(port, ca, 'https://evil.example')
    expect(answer.status).toBe(403)
    expect(answer.headers['set-cookie']).toBeUndefined()
  })

  it('is a phone where the connection is not from one of this machine’s addresses', async () => {
    // The test connects from loopback; a machine whose interfaces are elsewhere
    // has a phone at the door, which is refused and asked for a code.
    const { port, ca } = await homeNetwork(() => ({ en0: [{ address: PHONE, internal: false }] }))
    const answer = await askHere(port, ca)
    expect(answer.status).toBe(401)
    expect(said(answer).error).toBe('no_session')
    expect(answer.headers['set-cookie']).toBeUndefined()
  })
})

describe('a browser on this machine at its own address on a lan bind', () => {
  it('is let in with no code, and reads with no passkey; a phone at it is not', async () => {
    // A lan bind's listener is public, and a test may not bind the network:
    // one on loopback answering as it would (`server.test.ts`'s `onTheLan`).
    let machine: Record<string, { address: string; internal: boolean }[]> = MACHINE
    const server = webServer({
      home: await homeFor('lan-here'),
      roots: FALLBACK_ROOTS,
      surface: { ...BASE, bind: 'lan', trustedHosts: [], passkeyMs: 12 * 3_600_000 },
      readingFor: reading,
      tickets: new Tickets(),
      interfaces: () => machine,
      confirm: async () => ({ let: false, why: 'refused' }),
    })
    servers.push(server)
    const outside = createServer((req, res) => void server.handle(req, res, 'public'))
    await new Promise<void>((done) => outside.listen({ host: '127.0.0.1', port: 0 }, done))
    after.push(() => new Promise<void>((done) => outside.close(() => done())))
    const port = (outside.address() as { port: number }).port
    const host = `${LAN_HERE}:${port}`
    // The test connects from 127.0.0.1, one of this machine's own addresses.
    const answer = await plain(
      port,
      host,
      '/api/pair',
      'POST',
      {
        origin: `http://${host}`,
        'content-type': 'application/json',
      },
      JSON.stringify({ here: true, label: 'Mac' }),
    )
    expect(answer.status).toBe(201)
    const cookie = (answer.headers['set-cookie'] ?? '').split(';')[0] ?? ''
    expect((await plain(port, host, '/api/snapshot', 'GET', { cookie })).status).toBe(200)
    // The same request, on a machine whose addresses are not where it came from: a phone.
    machine = { en0: [{ address: LAN_HERE, internal: false }] }
    const phone = await plain(
      port,
      host,
      '/api/pair',
      'POST',
      { origin: `http://${host}`, 'content-type': 'application/json' },
      JSON.stringify({ here: true, label: 'iPhone' }),
    )
    expect(phone.status).toBe(403)
    expect(phone.headers['set-cookie']).toBeUndefined()
  })

  it('spends none of a phone’s pairing tries on asking whether it is this machine', async () => {
    const { port, ca } = await homeNetwork(() => ({ en0: [{ address: PHONE, internal: false }] }))
    // More asks than the five tries: none of them is a guess at a code.
    for (let n = 0; n < 7; n++) expect((await askHere(port, ca)).status).toBe(401)
    const code = await overTls(port, ca, '/api/pair', {
      method: 'POST',
      headers: { origin: `https://${NAME}:${port}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: 'x'.repeat(27), label: 'iPhone' }),
    })
    // Refused as an unknown code, never as a phone that ran out of tries.
    expect(code.status).toBe(401)
  })
})

/** A plain request to 127.0.0.1:`port`, naming `host`, as a browser there makes one. */
function plain(
  port: number,
  host: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: string,
): Promise<Answer> {
  return new Promise((done, failed) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        agent: false,
        headers: { host, 'sec-fetch-site': 'same-origin', ...headers },
      },
      (res) => {
        let text = ''
        res.on('data', (chunk) => {
          text += chunk
        })
        const out = Object.fromEntries(
          Object.entries(res.headers).map(([k, v]) => [
            k,
            Array.isArray(v) ? v.join(', ') : String(v ?? ''),
          ]),
        )
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: out, text }))
      },
    )
    req.on('error', failed)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

describe('a reverse proxy on this machine', () => {
  itSetgid('is never this machine: Caddy from loopback is a device that logs in', async () => {
    const socket = join(await publicDir(), 'away.sock')
    const one = await start(
      { publicName: PUBLIC, trustedHosts: [PUBLIC], passkeyMs: 12 * 3_600_000 },
      { publicSocket: socket, interfaces: () => MACHINE },
    )
    // Caddy's own PROXY header, naming the client as this very machine.
    for (const from of ['127.0.0.1', LAN_HERE]) {
      const answer = await viaCaddy(socket, from, { here: true, label: 'Mac' })
      expect(answer.status, from).toBe(401)
      expect(answer.headers['set-cookie'], from).toBeUndefined()
    }
    expect(one.asked).toEqual([])
  })
})

function viaCaddy(socket: string, from: string, body: object): Promise<Answer> {
  const head = Buffer.from('0d0a0d0a000d0a515549540a2111000c', 'hex')
  const address = Buffer.from(from.split('.').map(Number).concat([0, 0, 0, 0, 0, 0, 0, 0]))
  const text = JSON.stringify(body)
  return new Promise((done, failed) => {
    const req = request(
      {
        path: '/api/pair',
        method: 'POST',
        headers: {
          host: PUBLIC,
          origin: `https://${PUBLIC}`,
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
        },
        createConnection: () => {
          const made = connect(socket)
          made.write(Buffer.concat([head, address]))
          return made
        },
      },
      (res) => {
        let out = ''
        res.on('data', (chunk) => {
          out += chunk
        })
        const headers = Object.fromEntries(
          Object.entries(res.headers).map(([k, v]) => [k, String(v ?? '')]),
        )
        res.on('end', () => done({ status: res.statusCode ?? 0, headers, text: out }))
      },
    )
    req.on('error', failed)
    req.write(text)
    req.end()
  })
}

// ── the page ────────────────────────────────────────────────────────────────

describe('the pairing page, on this machine', () => {
  const put = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

  it('asks to be let in as this machine, naming the device and carrying no code', async () => {
    const asked: unknown[][] = []
    const ask = async (...said: unknown[]) => {
      asked.push(said)
      return { status: 201, body: {} }
    }
    expect(await inHere(ask, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(true)
    expect(asked).toEqual([['POST', '/api/pair', { here: true, label: 'Mac' }]])
    expect(await inHere(async () => ({ status: 401, body: null }), undefined)).toBe(false)
  })

  it('goes straight to the Desk where it was let in, and draws the steps where it was not', async () => {
    const drawn = new StillDocument()
    put('document', drawn)
    put('history', { replaceState() {} })
    put('self', { isSecureContext: true })
    put('navigator', { userAgent: 'Macintosh' })
    put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} })
    for (const [pair, went] of [
      [201, ['/']],
      [401, []],
    ] as const) {
      const to: string[] = []
      put('location', {
        pathname: '/pair',
        search: '',
        hash: '',
        replace: (at: string) => to.push(at),
      })
      put('fetch', async (path: string, init: { method: string }) => ({
        status: init.method === 'POST' && path === '/api/pair' ? pair : 401,
        json: async () => null,
      }))
      await startPairing()
      expect(to, String(pair)).toEqual(went)
      if (pair === 401) expect(drawn.body.textContent).toContain('Pair this device')
    }
    // Sent here from a link (`/t/<task>`, led to `/?t=…` and then here), it goes back there.
    const to: string[] = []
    put('location', {
      pathname: '/pair',
      search: '?t=tade/fix',
      hash: '',
      replace: (at: string) => to.push(at),
    })
    put('fetch', async (path: string, init: { method: string }) => ({
      status: init.method === 'POST' && path === '/api/pair' ? 201 : 401,
      json: async () => null,
    }))
    await startPairing()
    expect(to).toEqual(['/?t=tade/fix'])
  })
})

describe('a passkey the browser refuses before anybody is asked', () => {
  it('says the certificate is not trusted and where to trust it, never that nobody used one', () => {
    const chromium = Object.assign(
      new Error('WebAuthn is not supported on sites with TLS certificate errors.'),
      { name: 'NotAllowedError' },
    )
    expect(refusedBy(chromium)).toBe(UNTRUSTED)
    expect(UNTRUSTED).toContain('/ca')
    // A person cancelling the sheet is still a cancel.
    expect(refusedBy(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }))).toBe(
      'No passkey was used.',
    )
  })
})
