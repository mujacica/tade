import { createServer, type IncomingHttpHeaders, request, type Server } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import type { TadeEvent } from '@tade/core/events'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cookieOf,
  ENTER_MS,
  NO_PREVIEWS,
  type Preview,
  Previews,
  previewsOf,
  ReachedSocket,
  withoutCookie,
} from '../src/previews.ts'

// A preview, served as a browser meets it: at its own host, refused until it
// was entered from the desk, then carried into the box and back — a page, its
// assets over the connections kept, and its dev server's socket. `reach` here
// dials a server on this machine, which is what the node's dialer does inside
// a box (`@tade/node`'s `reach.test.ts` holds that half).

const DOMAIN = 'preview.test'

let dev: Server
let devPort: number
/** What the dev server was last sent, as it read it. */
let heard: { url: string; headers: IncomingHttpHeaders } | null = null
let front: Server
let frontPort: number
let journal: TadeEvent[] = []
let reached = 0
let readers = new Set(['u_amir'])
let now = 1_000_000
let previews: Previews
/** Every socket the dev server upgraded, which no server closes for it. */
const upgraded = new Set<import('node:net').Socket>()

beforeAll(async () => {
  dev = createServer((req, res) => {
    heard = { url: req.url ?? '', headers: req.headers }
    res.writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'app=1; Path=/' })
    res.end(`dev server: ${req.method} ${req.url}`)
  })
  // Its hot-reload socket, answered by hand: the upgrade, then an echo.
  dev.on('upgrade', (req, socket) => {
    upgraded.add(socket as import('node:net').Socket)
    heard = { url: req.url ?? '', headers: req.headers }
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n',
    )
    socket.on('data', (data) => socket.write(`echo:${data.toString()}`))
  })
  await new Promise<void>((resolve) => dev.listen(0, '127.0.0.1', resolve))
  devPort = (dev.address() as AddressInfo).port

  previews = new Previews({
    domain: () => DOMAIN,
    urlOf: (host) => `http://${host}:${frontPort}/`,
    lines: async () => journal,
    append: async (input) => {
      journal.push({
        seq: journal.length + 1,
        ts: new Date(now).toISOString(),
        urgency: 'routine',
        task: null,
        lane: null,
        run: null,
        detail: {},
        ...input,
      } as TadeEvent)
    },
    reach: async (_task, port, bytes, ended) => {
      reached++
      return new Promise((resolve) => {
        const socket = connect(port, '127.0.0.1')
        socket.once('connect', () =>
          resolve({
            write: (data) => socket.write(data),
            resize: () => {},
            close: () => socket.end(),
          }),
        )
        socket.once('error', () => resolve(`nothing listens on port ${port} in the box`))
        socket.on('data', (data: Buffer) => bytes(new Uint8Array(data)))
        socket.on('close', () => ended('the connection closed'))
      })
    },
    mayRead: async (user) => readers.has(user),
    deskOf: (task) => `https://desk.test/desk/tasks/${task}`,
    clock: () => now,
  })
  front = createServer((req, res) => {
    if (previews.takes(req)) return void previews.request(req, res)
    res.writeHead(200)
    res.end('the desk')
  })
  front.on('upgrade', (req, socket, head) => {
    if (previews.takes(req)) return previews.upgrade(req, socket, head)
    socket.destroy()
  })
  await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', resolve))
  frontPort = (front.address() as AddressInfo).port
})

afterAll(async () => {
  previews.end()
  for (const socket of upgraded) socket.destroy()
  front.closeAllConnections()
  dev.closeAllConnections()
  await new Promise((resolve) => front.close(resolve))
  await new Promise((resolve) => dev.close(resolve))
})

/** A request to the front door as a browser at `host` makes it. */
function get(
  host: string,
  path: string,
  cookie?: string,
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: frontPort,
        path,
        headers: { host: `${host}:${frontPort}`, ...(cookie ? { cookie } : {}) },
      },
      (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on('error', reject)
    req.end()
  })
}

/** A preview entered from the desk as `user`: the cookie its host set. */
async function entered(one: Preview, user = 'u_amir'): Promise<string> {
  const at = new URL(await previews.enter(user, one.id))
  const spent = await get(one.host, `${at.pathname}${at.search}`)
  expect(spent.status).toBe(303)
  expect(spent.headers.location).toBe('/')
  const set = String(spent.headers['set-cookie'])
  expect(set).toMatch(/HttpOnly/)
  expect(set).not.toMatch(/Domain=/i)
  return set.split(';')[0] as string
}

describe('what is open', () => {
  it('is opened until closed, or until its task’s box stops', () => {
    const line = (seq: number, type: string, task: string, detail: Record<string, unknown>) =>
      ({ seq, ts: 't', type, urgency: 'routine', task, lane: null, run: null, detail }) as TadeEvent
    const opened = (seq: number, id: string, task: string) =>
      line(seq, 'preview_opened', task, { preview: id, port: 5173, host: `${id}.x.y`, url: 'u' })
    const open = previewsOf([
      opened(1, 'pa', 'demo/a'),
      opened(2, 'pb', 'demo/b'),
      opened(3, 'pc', 'demo/c'),
      line(4, 'preview_closed', 'demo/a', { preview: 'pa', why: 'asked' }),
      line(5, 'box_stopped', 'demo/b', { box: 'b' }),
    ])
    expect([...open.keys()]).toEqual(['pc'])
  })
})

describe('a preview', () => {
  it('is offered where previews are served, once per port, and of a port a dev server uses', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort, label: 'the app' })
    expect(one.host).toMatch(/^p[a-z0-9]{11}\.preview\.test$/)
    expect(one.url).toBe(`http://${one.host}:${frontPort}/`)
    expect(await previews.offer({ task: 'demo/ui', port: devPort })).toEqual(one)
    await expect(previews.offer({ task: 'demo/ui', port: 80 })).rejects.toThrow(/1024 to 65535/)
    const none = new Previews({
      domain: () => '',
      lines: async () => [],
      append: async () => {},
      reach: async () => 'no',
      mayRead: async () => true,
      deskOf: () => '',
    })
    await expect(none.offer({ task: 'demo/ui', port: devPort })).rejects.toThrow(NO_PREVIEWS)
  })

  it('serves nothing of its box to a browser that was not sent from the desk', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort })
    const refused = await get(one.host, '/')
    expect(refused.status).toBe(401)
    expect(refused.body).toContain('https://desk.test/desk/tasks/demo/ui')
    expect(refused.body).not.toContain('dev server')
    expect(refused.headers['content-security-policy']).toContain("default-src 'none'")
    // Another host is not a preview, and a made-up id under the name is none open.
    expect((await get('desk.test', '/')).body).toBe('the desk')
    expect((await get(`p00000000000.${DOMAIN}`, '/')).status).toBe(404)
  })

  it('is entered once from the desk, then carried into the box over connections it keeps', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort })
    const cookie = await entered(one)
    const before = reached
    const page = await get(one.host, '/src/main.ts?t=1', `${cookie}; theirs=kept`)
    expect(page.status).toBe(200)
    expect(page.body).toBe('dev server: GET /src/main.ts?t=1')
    expect(page.headers['x-robots-tag']).toBe('noindex')
    expect(page.headers['set-cookie']).toEqual(['app=1; Path=/'])
    // The box is sent its own host, the real one beside it, and never the preview's cookie.
    expect(heard?.headers.host).toBe(`localhost:${devPort}`)
    expect(heard?.headers['x-forwarded-host']).toBe(`${one.host}:${frontPort}`)
    expect(heard?.headers.cookie).toBe('theirs=kept')
    for (const path of ['/a.js', '/b.js', '/c.css']) {
      expect((await get(one.host, path, cookie)).body).toBe(`dev server: GET ${path}`)
    }
    // Four requests one after another, one connection into the box.
    expect(reached - before).toBe(1)
  })

  it('carries its dev server’s socket both ways', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort })
    const cookie = await entered(one)
    const socket = connect(frontPort, '127.0.0.1')
    let got = ''
    socket.on('data', (data) => (got += data.toString()))
    socket.write(
      `GET /@vite/client HTTP/1.1\r\nhost: ${one.host}\r\ncookie: ${cookie}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`,
    )
    await expect.poll(() => got).toContain('101 Switching Protocols')
    socket.write('ping')
    await expect.poll(() => got).toContain('echo:ping')
    expect(heard?.url).toBe('/@vite/client')
    expect(heard?.headers.cookie).toBeUndefined()
    socket.destroy()
    // The preview's own origin is the loopback's to the box, as its host is; any other is sent as it came.
    const own = new URL(one.url).origin
    for (const [origin, sent] of [
      [own, `http://localhost:${devPort}`],
      ['https://elsewhere.example', 'https://elsewhere.example'],
    ] as const) {
      const from = connect(frontPort, '127.0.0.1')
      let back = ''
      from.on('data', (data) => (back += data.toString()))
      from.write(
        `GET /@vite/client HTTP/1.1\r\nhost: ${new URL(one.url).host}\r\norigin: ${origin}\r\ncookie: ${cookie}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`,
      )
      await expect.poll(() => back).toContain('101 Switching Protocols')
      expect(heard?.headers.origin).toBe(sent)
      from.destroy()
    }
    // And refuses one that was not entered.
    const stranger = connect(frontPort, '127.0.0.1')
    let told = ''
    stranger.on('data', (data) => (told += data.toString()))
    stranger.write(
      `GET / HTTP/1.1\r\nhost: ${one.host}\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n`,
    )
    await expect.poll(() => told).toContain('401 Unauthorized')
    stranger.destroy()
  })

  it('spends a code once and only in time, and only for somebody who may read the task', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort })
    const at = new URL(await previews.enter('u_amir', one.id))
    expect((await get(one.host, `${at.pathname}${at.search}`)).status).toBe(303)
    expect((await get(one.host, `${at.pathname}${at.search}`)).status).toBe(401)
    const late = new URL(await previews.enter('u_amir', one.id))
    now += ENTER_MS
    expect((await get(one.host, `${late.pathname}${late.search}`)).status).toBe(401)
    await expect(previews.enter('u_bea', one.id)).rejects.toThrow(/no preview/)
  })

  it('stops serving somebody taken off, and anybody once it is closed', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: devPort })
    const cookie = await entered(one)
    expect((await get(one.host, '/', cookie)).status).toBe(200)
    readers = new Set()
    expect((await get(one.host, '/', cookie)).status).toBe(401)
    readers = new Set(['u_amir'])
    expect(await previews.close(one.id, 'asked')).toBe(true)
    now += 2_000
    expect((await get(one.host, '/', cookie)).status).toBe(404)
    expect(await previews.close(one.id, 'asked')).toBe(false)
    journal = journal.filter(() => true)
  })

  it('says why, where nothing listens on its port', async () => {
    const one = await previews.offer({ task: 'demo/ui', port: 1025 })
    const cookie = await entered(one)
    const failed = await get(one.host, '/', cookie)
    expect(failed.status).toBe(502)
    expect(failed.body).toContain('nothing listens on port 1025 in the box')
  })
})

describe('a connection into a box', () => {
  it('holds back what the box sends while nobody reads it, and lets it go once read', () => {
    const told: string[] = []
    const stream = new ReachedSocket()
    // Full before the side is even handed over: it is told at once.
    stream.came(Buffer.alloc(stream.readableHighWaterMark))
    expect(told).toEqual([])
    stream.carried({
      write: () => {},
      resize: () => {},
      close: () => {},
      pause: () => told.push('pause'),
      resume: () => told.push('resume'),
    })
    expect(told).toEqual(['pause'])
    // What was already on its way is kept, and the side is not told twice.
    stream.came(Buffer.alloc(1_000))
    expect(told).toEqual(['pause'])
    // Read, and it goes on; read while it is going on, and nothing more is said.
    // Asked by size: a bare read() hands back all of it on Node 22, only the first chunk on 26.
    const waiting = stream.readableLength
    expect(waiting).toBe(stream.readableHighWaterMark + 1_000)
    expect(stream.read(waiting)?.length).toBe(waiting)
    expect(told).toEqual(['pause', 'resume'])
    stream.came(Buffer.alloc(10))
    stream.read()
    expect(told).toEqual(['pause', 'resume'])
    stream.destroy()
  })

  it('takes no more from the browser until the side has sent on what it was written', async () => {
    const waiting: (() => void)[] = []
    const written: number[] = []
    const stream = new ReachedSocket()
    stream.carried({
      write: (data) => written.push(data.length),
      resize: () => {},
      close: () => {},
      sent: (done) => void waiting.push(done),
    })
    let done = false
    stream.write(Buffer.alloc(100), () => (done = true))
    // A second write waits behind the first, unwritten, as a socket's would.
    stream.write(Buffer.alloc(50))
    await new Promise((resolve) => setImmediate(resolve))
    expect(written).toEqual([100])
    expect(done).toBe(false)
    waiting.shift()?.()
    await new Promise((resolve) => setImmediate(resolve))
    expect(done).toBe(true)
    expect(written).toEqual([100, 50])
    stream.destroy()
  })

  it('carries a side that cannot hold back as it is', () => {
    const stream = new ReachedSocket()
    stream.carried({ write: () => {}, resize: () => {}, close: () => {} })
    stream.came(Buffer.alloc(stream.readableHighWaterMark * 2))
    expect(stream.read()?.length).toBe(stream.readableHighWaterMark * 2)
    stream.destroy()
  })
})

describe('the preview’s cookie', () => {
  it('is read out of a Cookie header, and taken out of what is sent on', () => {
    expect(cookieOf('a=1; tade_preview=xyz; b=2', 'tade_preview')).toBe('xyz')
    expect(cookieOf('a=1', 'tade_preview')).toBeNull()
    expect(withoutCookie('a=1; tade_preview=xyz; b=2', 'tade_preview')).toBe('a=1; b=2')
    expect(withoutCookie('tade_preview=xyz', 'tade_preview')).toBe('')
  })
})
