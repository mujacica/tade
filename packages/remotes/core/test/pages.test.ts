import { Agent, createServer, type IncomingHttpHeaders, request, type Server } from 'node:http'
import { type AddressInfo, connect } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { isPage, LinkError, type PagesHere, pagesOver, type Remote } from '../src/index.ts'

// Another machine's connect pages served here (`pages.ts`), against a far end
// that is a plain listener writing down what reached it: what it is handed is
// the whole question — the browser's own `Host` and `Origin`, and none of this
// machine's cookies — and what a browser here is handed back. The conformance
// suite holds every link to the same through a real away view.

const REMOTE: Remote = {
  name: 'vps',
  address: 'vps',
  tade: 'tade',
  session: { device: 'd', cookie: 'd.c', csrf: 'x', host: 'localhost:1' },
}

interface Reached {
  method: string | undefined
  url: string | undefined
  headers: IncomingHttpHeaders
  body: string
}

let far: Server | null = null
let pages: PagesHere | null = null

afterEach(async () => {
  await pages?.close()
  pages = null
  await new Promise<void>((done) => (far === null ? done() : far.close(() => done())))
  far = null
})

/** A far end that answers every request, and what reached it. */
async function farEnd(
  answer: (
    res: import('node:http').ServerResponse,
    req: import('node:http').IncomingMessage,
  ) => void = (res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'tade=theirs; Path=/' })
    res.end('<h1>Connect</h1>')
  },
): Promise<{ reached: Reached[]; dial: () => Promise<Duplex> }> {
  const reached: Reached[] = []
  far = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
    })
    req.on('end', () => {
      reached.push({ method: req.method, url: req.url, headers: req.headers, body })
      answer(res, req)
    })
  })
  await new Promise<void>((done) => far?.listen(0, '127.0.0.1', done))
  const port = (far.address() as AddressInfo).port
  const dial = () =>
    new Promise<Duplex>((done, failed) => {
      const socket = connect({ host: '127.0.0.1', port })
      socket.once('connect', () => done(socket))
      socket.once('error', failed)
    })
  return { reached, dial }
}

/** One request to the pages as a browser here makes it, with headers it is free to send. */
function ask(
  url: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; agent?: Agent } = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  return new Promise((done, failed) => {
    const req = request(
      url,
      { method: options.method ?? 'GET', headers: options.headers, agent: options.agent },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          body += chunk
        })
        res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body }))
      },
    )
    req.on('error', failed)
    req.end(options.body)
  })
}

describe('another machine’s connect pages, served here', () => {
  it('passes the page and a press with the browser’s own Host and Origin, and none of this machine’s cookies', async () => {
    const { reached, dial } = await farEnd()
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url)
    const page = await ask(pages.url, {
      headers: { cookie: 'tade_session=this-machines-own', authorization: 'Bearer here' },
    })
    expect(page.status).toBe(200)
    expect(page.body).toBe('<h1>Connect</h1>')
    // Nothing that far end says may land on this machine's own away view.
    expect(page.headers['set-cookie']).toBeUndefined()
    const press = await ask(`${here.origin}/connect/slack/keep`, {
      method: 'POST',
      headers: { origin: here.origin, 'content-type': 'application/json', cookie: 'a=b' },
      body: '{"signing_secret":"x"}',
    })
    expect(press.status).toBe(200)
    // The owner's ask for a ticket aside (below), what the browser sent.
    const passed = reached.filter((one) => one.url !== '/api/connect')
    expect(passed.map((one) => [one.method, one.url, one.body])).toEqual([
      ['GET', '/connect', ''],
      ['POST', '/connect/slack/keep', '{"signing_secret":"x"}'],
    ])
    for (const one of passed) {
      expect(one.headers.host).toBe(here.host)
      expect(one.headers.cookie).toBeUndefined()
      expect(one.headers.authorization).toBeUndefined()
    }
    expect(passed[1]?.headers.origin).toBe(here.origin)
  })

  it('puts a ticket that machine handed its owner on every press, and none on a read', async () => {
    const TICKET = 'T'.repeat(27)
    const { reached, dial } = await farEnd((res, req) => {
      if (req.url === '/api/connect') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ticket: TICKET }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<h1>Connect</h1>')
    })
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url)
    await ask(pages.url)
    const press = await ask(`${here.origin}/connect/slack/keep`, {
      method: 'POST',
      // Whatever a browser here says the ticket is, it is not passed on.
      headers: { origin: here.origin, 'content-type': 'application/json', 'x-tade-csrf': 'mine' },
      body: '{}',
    })
    expect(press.status).toBe(200)
    expect(reached.map((one) => [one.method, one.url])).toEqual([
      ['GET', '/connect'],
      ['POST', '/api/connect'],
      ['POST', '/connect/slack/keep'],
    ])
    // Asked as this machine's owner session there, for a ticket and nothing else.
    expect(reached[1]?.headers.cookie).toContain('d.c')
    expect(reached[1]?.headers['x-tade-csrf']).toBe('x')
    expect(JSON.parse(reached[1]?.body ?? '{}')).toMatchObject({ ticket: true })
    expect(reached[0]?.headers['x-tade-csrf']).toBeUndefined()
    expect(reached[2]?.headers['x-tade-csrf']).toBe(TICKET)
  })

  it('says why where that machine would not hand over a ticket, and presses nothing', async () => {
    const { reached, dial } = await farEnd((res, req) => {
      res.writeHead(req.url === '/api/connect' ? 403 : 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'out_of_scope', said: 'this device was not granted that' }))
    })
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url).origin
    const press = await ask(`${here}/connect/slack/keep`, {
      method: 'POST',
      headers: { origin: here, 'content-type': 'application/json' },
      body: '{}',
    })
    expect(press.status).toBe(502)
    expect(press.body).toContain('vps would not hand this machine a ticket for its pages (403')
    expect(reached.map((one) => one.url)).toEqual(['/api/connect'])
  })

  it('presses with no ticket where that machine is a Tade from before them, which asks none', async () => {
    const { reached, dial } = await farEnd((res, req) => {
      res.writeHead(req.url === '/api/connect' ? 400 : 200, { 'content-type': 'application/json' })
      res.end('{}')
    })
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url).origin
    const press = await ask(`${here}/connect/slack/keep`, {
      method: 'POST',
      headers: { origin: here, 'content-type': 'application/json' },
      body: '{}',
    })
    expect(press.status).toBe(200)
    expect(reached.map((one) => one.url)).toEqual(['/api/connect', '/connect/slack/keep'])
    expect(reached[1]?.headers['x-tade-csrf']).toBeUndefined()
  })

  it('passes a callback with its query, as the source sent the browser back', async () => {
    const { reached, dial } = await farEnd()
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url).origin
    expect((await ask(`${here}/connect/github/made?code=c0de&state=w0rd`)).status).toBe(200)
    expect(reached.map((one) => one.url)).toEqual(['/connect/github/made?code=c0de&state=w0rd'])
  })

  it('serves nothing else of that machine, which is never asked', async () => {
    const { reached, dial } = await farEnd()
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url).origin
    for (const [method, path] of [
      ['GET', '/'],
      ['GET', '/api/snapshot'],
      ['POST', '/api/connect'],
      ['GET', '/connect/../api/snapshot'],
      ['GET', '/connect/%2e%2e/api'],
      ['GET', '/connectx'],
      ['GET', '/connect/slack/keep/more'],
      ['PUT', '/connect/slack/keep'],
      ['DELETE', '/connect'],
    ] as const) {
      const answer = await ask(`${here}${path}`, { method })
      expect(answer.status, `${method} ${path}`).toBe(404)
      expect(answer.body).toContain("only vps's /connect pages")
    }
    expect(reached).toEqual([])
  })

  it('says a far end that is not answering is not, in the link’s own words', async () => {
    pages = await pagesOver(async () => {
      throw new LinkError('failed', 'nothing answers on localhost:1 there: its Tade is not open')
    }, REMOTE)
    const answer = await ask(pages.url)
    expect(answer.status).toBe(502)
    expect(answer.body).toBe('nothing answers on localhost:1 there: its Tade is not open\n')
  })

  it('gives up on a far end that never answers, at its deadline', async () => {
    const { dial } = await farEnd(() => {
      // Heard, and never answered.
    })
    pages = await pagesOver(dial, REMOTE, 200)
    const answer = await ask(pages.url)
    expect(answer.status).toBe(504)
    expect(answer.body).toContain('vps did not answer within 0.2s')
  })

  it('hands back why a press was refused unread, every time, and a dropped one as dropped', async () => {
    // Answered before its body was read, as a door refusing one too big does:
    // no ticket to ask for (`400`), then the press refused as it arrives.
    let reached = 0
    far = createServer((req, res) => {
      reached += 1
      if (req.url === '/api/connect') {
        res.writeHead(400).end()
        req.resume()
      } else if (req.url === '/connect/slack/drop') req.destroy()
      else {
        res.writeHead(413, { 'content-type': 'application/json' })
        res.end('{"error":"too_big"}')
      }
    })
    await new Promise<void>((done) => far?.listen(0, '127.0.0.1', done))
    const port = (far.address() as AddressInfo).port
    const dial = () =>
      new Promise<Duplex>((done, failed) => {
        const socket = connect({ host: '127.0.0.1', port })
        socket.once('connect', () => done(socket))
        socket.once('error', failed)
      })
    pages = await pagesOver(dial, REMOTE)
    const here = new URL(pages.url).origin
    /** Far more than a socket holds, so most of it is unsent when it is refused. */
    const huge = JSON.stringify({ signing_secret: 'a'.repeat(5_000_000) })
    // One connection from the browser, as a page's presses share one: the next
    // press goes only once all of the last one's body has.
    const browser = new Agent({ keepAlive: true, maxSockets: 1 })
    const press = (path: string) =>
      ask(`${here}${path}`, {
        method: 'POST',
        headers: { origin: here, 'content-type': 'application/json' },
        body: huge,
        agent: browser,
      })
    const tries = 20
    for (let n = 0; n < tries; n++) {
      const answer = await press('/connect/slack/keep')
      expect(answer.status, `try ${n + 1}`).toBe(413)
      expect(answer.body).toBe('{"error":"too_big"}')
    }
    expect(reached).toBe(tries * 2)
    const dropped = await press('/connect/slack/drop')
    expect(dropped.status).toBe(502)
    expect(dropped.body).toContain('the connection to vps dropped before it answered')
    browser.destroy()
  })

  it('stops listening when closed, with a browser’s kept-alive connection open, and twice is fine', async () => {
    const { dial } = await farEnd()
    pages = await pagesOver(dial, REMOTE)
    const url = pages.url
    await ask(url, { headers: { connection: 'keep-alive' } })
    await pages.close()
    await expect(ask(url)).rejects.toThrow()
    await pages.close()
  })
})

describe('which requests are the pages', () => {
  it('is GET and POST on /connect and a source’s two segments under it, with a query', () => {
    expect(isPage('GET', '/connect')).toBe(true)
    expect(isPage('GET', '/connect?x=1')).toBe(true)
    expect(isPage('POST', '/connect/linear/install')).toBe(true)
    expect(isPage('HEAD', '/connect')).toBe(false)
    expect(isPage(undefined, '/connect')).toBe(false)
    expect(isPage('GET', '/connect/')).toBe(false)
    expect(isPage('GET', '/connect/Slack/keep')).toBe(false)
  })
})
