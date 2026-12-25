import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, request, type Server } from 'node:http'
import { request as tlsRequest } from 'node:https'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { appendDevice } from '../src/devices.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import type { Asking } from '../src/guard.ts'
import { NETWORK_TLS_DIR } from '../src/network-tls.ts'
import {
  type DoorFacts,
  GRANT_MS,
  PREVIEW_ORIGINS_MOST,
  PREVIEW_SESSION_MS,
  PROXIED,
  previewDoor,
  tailnetAddress,
} from '../src/preview-origins.ts'
import {
  ENTER_PATH,
  previewAt,
  previewCookie,
  previewLocation,
  previewPath,
  previewRequestHeaders,
  previewResponseHeaders,
  previewRouteFor,
  withoutOurCookie,
} from '../src/previews.ts'
import { PREVIEW, ROUTES, routesFor } from '../src/routes.ts'
import { webServer } from '../src/server.ts'
import type { WebServer } from '../src/serving.ts'
import { Tickets } from '../src/tickets.ts'
import {
  type Answer,
  actingStub,
  ask,
  BASE,
  closeAll,
  homeFor,
  pair,
  type Running,
  reading,
  start,
} from './harness.ts'

// An agent's dev server, opened from the person's own device (`previews.ts`):
// what a preview's address is, which door its own origin opens on, what
// crosses each way, and — over a real listener and a real dev server on
// loopback — that the away view's address only ever sends a browser on with a
// grant, and that the preview's own origin carries only for the device that
// grant was made for, only on a port that agent listens on, WebSockets included.

const TASK = 'parcel-api/refill-limiter'
const ORIGIN = 'http://127.0.0.1:50123'

afterEach(closeAll)

const upstreams: Server[] = []
/** The dev servers' upgraded sockets, which no server's own close reaches. */
const tunnels: Duplex[] = []
afterEach(async () => {
  for (const one of tunnels.splice(0)) one.destroy()
  for (const one of upstreams.splice(0))
    await new Promise<void>((done) => {
      one.closeAllConnections()
      one.close(() => done())
    })
})

/** What the dev server saw of each request. */
interface Seen {
  method: string
  url: string
  headers: IncomingMessage['headers']
  body: string
}

/** A dev server on loopback, answering with what it saw, and echoing on a WebSocket. */
async function devServer(
  answer: (seen: Seen) => {
    status?: number
    headers?: Record<string, string | string[]>
  } = () => ({}),
): Promise<{ port: number; seen: Seen[] }> {
  const seen: Seen[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const one = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }
      seen.push(one)
      const made = answer(one)
      res.writeHead(made.status ?? 200, { 'content-type': 'text/plain', ...made.headers })
      res.end(`dev ${one.method} ${one.url}`)
    })
  })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    seen.push({ method: 'UPGRADE', url: req.url ?? '', headers: req.headers, body: '' })
    tunnels.push(socket)
    // A real WebSocket server closes when its client goes; this one says so.
    socket.on('end', () => socket.destroy())
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    )
    socket.on('data', (chunk: Buffer) => socket.write(`echo:${chunk.toString('utf8')}`))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()))
  upstreams.push(server)
  const at = server.address()
  if (at === null || typeof at === 'string') throw new Error('the dev server did not bind')
  return { port: at.port, seen }
}

/** A listener with acting on and one agent listening on `ports`, which a test may change. */
async function serving(
  ports: number[],
  over: { acting?: boolean; unlocked?: () => boolean; now?: () => number } = {},
) {
  return start(
    { acting: over.acting ?? true },
    {
      ...(over.now === undefined ? {} : { now: over.now }),
      acting: actingStub(over.unlocked === undefined ? {} : { unlocked: over.unlocked }),
      owned: { previews: { portsOf: (task) => (task === TASK ? ports : []) } },
    },
  )
}

/** A preview's own origin, as `ask` reaches one: only its host differs. */
const at = (one: Running, origin: string): Running => ({
  ...one,
  host: origin.replace(/^https?:\/\//, ''),
  origin,
})

/** A preview opened from the away view's address and its grant spent: its origin, and the cookie it set. */
async function entered(
  one: Running,
  cookie: string,
  rest = '',
  port = 0,
): Promise<{ origin: string; preview: Running; cookie: string; grant: string; location: string }> {
  const sent = await ask(one, `/p/parcel-api/refill-limiter/${port}/${rest}`, {
    headers: { cookie, 'sec-fetch-mode': 'navigate' },
  })
  expect(sent.status, sent.text).toBe(302)
  const location = new URL(sent.headers.location ?? '')
  expect(location.pathname).toBe(ENTER_PATH)
  const origin = location.origin
  const preview = at(one, origin)
  const spent = await ask(preview, `${location.pathname}${location.search}`, {
    headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
  })
  expect(spent.status).toBe(303)
  const set = spent.headers['set-cookie'] ?? ''
  return {
    origin,
    preview,
    cookie: set.split(';')[0] ?? '',
    grant: `${location.pathname}${location.search}`,
    location: spent.headers.location ?? '',
  }
}

/** An upgrade asked of a listener, and what came back first. */
function upgradeOn(
  one: Running,
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; socket: Duplex | null; text: string }> {
  const [address, port] = one.host.split(':')
  return new Promise((done, failed) => {
    const req = request({
      host: address,
      port: Number(port),
      path,
      headers: {
        host: one.host,
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-fetch-site': 'same-origin',
        ...headers,
      },
    })
    req.on('upgrade', (res, socket) => done({ status: res.statusCode ?? 0, socket, text: '' }))
    req.on('response', (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () =>
        done({ status: res.statusCode ?? 0, socket: null, text: Buffer.concat(chunks).toString() }),
      )
    })
    req.on('error', failed)
    req.end()
  })
}

describe('a preview’s address', () => {
  it('names a task and a port, and keeps the rest as it was sent', () => {
    expect(previewAt('/p/parcel-api/refill-limiter/5173/src/main.ts?t=1#x')).toEqual({
      task: TASK,
      port: 5173,
      rest: '/src/main.ts?t=1',
    })
    expect(previewAt('/p/parcel-api/refill-limiter/5173')).toMatchObject({ rest: '/' })
    expect(previewAt('/p/parcel-api/refill-limiter/5173/')).toMatchObject({ rest: '/' })
    // The dev server is owed its own encoding: nothing past the port is decoded.
    expect(previewAt('/p/a/b/80/x%2Fy%20z')?.rest).toBe('/x%2Fy%20z')
    expect(previewAt('/p/my%20app/one/3000/')?.task).toBe('my app/one')
    expect(previewPath('my app/one', 3000)).toBe('/p/my%20app/one/3000/')
  })

  it('is nothing for a port out of range, a part a path would read, or another path', () => {
    for (const url of [
      '/p/a/b/0/',
      '/p/a/b/65536/',
      '/p/a/b/05173/',
      '/p/a/b/http/',
      '/p/a/b/',
      '/p/a/../5173/',
      '/p/a/%2e%2e/5173/',
      '/p/a%2Fb/c/5173/',
      '/p/a/%E0%A4%A/5173/',
      '/t/a/b',
      '/pa/b/c/5173/',
    ]) {
      expect(previewAt(url), url).toBeNull()
    }
  })
})

describe('the preview route', () => {
  it('is built only where acting is, never public, and asked what acting is', () => {
    // A dev server takes posts as well as giving pages, so a preview is the
    // acting table's; and no link, code or share is a credential for one.
    expect(ROUTES).not.toContain(PREVIEW)
    expect(routesFor({ ...BASE, acting: false })).not.toContain(PREVIEW)
    expect(routesFor({ ...BASE, acting: true })).toContain(PREVIEW)
    expect(
      routesFor({ ...BASE, acting: true }, { sharing: true }).filter((one) => one.previews),
    ).toEqual([PREVIEW])
    expect(PREVIEW.public).toBeUndefined()
    expect(PREVIEW.shares).toBeUndefined()
    expect(PREVIEW.needs).not.toBe('read')
    expect(PREVIEW.mutates).toBe(false)
  })

  it('answers every method under /p/ and nothing else', () => {
    const table = routesFor({ ...BASE, acting: true })
    expect(previewRouteFor('/p/a/b/5173/', table)?.route).toBe(PREVIEW)
    expect(previewRouteFor('/p', table)).toBeNull()
    expect(previewRouteFor('/pair', table)).toBeNull()
    expect(previewRouteFor('/p/a/b/5173/', routesFor({ ...BASE, acting: false }))).toBeNull()
  })
})

describe('the door a preview’s own origin opens on', () => {
  const asking = (over: Partial<Asking>): Asking => ({
    method: 'GET',
    path: '/p/a/b/5173/',
    host: '127.0.0.1:7777',
    origin: null,
    site: 'same-origin',
    contentType: null,
    token: null,
    cookie: null,
    tls: false,
    from: '127.0.0.1',
    listener: 'loopback',
    ...over,
  })
  const facts = (over: Partial<DoorFacts> = {}): DoorFacts => ({
    surface: {
      ...BASE,
      tailnet: 'studio.yak-bebop.ts.net',
      network: { name: 'studio.local', port: 7778 },
      publicName: 'tade.example.com',
    },
    interfaces: {
      en0: [{ address: '192.168.1.5', internal: false }],
      utun4: [{ address: '100.101.102.103', internal: false }],
    },
    networkAt: ['0.0.0.0', '::'],
    local: undefined,
    ...over,
  })

  it('is this machine’s loopback address for this machine', () => {
    expect(previewDoor(asking({}), facts())).toEqual({
      scheme: 'http',
      host: '127.0.0.1',
      bind: ['127.0.0.1'],
      tls: false,
    })
    expect(previewDoor(asking({ host: 'localhost:7777' }), facts())).toMatchObject({
      host: '127.0.0.1',
    })
    expect(previewDoor(asking({ host: '[::1]:7777' }), facts())).toEqual({
      scheme: 'http',
      host: '[::1]',
      bind: ['::1'],
      tls: false,
    })
  })

  it('is the tailnet’s own address and name over the tailnet, with nothing in tailscaled', () => {
    expect(previewDoor(asking({ host: 'studio.yak-bebop.ts.net' }), facts())).toEqual({
      scheme: 'http',
      host: 'studio.yak-bebop.ts.net',
      bind: ['100.101.102.103'],
      tls: false,
    })
    const none = previewDoor(
      asking({ host: 'studio.yak-bebop.ts.net' }),
      facts({ interfaces: { en0: [{ address: '192.168.1.5', internal: false }] } }),
    )
    expect(none).toHaveProperty('refusal')
    expect(tailnetAddress({ a: [{ address: '100.63.0.1', internal: false }] })).toBeNull()
    expect(tailnetAddress({ a: [{ address: '100.128.0.1', internal: false }] })).toBeNull()
    expect(tailnetAddress({ a: [{ address: '100.64.0.1', internal: false }] })).toBe('100.64.0.1')
  })

  it('is the home network’s name over its own TLS, on its addresses', () => {
    expect(
      previewDoor(asking({ host: 'studio.local:7778', tls: true, listener: 'public' }), facts()),
    ).toEqual({ scheme: 'https', host: 'studio.local', bind: ['0.0.0.0', '::'], tls: true })
  })

  it('is the very address a device reached on a lan bind', () => {
    const lan = facts({ surface: { ...facts().surface, bind: 'lan' }, local: '::ffff:192.168.1.5' })
    expect(previewDoor(asking({ host: '192.168.1.5:7777', listener: 'public' }), lan)).toEqual({
      scheme: 'http',
      host: '192.168.1.5',
      bind: ['192.168.1.5'],
      tls: false,
    })
    // Not where it is somebody else's address, or a proxy's.
    expect(
      previewDoor(asking({ host: '192.168.1.9:7777', listener: 'public' }), lan),
    ).toHaveProperty('refusal')
    expect(
      previewDoor(asking({ host: '192.168.1.5:7777', listener: 'public', relayed: true }), lan),
    ).toHaveProperty('refusal')
  })

  it('is refused in words on the public name and any other proxy, saying nothing of the port', () => {
    for (const one of [
      asking({ host: 'tade.example.com', listener: 'public', relayed: true }),
      asking({ host: 'proxy.example.com' }),
      asking({ host: 'studio.local:7778', tls: false, listener: 'public' }),
    ]) {
      expect(previewDoor(one, facts())).toEqual({ refusal: PROXIED })
    }
    expect(PROXIED).not.toMatch(/\d/)
  })
})

describe('what crosses to the dev server, and back', () => {
  const to = { port: 5173, rest: '/x' }

  it('never sends Tade’s cookies or token, and names the server as it names itself', () => {
    expect(withoutOurCookie('tade_away=abc; theme=dark; __Host-tade_away=def')).toBe('theme=dark')
    expect(withoutOurCookie('TADE_AWAY=abc')).toBeNull()
    expect(withoutOurCookie('tade_preview_ab12=x; tade_preview_cd34=y; sid=1')).toBe('sid=1')
    const sent = previewRequestHeaders(
      {
        host: '127.0.0.1:50123',
        cookie: 'tade_away=abc; tade_preview_ab12=x; sid=1',
        'x-tade-csrf': 'token',
        origin: ORIGIN,
        referer: `${ORIGIN}/page?q=1`,
        connection: 'keep-alive',
        'keep-alive': 'timeout=5',
        accept: 'text/html',
      },
      to,
      ORIGIN,
    )
    expect(sent).toEqual({
      host: 'localhost:5173',
      cookie: 'sid=1',
      origin: 'http://localhost:5173',
      referer: 'http://localhost:5173/page?q=1',
      accept: 'text/html',
    })
    // Another origin's referrer is that origin's, as it came.
    expect(
      previewRequestHeaders({ referer: 'https://elsewhere.example/' }, to, ORIGIN).referer,
    ).toBe('https://elsewhere.example/')
    // An upgrade says so, and nothing else about the connection crosses.
    expect(
      previewRequestHeaders({ connection: 'Upgrade', upgrade: 'websocket' }, to, ORIGIN, true),
    ).toMatchObject({ connection: 'Upgrade', upgrade: 'websocket' })
  })

  it('keeps the server’s cookies to its host and never lets it set one of Tade’s', () => {
    expect(previewCookie('tade_away=evil; Path=/')).toBeNull()
    expect(previewCookie('__Host-tade_away=evil; Secure; Path=/')).toBeNull()
    expect(previewCookie('tade_preview_ab12=evil')).toBeNull()
    expect(previewCookie('sid=1; Domain=localhost; Path=/app; HttpOnly')).toBe(
      'sid=1; Path=/app; HttpOnly',
    )
    expect(previewCookie('sid=1')).toBe('sid=1')
  })

  it('puts a redirect that named the server at the preview, and leaves every other', () => {
    expect(previewLocation('/login', 5173)).toBe('/login')
    expect(previewLocation('http://localhost:5173/a?b', 5173)).toBe('/a?b')
    expect(previewLocation('http://127.0.0.1:5173', 5173)).toBe('/')
    expect(previewLocation('next', 5173)).toBe('next')
    expect(previewLocation('https://accounts.example/', 5173)).toBe('https://accounts.example/')
    expect(previewLocation('//cdn.example/x', 5173)).toBe('//cdn.example/x')
    expect(previewLocation('http://localhost:5174/', 5173)).toBe('http://localhost:5174/')
  })

  it('answers with the server’s own headers, less what reaches every port of the host', () => {
    const back = previewResponseHeaders(
      {
        'content-type': 'text/html',
        'content-security-policy': "default-src 'self'",
        'clear-site-data': '"*"',
        'service-worker-allowed': '/',
        'strict-transport-security': 'max-age=1',
        'transfer-encoding': 'chunked',
        'set-cookie': ['tade_away=evil', 'sid=1'],
        location: 'http://localhost:5173/next',
      },
      5173,
    )
    expect(back).toEqual({
      'content-type': 'text/html',
      'content-security-policy': "default-src 'self'",
      // Its own origin's scope is all a worker can have now.
      'service-worker-allowed': '/',
      'set-cookie': ['sid=1'],
      location: '/next',
      'cross-origin-opener-policy': 'same-origin-allow-popups',
    })
  })
})

describe('a preview, at an origin of its own', () => {
  it('is sent on from the away view’s address with a grant, never served there', async () => {
    const dev = await devServer()
    const ports = [dev.port]
    const one = await serving(ports)
    const { cookie } = await pair(one)
    const sent = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}/hello?x=1`, {
      headers: { cookie },
    })
    expect(sent.status).toBe(302)
    const location = new URL(sent.headers.location ?? '')
    // Another port, and so another origin, on the loopback address.
    expect(location.hostname).toBe('127.0.0.1')
    expect(location.port).not.toBe(one.host.split(':')[1])
    expect(location.pathname).toBe(ENTER_PATH)
    // The grant is nothing of the away view's: not its cookie, not its token.
    const grant = location.searchParams.get('grant') ?? ''
    expect(grant).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(cookie).not.toContain(grant)
    expect(sent.headers['referrer-policy']).toBe('no-referrer')
    // Nothing reached the dev server through the away view.
    expect(dev.seen).toEqual([])
    // Nor does anything but a page being opened.
    const posted = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}/form`, {
      method: 'POST',
      headers: { cookie, origin: one.origin, 'content-type': 'application/json' },
      body: '{}',
    })
    expect(posted.status).toBe(404)
    expect(dev.seen).toEqual([])
  })

  it('reaches the dev server once the grant is spent, every method, as the server is asked', async () => {
    const dev = await devServer(() => ({
      headers: { 'set-cookie': ['tade_away=evil', 'sid=1; Path=/'] },
    }))
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, 'hello?x=1', dev.port)
    expect(opened.location).toBe('/hello?x=1')
    expect(opened.cookie).toMatch(/^tade_preview_[0-9a-f]{12}=/)
    // A cookie of its host alone, which no script reads.
    const got = await ask(opened.preview, '/hello?x=1', {
      // The browser sends the away view's cookie too, where the host is the same.
      headers: { cookie: `${cookie}; ${opened.cookie}; theme=dark` },
    })
    expect(got.status).toBe(200)
    expect(got.text).toBe('dev GET /hello?x=1')
    expect(dev.seen[0]?.headers.cookie).toBe('theme=dark')
    expect(dev.seen[0]?.headers.host).toBe(`localhost:${dev.port}`)
    expect(got.headers['set-cookie']).toBe('sid=1; Path=/')
    // A page's request from its own root is the dev server's root: nothing to lead back.
    const root = await ask(opened.preview, '/src/main.ts', { headers: { cookie: opened.cookie } })
    expect(root.text).toBe('dev GET /src/main.ts')
    const posted = await ask(opened.preview, '/form', {
      method: 'POST',
      headers: {
        cookie: opened.cookie,
        origin: opened.origin,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'a=1',
    })
    expect(posted.text).toBe('dev POST /form')
    expect(dev.seen.at(-1)).toMatchObject({ body: 'a=1' })
    expect(dev.seen.at(-1)?.headers.origin).toBe(`http://localhost:${dev.port}`)
  })

  it('spends a grant once, at its own preview alone, and refuses a name that is not its own', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    // Followed again: sent back to be entered anew, and nothing set.
    const again = await ask(opened.preview, opened.grant)
    expect(again.status).toBe(302)
    expect(again.headers.location).toBe(`${one.origin}/p/parcel-api/refill-limiter/${dev.port}/`)
    expect(again.headers['set-cookie']).toBeUndefined()
    // A name rebound to this machine reaches nothing, cookie or not.
    const rebound = await ask({ ...opened.preview, host: opened.preview.host }, '/', {
      headers: {
        host: `attacker.example:${opened.preview.host.split(':')[1]}`,
        cookie: opened.cookie,
      },
    })
    expect(rebound.status).toBe(404)
    expect(dev.seen).toEqual([])
  })

  it('opens nothing without its cookie, and sends a page opened that way to be entered again', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    // The away view's own cookie is not this origin's.
    expect((await ask(opened.preview, '/', { headers: { cookie } })).status).toBe(401)
    const led = await ask(opened.preview, '/a?b=1', { headers: { 'sec-fetch-mode': 'navigate' } })
    expect(led.status).toBe(302)
    expect(led.headers.location).toBe(`${one.origin}/p/parcel-api/refill-limiter/${dev.port}/a?b=1`)
    expect(dev.seen).toEqual([])
  })

  it('asks for the device again at every request: revoked, or acting turned off, it is out', async () => {
    const dev = await devServer()
    let unlocked = true
    const one = await serving([dev.port], { unlocked: () => unlocked })
    const { cookie, device } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    expect((await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).status).toBe(
      200,
    )
    unlocked = false
    expect((await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).status).toBe(
      401,
    )
    // And the away view makes no grant either.
    const locked = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}/`, {
      headers: { cookie },
    })
    expect(locked.status).toBe(403)
    unlocked = true
    await appendDevice(one.home, {
      kind: 'revoked',
      device,
      at: new Date().toISOString(),
      why: 'revoked at the machine',
    })
    expect((await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).status).toBe(
      401,
    )
    expect(dev.seen).toHaveLength(1)
  })

  it('refuses a port that agent does not listen on, and closes one it stopped listening on', async () => {
    const dev = await devServer()
    const ports = [dev.port]
    const one = await serving(ports)
    const { cookie } = await pair(one)
    const other = await ask(one, `/p/parcel-api/refill-limiter/${dev.port + 1}/`, {
      headers: { cookie },
    })
    expect(other.status).toBe(404)
    const nobody = await ask(one, `/p/parcel-api/someone-else/${dev.port}/`, {
      headers: { cookie },
    })
    expect(nobody.status).toBe(404)
    const opened = await entered(one, cookie, '', dev.port)
    ports.length = 0
    const gone = await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })
    expect(gone.status).toBe(404)
    expect(dev.seen).toEqual([])
    // Closed: nothing listens at its origin any more.
    await expect(ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).rejects.toThrow()
  })

  it('opens nothing on the away view without a session, and leads a page opened that way to its agent', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const path = `/p/parcel-api/refill-limiter/${dev.port}/`
    expect((await ask(one, path)).status).toBe(401)
    const opened = await ask(one, path, {
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
    })
    expect(opened.status).toBe(302)
    expect(opened.headers.location).toContain('refill-limiter')
    expect(opened.headers.location).not.toContain(ENTER_PATH)
    expect(dev.seen).toEqual([])
  })

  it('makes no grant for a page of another site or another port of this name, cookie or not', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const path = `/p/parcel-api/refill-limiter/${dev.port}/`
    for (const site of ['same-site', 'cross-site']) {
      const got = await ask(one, path, { headers: { cookie, 'sec-fetch-site': site } })
      expect(got.status, site).toBe(403)
    }
    // Opened from the bar, a bookmark or the home screen, it is sent on.
    const typed = await ask(one, path, {
      headers: { cookie, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
    })
    expect(typed.status).toBe(302)
    expect(dev.seen).toEqual([])
  })

  it('is no path at all with acting off', async () => {
    const dev = await devServer()
    const one = await serving([dev.port], { acting: false })
    const { cookie } = await pair(one)
    const got = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}/`, { headers: { cookie } })
    expect(got.status).toBe(404)
  })

  it('says nothing answers where the server went, rather than anybody else’s page', async () => {
    const dev = await devServer()
    const gone = dev.port
    const one = await serving([gone])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', gone)
    await new Promise<void>((done) => {
      const server = upstreams.pop() as Server
      server.close(() => done())
    })
    const got = await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })
    expect(got.status).toBe(502)
    expect(got.text).toContain(`Nothing answers on port ${gone}`)
  })

  it('carries a WebSocket at its own origin for its device alone, and none at the away view', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    const up = await upgradeOn(opened.preview, '/hmr?token=1', {
      cookie: opened.cookie,
      origin: opened.origin,
    })
    expect(up.status).toBe(101)
    expect(dev.seen.at(-1)).toMatchObject({ method: 'UPGRADE', url: '/hmr?token=1' })
    expect(dev.seen.at(-1)?.headers.cookie).toBeUndefined()
    expect(dev.seen.at(-1)?.headers.origin).toBe(`http://localhost:${dev.port}`)
    const socket = up.socket as Duplex
    const echoed = await new Promise<string>((done) => {
      socket.once('data', (chunk: Buffer) => done(chunk.toString('utf8')))
      socket.write('hello')
    })
    expect(echoed).toBe('echo:hello')
    socket.destroy()

    const before = dev.seen.length
    expect((await upgradeOn(opened.preview, '/hmr', {})).status).toBe(401)
    expect((await upgradeOn(opened.preview, '/hmr', { cookie })).status).toBe(401)
    expect(
      (await upgradeOn(one, `/p/parcel-api/refill-limiter/${dev.port}/`, { cookie })).status,
    ).toBe(404)
    expect((await upgradeOn(one, '/api/stream', { cookie })).status).toBe(404)
    expect(dev.seen.length).toBe(before)
  })

  it('hands back the dev server’s own answer where it will not upgrade, and closes the socket', async () => {
    const dev = await devServer()
    // This dev server answers every upgrade with a refusal of its own.
    const server = upstreams.at(-1) as Server
    server.removeAllListeners('upgrade')
    server.on('upgrade', (_req: IncomingMessage, socket: Duplex) => {
      tunnels.push(socket)
      socket.end(
        'HTTP/1.1 426 Upgrade Required\r\nContent-Type: text/plain\r\nContent-Length: 4\r\nConnection: close\r\n\r\nnope',
      )
    })
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    const up = await upgradeOn(opened.preview, '/hmr', { cookie: opened.cookie })
    expect(up.status).toBe(426)
    expect(up.text).toBe('nope')
  })

  it('refuses an upgrade in words where nothing answers on the port any more', async () => {
    const dev = await devServer()
    const gone = dev.port
    const one = await serving([gone])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', gone)
    await new Promise<void>((done) => {
      const server = upstreams.pop() as Server
      server.close(() => done())
    })
    const up = await upgradeOn(opened.preview, '/hmr', { cookie: opened.cookie })
    expect(up.status).toBe(502)
    expect(up.text).toContain(`Nothing answers on port ${gone}`)
  })

  it('spends no grant followed after GRANT_MS, and lets no cookie in past PREVIEW_SESSION_MS', async () => {
    const dev = await devServer()
    let ahead = 0
    const one = await serving([dev.port], { now: () => Date.now() + ahead })
    const { cookie } = await pair(one)
    const path = `/p/parcel-api/refill-limiter/${dev.port}/`
    const sent = await ask(one, path, { headers: { cookie, 'sec-fetch-mode': 'navigate' } })
    const location = new URL(sent.headers.location ?? '')
    ahead = GRANT_MS + 1
    const late = await ask(at(one, location.origin), `${location.pathname}${location.search}`)
    expect(late.status).toBe(302)
    expect(late.headers.location).toBe(`${one.origin}${path}`)
    expect(late.headers['set-cookie']).toBeUndefined()
    // Entered in time, the cookie holds for its term and not a moment past it.
    const opened = await entered(one, cookie, '', dev.port)
    expect((await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).status).toBe(
      200,
    )
    ahead += PREVIEW_SESSION_MS + 1
    expect((await ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).status).toBe(
      401,
    )
    expect(dev.seen).toHaveLength(1)
  })

  it('carries no WebSocket to a port its agent stopped listening on, and closes the origin', async () => {
    const dev = await devServer()
    const ports = [dev.port]
    const one = await serving(ports)
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    ports.length = 0
    expect((await upgradeOn(opened.preview, '/hmr', { cookie: opened.cookie })).status).toBe(404)
    expect(dev.seen).toEqual([])
    await expect(ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).rejects.toThrow()
  })

  it(`keeps at most ${PREVIEW_ORIGINS_MOST} origins open, closing the one used longest ago`, async () => {
    // Ports nothing listens on: an origin opens on the grant, before anything is carried.
    const ports = Array.from({ length: PREVIEW_ORIGINS_MOST + 1 }, (_, n) => 61_000 + n)
    const one = await serving(ports)
    const { cookie } = await pair(one)
    const origins: string[] = []
    for (const port of ports) {
      const sent = await ask(one, `/p/parcel-api/refill-limiter/${port}/`, { headers: { cookie } })
      expect(sent.status).toBe(302)
      origins.push(new URL(sent.headers.location ?? '').origin)
    }
    expect(new Set(origins).size).toBe(ports.length)
    // The first is closed; the newest still answers (asking it to enter again).
    await expect(ask(at(one, origins[0] ?? ''), '/')).rejects.toThrow()
    expect((await ask(at(one, origins.at(-1) ?? ''), '/')).status).toBe(401)
  })

  it('ends every WebSocket it carries, and its origin, when the away view closes', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const opened = await entered(one, cookie, '', dev.port)
    const up = await upgradeOn(opened.preview, '/', { cookie: opened.cookie })
    const socket = up.socket as Duplex
    const ended = new Promise<void>((done) => socket.on('close', () => done()))
    await one.server.close()
    await ended
    await expect(ask(opened.preview, '/', { headers: { cookie: opened.cookie } })).rejects.toThrow()
  })
})

describe('a preview on the home network', () => {
  const NAME = 'studio.local'
  const servers: WebServer[] = []
  afterEach(async () => {
    for (const one of servers.splice(0)) await one.close()
  })

  /** One request over TLS to 127.0.0.1 at `NAME`, trusting `ca` alone. */
  function overTls(
    port: number,
    ca: string,
    path: string,
    headers: Record<string, string> = {},
    method = 'GET',
    body?: string,
  ): Promise<Answer> {
    return new Promise((done, failed) => {
      const req = tlsRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          servername: NAME,
          ca: [ca],
          agent: false,
          headers: { host: `${NAME}:${port}`, 'sec-fetch-site': 'same-origin', ...headers },
        },
        (res) => {
          let text = ''
          res.on('data', (chunk) => {
            text += chunk
          })
          const flat = Object.fromEntries(
            Object.entries(res.headers).map(([name, value]) => [
              name,
              Array.isArray(value) ? value.join(', ') : (value ?? ''),
            ]),
          )
          res.on('end', () => done({ status: res.statusCode ?? 0, headers: flat, text }))
        },
      )
      req.on('error', failed)
      if (body !== undefined) req.write(body)
      req.end()
    })
  }

  it('opens at the .local name on a port of its own, over the same certificate', async () => {
    const dev = await devServer()
    const home = await homeFor('previews-network')
    const tickets = new Tickets()
    const server = webServer({
      home,
      roots: FALLBACK_ROOTS,
      surface: { ...BASE, acting: true, network: { name: NAME, port: 0 }, passkeyMs: 3_600_000 },
      readingFor: reading,
      tickets,
      confirm: async () => ({ let: true }),
      acting: actingStub(),
      previews: { portsOf: (task) => (task === TASK ? [dev.port] : []) },
      networkAt: ['127.0.0.1'],
      // A browser on this machine at its .local name: its own door, no passkey to ask.
      interfaces: () => ({ lo: [{ address: '127.0.0.1', internal: true }] }),
    })
    servers.push(server)
    await server.listen()
    const port = Number(server.network?.split(':')[1])
    const ca = await readFile(join(home, NETWORK_TLS_DIR, 'ca.pem'), 'utf8')
    const origin = `https://${NAME}:${port}`
    const ticket = tickets.mint(`${origin}/pair`, Date.now())
    const paired = await overTls(
      port,
      ca,
      '/api/pair',
      { origin, 'content-type': 'application/json' },
      'POST',
      JSON.stringify({ ticket: ticket.value, label: 'Mac' }),
    )
    expect(paired.status).toBe(201)
    const cookie = (paired.headers['set-cookie'] ?? '').split(';')[0] ?? ''
    const sent = await overTls(port, ca, `/p/parcel-api/refill-limiter/${dev.port}/`, { cookie })
    expect(sent.status, sent.text).toBe(302)
    const location = new URL(sent.headers.location ?? '')
    expect(location.protocol).toBe('https:')
    expect(location.hostname).toBe(NAME)
    expect(location.port).not.toBe(String(port))
    const own = Number(location.port)
    const spent = await overTls(own, ca, `${location.pathname}${location.search}`)
    expect(spent.status).toBe(303)
    expect(spent.headers['set-cookie']).toContain('; Secure')
    const mine = (spent.headers['set-cookie'] ?? '').split(';')[0] ?? ''
    const got = await overTls(own, ca, '/', { cookie: mine })
    expect(got.status).toBe(200)
    expect(got.text).toBe('dev GET /')
  })
})
