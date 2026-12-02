import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PROTOCOL_VERSION } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { linkOver } from '../src/links.ts'
import type { Remote, RemoteLink } from '../src/port.ts'

// A remote that breaks in the ways a network does, which a far end that
// behaves never will: a connection cut in the middle of a stream, and in the
// middle of carrying a presence. Node destroys the answer and raises `aborted`
// on it only for a listener, so what reaches the follower is a `close` — and
// what that must come to is a link that is down and keeps what it held, never
// one still called live over a dead socket, and a presence that says it did
// not get there rather than a beat that waits on it.

const EPOCH = '7f3a9c21-0000-4000-8000-000000000000'

const SNAPSHOT = JSON.stringify({
  v: PROTOCOL_VERSION,
  fresh: {
    at: '',
    epoch: EPOCH,
    rev: 1,
    openedAt: '',
    machineUpSince: null,
    spendSince: null,
    warnings: [],
  },
  you: {},
  pages: {},
  projects: [{ name: 'api', title: '', open: true, can: [], cannot: [] }],
  tasks: [],
  queue: [],
  findings: [],
  notes: [],
  plans: [],
  chat: [],
  intake: [],
  sources: [],
  runs: [],
  workflows: [],
})

const REMOTE: Remote = {
  name: 'vps',
  address: 'here',
  tade: 'tade',
  session: { device: 'ab12cd34', cookie: 'ab12cd34.secret', csrf: 'token', host: 'localhost:7654' },
}

const servers: Server[] = []
const links: RemoteLink[] = []

afterEach(async () => {
  await Promise.all(links.map((link) => link.shutdown()))
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))))
  links.length = 0
  servers.length = 0
})

/** A listener that answers the stream with a snapshot, and then does what `then` says. */
async function remote(then: (res: ServerResponse, path: string) => void): Promise<number> {
  const server = createServer((req, res) => {
    req.socket.on('error', () => {})
    if (req.url === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(`event: snapshot\nid: ${EPOCH}:1\ndata: ${SNAPSHOT}\n\n`)
    }
    then(res, req.url ?? '')
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return (server.address() as AddressInfo).port
}

/** What this machine says it is called, in every link a test makes. */
const NAME = 'laptop'

function linkTo(
  port: number,
  figures?: () => unknown,
  name: () => string = () => NAME,
): RemoteLink {
  const link = linkOver(
    {
      id: 'test',
      capabilities: { pairs: false, identifies: false, terminals: false, fetches: false },
      programs: [],
      pair: () => Promise.reject(new Error('not here')),
      unpair: () => Promise.reject(new Error('not here')),
      reaching: () => ({ reach: async () => ({ host: '127.0.0.1', port }), drop: async () => {} }),
      connect: () => Promise.reject(new Error('not here')),
    },
    { home: '/nonexistent/home', name, ...(figures && { figures }) },
  )
  links.push(link)
  return link
}

async function until(link: RemoteLink, what: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000
  while (!holds()) {
    if (Date.now() > deadline)
      throw new Error(`waited for ${what}: ${JSON.stringify(link.held('vps')?.link)}`)
    link.beat(Date.now())
    await new Promise((done) => setTimeout(done, 20))
  }
}

describe('a remote whose connection is cut', () => {
  it('in the middle of a stream is a link that is down, holding what it had', async () => {
    let cut = false
    const port = await remote((res, path) => {
      if (path !== '/api/stream' || cut) return
      cut = true
      setTimeout(() => res.socket?.destroy(), 50)
    })
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the snapshot', () => link.held('vps')?.projection !== null)
    await until(link, 'the link down', () => link.held('vps')?.link.kind === 'down')
    expect(link.held('vps')?.projection?.projects.map((p) => p.name)).toEqual(['api'])
  })

  it('in the middle of carrying a presence is said, and the stream goes on', async () => {
    const port = await remote((res, path) => {
      if (path === '/api/presence') res.socket?.destroy()
    })
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the link up', () => link.held('vps')?.link.kind === 'live')
    link.present(Date.now() - 1_000)
    await until(link, 'the presence said', () => (link.held('vps')?.presence ?? null) !== null)
    expect(link.held('vps')?.presence).toContain('connection dropped')
    expect(link.held('vps')?.link.kind).toBe('live')
  })
})

describe('this machine telling a remote it is up', () => {
  /** A remote that writes down every body posted to `/api/seen`, and answers each. */
  async function listening(): Promise<{ port: number; heard: unknown[] }> {
    const heard: unknown[] = []
    const port = await remote((res, path) => {
      if (path !== '/api/seen') return
      let body = ''
      res.req.setEncoding('utf8')
      res.req.on('data', (chunk: string) => {
        body += chunk
      })
      res.req.on('end', () => {
        heard.push(JSON.parse(body))
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      })
    })
    return { port, heard }
  }

  it('says so once the stream is up, how long it slept once it woke, and goodbye as its Tade closes', async () => {
    const { port, heard } = await listening()
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the first word', () => heard.length >= 1)
    expect(heard[0]).toEqual({ state: 'up', name: NAME })
    // A wake an hour long: the stream is let go of, dialled again, and the first word says the sleep.
    const went = Date.now() - 3_600_000
    link.wake(Date.now(), went)
    await until(link, 'the word after the wake', () =>
      heard.some((one) => (one as { slept?: number }).slept !== undefined),
    )
    const slept = heard.find((one) => (one as { slept?: number }).slept !== undefined) as {
      slept: number
    }
    expect(slept.slept).toBeGreaterThanOrEqual(3_600_000)
    await until(link, 'the link up again', () => link.held('vps')?.link.kind === 'live')
    await link.goodbye()
    expect(heard.at(-1)).toEqual({ state: 'closed' })
  })

  it('says this machine’s own figures with its word, and an older Tade there is told it without them', async () => {
    const figures = { at: 'now', cpu: 12 }
    const { port, heard } = await listening()
    const link = linkTo(port, () => figures)
    link.open(REMOTE)
    await until(link, 'the first word', () => heard.length >= 1)
    expect(heard[0]).toEqual({ state: 'up', host: figures, name: NAME })
    // A remote with no figures on its own snapshot — an older Tade — is held with none.
    await until(link, 'the snapshot', () => link.held('vps')?.projection !== null)
    expect(link.held('vps')?.projection?.host).toBeNull()

    const bodies: unknown[] = []
    const older = await remote((res, path) => {
      if (path !== '/api/seen') return
      let body = ''
      res.req.setEncoding('utf8')
      res.req.on('data', (chunk: string) => {
        body += chunk
      })
      res.req.on('end', () => {
        const read = JSON.parse(body) as Record<string, unknown>
        bodies.push(read)
        res.writeHead('host' in read ? 400 : 200).end('{}')
      })
    })
    const old = linkTo(older, () => figures)
    old.open({ ...REMOTE, name: 'vps' })
    await until(old, 'the word said again without them', () => bodies.length >= 3)
    expect(bodies.slice(0, 3)).toEqual([
      { state: 'up', host: figures, name: NAME },
      { state: 'up', host: figures },
      { state: 'up' },
    ])
    // Not offered again on every word until its stream opens again.
    for (let at = 1; at <= 3; at++) old.beat(Date.now() + 15_000 * at)
    await until(old, 'the next words', () => bodies.length >= 4)
    expect(bodies.slice(3).every((one) => !('host' in (one as object)))).toBe(true)
    expect(bodies.slice(3).every((one) => !('name' in (one as object)))).toBe(true)
  })

  it('says what this machine is called now, and a Tade there that takes figures but no name keeps the figures', async () => {
    let called = 'laptop'
    const { port, heard } = await listening()
    const link = linkTo(port, undefined, () => called)
    link.open(REMOTE)
    await until(link, 'the first word', () => heard.length >= 1)
    expect(heard[0]).toEqual({ state: 'up', name: 'laptop' })
    // Asked at every word, so a name changed since is the one said next.
    called = 'studio'
    link.beat(Date.now() + 15_000)
    await until(link, 'the word with the new name', () => heard.length >= 2)
    expect(heard[1]).toEqual({ state: 'up', name: 'studio' })

    const figures = { at: 'now', cpu: 12 }
    const bodies: unknown[] = []
    const older = await remote((res, path) => {
      if (path !== '/api/seen') return
      let body = ''
      res.req.setEncoding('utf8')
      res.req.on('data', (chunk: string) => {
        body += chunk
      })
      res.req.on('end', () => {
        const read = JSON.parse(body) as Record<string, unknown>
        bodies.push(read)
        res.writeHead('name' in read ? 400 : 200).end('{}')
      })
    })
    const old = linkTo(older, () => figures)
    old.open(REMOTE)
    await until(old, 'the word said again without the name', () => bodies.length >= 2)
    expect(bodies.slice(0, 2)).toEqual([
      { state: 'up', host: figures, name: NAME },
      { state: 'up', host: figures },
    ])
    for (let at = 1; at <= 3; at++) old.beat(Date.now() + 15_000 * at)
    await until(old, 'the next words', () => bodies.length >= 3)
    expect(bodies.slice(2)).toEqual(bodies.slice(2).map(() => ({ state: 'up', host: figures })))
  })

  it('stops asking a remote that does not take it, and says goodbye to nothing there', async () => {
    let asked = 0
    const port = await remote((res, path) => {
      if (path !== '/api/seen') return
      asked++
      res.writeHead(404).end()
    })
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the first word refused', () => asked === 1)
    for (let at = 0; at < 5; at++) link.beat(Date.now() + 60_000 * (at + 1))
    await link.goodbye()
    expect(asked).toBe(1)
  })

  it('says where what it heard could not be kept on this machine', async () => {
    const { port } = await listening()
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the keeping said', () => (link.held('vps')?.kept ?? null) !== null)
    expect(link.held('vps')?.kept).toContain('could not be kept')
  })
})

// A Tade too busy to answer is not one that went: its connection is up and
// something there takes one. It is kept, drawn as of when it was last heard,
// and not let go of and dialled again (five times in two minutes on 2
// December, each time with everything a link coming up sets going).
describe('a remote whose stream has gone quiet', () => {
  /** A remote that answers while `up`, and takes connections and answers nothing while not. */
  async function busyRemote() {
    const held: (() => void)[] = []
    let up = true
    let streams = 0
    const port = await remote((res, path) => {
      if (path === '/api/stream') {
        streams += 1
        return
      }
      const answer = () => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"answered":true}')
      }
      if (up) answer()
      else held.push(answer)
    })
    return {
      port,
      streams: () => streams,
      stop: () => {
        up = false
      },
      go: () => {
        up = true
        for (const answer of held.splice(0)) answer()
      },
    }
  }

  /** A link whose clock a test moves, and every kind it has been. */
  function clocked(port: number) {
    let ahead = 0
    const kinds: string[] = []
    const now = () => Date.now() + ahead
    const link = linkOver(
      {
        id: 'test',
        capabilities: { pairs: false, identifies: false, terminals: false, fetches: false },
        programs: [],
        pair: () => Promise.reject(new Error('not here')),
        unpair: () => Promise.reject(new Error('not here')),
        reaching: () => ({
          reach: async () => ({ host: '127.0.0.1', port }),
          drop: async () => {},
        }),
        connect: () => Promise.reject(new Error('not here')),
      },
      { home: '/nonexistent/home', name: () => NAME, now },
    )
    links.push(link)
    link.watch(() => kinds.push(link.held('vps')?.link.kind ?? 'none'))
    const beatUntil = async (what: string, holds: () => boolean) => {
      const deadline = Date.now() + 20_000
      while (!holds()) {
        if (Date.now() > deadline) throw new Error(`waited for ${what}`)
        link.beat(now())
        await new Promise((done) => setTimeout(done, 20))
      }
    }
    return {
      link,
      kinds,
      beatUntil,
      move: (ms: number) => {
        ahead += ms
      },
    }
  }

  it('is busy, and kept, while it takes a connection and answers nothing', {
    timeout: 30_000,
  }, async () => {
    const far = await busyRemote()
    const { link, kinds, beatUntil, move } = clocked(far.port)
    link.open(REMOTE)
    await beatUntil('the snapshot', () => link.held('vps')?.projection != null)
    const heardAt = link.held('vps')?.heardAt
    far.stop()
    move(25_000)
    await beatUntil('it busy', () => link.held('vps')?.busy != null)
    expect(link.held('vps')?.busy).toBe(heardAt)
    // Looked at again and again, and still the same link.
    for (let n = 0; n < 5; n++) {
      move(25_000)
      link.beat(Date.now())
    }
    expect(link.held('vps')?.link.kind).toBe('live')
    expect(kinds).not.toContain('down')
    expect(far.streams()).toBe(1)
    // What is asked of it meanwhile says so, rather than that it is gone.
    await expect(link.request('vps', '/api/since', { back: 0 }, { within: 300 })).rejects.toThrow(
      /did not answer within 0\.3s: its Tade is running and too busy to answer/,
    )
    // It answers again: read from its cursor, and no longer busy.
    far.go()
    move(25_000)
    await beatUntil('it heard again', () => link.held('vps')?.busy === null && far.streams() > 1)
    expect(kinds).not.toContain('down')
  })

  it('is lost once nothing there takes a connection any more', async () => {
    const far = await busyRemote()
    const { link, beatUntil, move } = clocked(far.port)
    link.open(REMOTE)
    await beatUntil('the snapshot', () => link.held('vps')?.projection != null)
    const server = servers.at(-1)
    // No more connections are taken, and the stream stays open: a cable pulled.
    server?.close()
    move(25_000)
    await beatUntil('it lost', () => link.held('vps')?.link.kind === 'down')
    const lost = link.held('vps')?.link
    expect(lost?.kind === 'down' && lost.said).toContain('went quiet')
    servers.pop()
    server?.closeAllConnections()
  })

  it('answers a read across a connection cut under it, within its time', async () => {
    let cuts = 0
    const port = await remote((res, path) => {
      if (path !== '/api/agent/api/one') return
      cuts += 1
      if (cuts <= 2) res.socket?.destroy()
      else {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"lines":[]}')
      }
    })
    const link = linkTo(port)
    link.open(REMOTE)
    await until(link, 'the link up', () => link.held('vps')?.link.kind === 'live')
    expect(await link.request('vps', '/api/agent/api/one')).toEqual({
      status: 200,
      body: { lines: [] },
    })
    expect(cuts).toBe(3)
    // A change is not a read: asked once, and what is not known is not called a no.
    cuts = 0
    await expect(link.request('vps', '/api/agent/api/one', {})).rejects.toMatchObject({
      sent: true,
    })
    expect(cuts).toBe(1)
  })
})
