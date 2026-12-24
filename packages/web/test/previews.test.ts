import { createServer, type IncomingMessage, request, type Server } from 'node:http'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type PreviewAt,
  previewAt,
  previewCookie,
  previewLocation,
  previewPath,
  previewReferred,
  previewRequestHeaders,
  previewResponseHeaders,
  previewRouteFor,
  withoutOurCookie,
} from '../src/previews.ts'
import { PREVIEW, ROUTES, routesFor } from '../src/routes.ts'
import { actingStub, ask, BASE, closeAll, pair, type Running, start } from './harness.ts'

// An agent's dev server, carried to the person's own device (`previews.ts`):
// what a preview's address is, what crosses each way, and — over a real
// listener and a real dev server on loopback — that only a paired device
// reaches it, only on a port that agent listens on, WebSockets included.

const TASK = 'parcel-api/refill-limiter'
const ORIGIN = 'https://studio.yak-bebop.ts.net'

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

/** A listener with acting on and one agent listening on `ports`. */
async function serving(ports: readonly number[], over: { acting?: boolean } = {}) {
  return start(
    { acting: over.acting ?? true },
    {
      acting: actingStub(),
      owned: { previews: { portsOf: (task) => (task === TASK ? ports : []) } },
    },
  )
}

/** An upgrade asked of the listener, and what came back first. */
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
      prefix: '/p/parcel-api/refill-limiter/5173',
      rest: '/src/main.ts?t=1',
      bare: false,
    })
    expect(previewAt('/p/parcel-api/refill-limiter/5173')).toMatchObject({ rest: '/', bare: true })
    expect(previewAt('/p/parcel-api/refill-limiter/5173/')).toMatchObject({
      rest: '/',
      bare: false,
    })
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

  it('leads a page’s request from its root back into the preview it came from, on this host alone', () => {
    const host = 'studio.yak-bebop.ts.net'
    expect(previewReferred(`${ORIGIN}/p/parcel-api/refill-limiter/5173/`, host)).toBe(
      '/p/parcel-api/refill-limiter/5173',
    )
    expect(previewReferred(`${ORIGIN}/p/parcel-api/refill-limiter/5173/src/a.ts`, host)).toBe(
      '/p/parcel-api/refill-limiter/5173',
    )
    expect(previewReferred(`https://elsewhere.example/p/a/b/5173/`, host)).toBeNull()
    expect(previewReferred(`${ORIGIN}/`, host)).toBeNull()
    expect(previewReferred('not a url', host)).toBeNull()
    expect(previewReferred(null, host)).toBeNull()
  })
})

describe('the preview route', () => {
  it('is built only where acting is, never public, and asked what acting is', () => {
    // A dev server takes posts as well as giving pages, so a preview is the
    // acting table's; and no link, code or share is a credential for one.
    expect(ROUTES).not.toContain(PREVIEW)
    expect(routesFor({ ...BASE, acting: false })).not.toContain(PREVIEW)
    expect(routesFor({ ...BASE, acting: true })).toContain(PREVIEW)
    expect(PREVIEW.public).toBeUndefined()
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

describe('what crosses to the dev server, and back', () => {
  const at = previewAt(`/p/parcel-api/refill-limiter/5173/x`) as PreviewAt

  it('never sends the away view’s cookie or token, and names the server as it names itself', () => {
    expect(withoutOurCookie('tade_away=abc; theme=dark; __Host-tade_away=def')).toBe('theme=dark')
    expect(withoutOurCookie('TADE_AWAY=abc')).toBeNull()
    const sent = previewRequestHeaders(
      {
        host: 'studio.yak-bebop.ts.net',
        cookie: 'tade_away=abc; sid=1',
        'x-tade-csrf': 'token',
        origin: ORIGIN,
        referer: `${ORIGIN}/p/parcel-api/refill-limiter/5173/page?q=1`,
        connection: 'keep-alive',
        'keep-alive': 'timeout=5',
        accept: 'text/html',
      },
      at,
      ORIGIN,
    )
    expect(sent).toEqual({
      host: 'localhost:5173',
      cookie: 'sid=1',
      origin: 'http://localhost:5173',
      referer: 'http://localhost:5173/page?q=1',
      accept: 'text/html',
    })
    // A page of the away view's own as the referrer is nothing the server needs.
    expect(
      previewRequestHeaders({ referer: `${ORIGIN}/?v=agents` }, at, ORIGIN).referer,
    ).toBeUndefined()
    // An upgrade says so, and nothing else about the connection crosses.
    expect(
      previewRequestHeaders({ connection: 'Upgrade', upgrade: 'websocket' }, at, ORIGIN, true),
    ).toMatchObject({ connection: 'Upgrade', upgrade: 'websocket' })
  })

  it('keeps the server’s cookies to its preview and never lets it set the away view’s', () => {
    expect(previewCookie('tade_away=evil; Path=/', at)).toBeNull()
    expect(previewCookie('__Host-tade_away=evil; Secure; Path=/', at)).toBeNull()
    expect(previewCookie('sid=1; Domain=localhost; Path=/app; HttpOnly', at)).toBe(
      'sid=1; HttpOnly; Path=/p/parcel-api/refill-limiter/5173/app',
    )
    expect(previewCookie('sid=1', at)).toBe('sid=1; Path=/p/parcel-api/refill-limiter/5173/')
  })

  it('puts a redirect back under the preview where it named the server or its root', () => {
    expect(previewLocation('/login', at)).toBe('/p/parcel-api/refill-limiter/5173/login')
    expect(previewLocation('http://localhost:5173/a?b', at)).toBe(
      '/p/parcel-api/refill-limiter/5173/a?b',
    )
    expect(previewLocation('http://127.0.0.1:5173', at)).toBe('/p/parcel-api/refill-limiter/5173/')
    expect(previewLocation('next', at)).toBe('next')
    expect(previewLocation('https://accounts.example/', at)).toBe('https://accounts.example/')
    expect(previewLocation('//cdn.example/x', at)).toBe('//cdn.example/x')
    expect(previewLocation('http://localhost:5174/', at)).toBe('http://localhost:5174/')
  })

  it('answers with the server’s own headers, less what may not be said to this origin', () => {
    const back = previewResponseHeaders(
      {
        'content-type': 'text/html',
        'content-security-policy': "default-src 'self'",
        'clear-site-data': '"*"',
        'service-worker-allowed': '/',
        'strict-transport-security': 'max-age=1',
        'transfer-encoding': 'chunked',
        'set-cookie': ['tade_away=evil', 'sid=1'],
        location: '/next',
      },
      at,
    )
    expect(back).toEqual({
      'content-type': 'text/html',
      'content-security-policy': "default-src 'self'",
      'set-cookie': ['sid=1; Path=/p/parcel-api/refill-limiter/5173/'],
      location: '/p/parcel-api/refill-limiter/5173/next',
      'cross-origin-opener-policy': 'same-origin-allow-popups',
    })
  })
})

describe('a preview, carried', () => {
  it('reaches the dev server for a paired device, every method, as the server is asked', async () => {
    const dev = await devServer(() => ({ headers: { 'set-cookie': ['tade_away=evil', 'sid=1'] } }))
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const path = `/p/parcel-api/refill-limiter/${dev.port}`
    const got = await ask(one, `${path}/hello?x=1`, {
      headers: { cookie: `${cookie}; theme=dark` },
    })
    expect(got.status).toBe(200)
    expect(got.text).toBe('dev GET /hello?x=1')
    // The away view's own cookie went nowhere, and the server's one never came back as it.
    expect(dev.seen[0]?.headers.cookie).toBe('theme=dark')
    expect(dev.seen[0]?.headers.host).toBe(`localhost:${dev.port}`)
    expect(got.headers['set-cookie']).toBe(`sid=1; Path=${path}/`)
    // Not the Desk's policy: the page is the dev server's.
    expect(got.headers['content-security-policy']).toBeUndefined()
    const posted = await ask(one, `${path}/form`, {
      method: 'POST',
      headers: { cookie, origin: one.origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1',
    })
    expect(posted.text).toBe('dev POST /form')
    expect(dev.seen.at(-1)).toMatchObject({ body: 'a=1' })
    expect(dev.seen.at(-1)?.headers.origin).toBe(`http://localhost:${dev.port}`)
    // Opened from the bar, a bookmark or the home screen, it opens too.
    const typed = await ask(one, `${path}/`, {
      headers: { cookie, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate' },
    })
    expect(typed.status).toBe(200)
  })

  it('puts the slash after the port, so the page’s own links are read against it', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const got = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}?a=1`, {
      headers: { cookie },
    })
    expect(got.status).toBe(308)
    expect(got.headers.location).toBe(`/p/parcel-api/refill-limiter/${dev.port}/?a=1`)
  })

  it('refuses a port that agent does not listen on, and an agent that listens on none', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const other = await ask(one, `/p/parcel-api/refill-limiter/${dev.port + 1}/`, {
      headers: { cookie },
    })
    expect(other.status).toBe(404)
    const nobody = await ask(one, `/p/parcel-api/someone-else/${dev.port}/`, {
      headers: { cookie },
    })
    expect(nobody.status).toBe(404)
    expect(dev.seen).toEqual([])
  })

  it('opens nothing without a session, and leads a page opened that way to its agent', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const path = `/p/parcel-api/refill-limiter/${dev.port}/`
    expect((await ask(one, path)).status).toBe(401)
    const opened = await ask(one, path, {
      headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' },
    })
    expect(opened.status).toBe(302)
    expect(opened.headers.location).toContain('refill-limiter')
    expect(dev.seen).toEqual([])
  })

  it('refuses a page of another site or another port of this name, cookie or not', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const path = `/p/parcel-api/refill-limiter/${dev.port}/`
    for (const site of ['same-site', 'cross-site']) {
      const got = await ask(one, path, { headers: { cookie, 'sec-fetch-site': site } })
      expect(got.status, site).toBe(403)
    }
    expect(dev.seen).toEqual([])
  })

  it('is no path at all with acting off', async () => {
    const dev = await devServer()
    const one = await serving([dev.port], { acting: false })
    const { cookie } = await pair(one)
    const got = await ask(one, `/p/parcel-api/refill-limiter/${dev.port}/`, { headers: { cookie } })
    expect(got.status).toBe(404)
    // Nor is anything led into one.
    const led = await ask(one, '/src/main.ts', {
      headers: { cookie, referer: `${one.origin}/p/parcel-api/refill-limiter/${dev.port}/` },
    })
    expect(led.status).toBe(404)
  })

  it('leads a request from a preview’s page back into it, and a Desk’s own request nowhere', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const from = `${one.origin}/p/parcel-api/refill-limiter/${dev.port}/`
    const led = await ask(one, '/src/main.ts?v=1', { headers: { referer: from } })
    expect(led.status).toBe(307)
    expect(led.headers.location).toBe(`/p/parcel-api/refill-limiter/${dev.port}/src/main.ts?v=1`)
    // Even a path of the away view's own: that page asked its server, not this one.
    const api = await ask(one, '/api/snapshot', { headers: { referer: from } })
    expect(api.status).toBe(307)
    // Another host's page is not this one's preview.
    const elsewhere = await ask(one, '/api/snapshot', {
      headers: { referer: `http://elsewhere.example/p/parcel-api/refill-limiter/${dev.port}/` },
    })
    expect(elsewhere.status).toBe(401)
  })

  it('says nothing answers where the server went, rather than anybody else’s page', async () => {
    const dev = await devServer()
    const gone = dev.port
    await new Promise<void>((done) => {
      const server = upstreams.pop() as Server
      server.close(() => done())
    })
    const one = await serving([gone])
    const { cookie } = await pair(one)
    const got = await ask(one, `/p/parcel-api/refill-limiter/${gone}/`, { headers: { cookie } })
    expect(got.status).toBe(502)
    expect(got.text).toContain(`Nothing answers on port ${gone}`)
  })

  it('carries a WebSocket both ways for a paired device, and refuses one for anybody else', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const path = `/p/parcel-api/refill-limiter/${dev.port}/hmr?token=1`
    const up = await upgradeOn(one, path, { cookie, origin: one.origin })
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
    expect((await upgradeOn(one, path, {})).status).toBe(401)
    expect(
      (await upgradeOn(one, `/p/parcel-api/refill-limiter/${dev.port + 1}/`, { cookie })).status,
    ).toBe(404)
    expect((await upgradeOn(one, '/api/stream', { cookie })).status).toBe(404)
    expect(dev.seen.length).toBe(before)
  })

  it('ends every WebSocket it carries when the away view closes', async () => {
    const dev = await devServer()
    const one = await serving([dev.port])
    const { cookie } = await pair(one)
    const up = await upgradeOn(one, `/p/parcel-api/refill-limiter/${dev.port}/`, { cookie })
    const socket = up.socket as Duplex
    const ended = new Promise<void>((done) => socket.on('close', () => done()))
    await one.server.close()
    await ended
  })
})
