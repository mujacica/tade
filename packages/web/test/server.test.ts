import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { callKey } from '../src/answered.ts'
import type { WebEarlier } from '../src/earlier.ts'
import { FALLBACK_ROOTS } from '../src/fields.ts'
import {
  FIND_WORDS,
  type FindAsk,
  NO_PLACE,
  NOT_FOUND,
  type PlaceAsk,
  type WebFinding,
} from '../src/finding.ts'
import { COMPANIONS, CSP } from '../src/headers.ts'
import { AnsweredPageSchema } from '../src/inbox-out.ts'
import {
  ChatPageSchema,
  ChatPlaceSchema,
  FoundPageSchema,
  SaidPageSchema,
} from '../src/protocol.ts'
import { NO_THREAD_READS, type WebThreadReads } from '../src/reads.ts'
import { BODY_MAX, CSRF_HEADER, pathOf, queryOf } from '../src/request.ts'
import { NOTHING_SAID, SAID_WORDS, type WebSaid } from '../src/said-find.ts'
import type { Told } from '../src/server.ts'
import { webServer } from '../src/server.ts'
import { listenerAt, listenOn } from '../src/surface.ts'
import { Tickets } from '../src/tickets.ts'
import {
  actingStub,
  ask,
  BASE,
  closeAll,
  homeFor,
  pair,
  type Running,
  reading,
  said,
  start,
} from './harness.ts'

// **The door**: what a request gets, what it is refused, and what is written
// down about it. The credential itself — minting one, using it, losing it — is
// `pairing.test.ts`, over the same harness.
//
// The questions here are the ones only a real listener can answer: what bytes a
// browser is actually sent, which headers ride along, and whether the five
// layers at the door hold against a request that `fetch` cannot even make.

afterEach(closeAll)

describe('nothing listens unless it is turned on', () => {
  it('binds nothing at all when the surface is off', async () => {
    const home = await homeFor('off')
    const server = webServer({
      home,
      roots: FALLBACK_ROOTS,
      surface: {
        enabled: false,
        bind: 'loopback',
        port: 0,
        trustedHosts: [],
        publicName: null,
        passkeyMs: 0,
        acting: false,
        talking: false,
        installing: false,
        keepsView: false,
        pushing: false,
        pushDetails: false,
      },
      readingFor: reading,
      tickets: new Tickets(),
      confirm: async () => ({ let: false, why: 'refused' }),
    })
    expect(await server.listen()).toEqual([])
    expect(server.bound).toEqual([])
    await server.close()
  })

  it('binds loopback only by default, and both of its addresses', async () => {
    const one = await start()
    expect(one.server.bound.some((at) => at.startsWith('127.0.0.1'))).toBe(true)
    // Nothing on 0.0.0.0: `enabled` and `bind` are two decisions and the
    // second one defaults to this machine alone.
    expect(one.server.bound.some((at) => at.startsWith('0.0.0.0'))).toBe(false)
  })

  it('says so and listens nowhere when the port is already taken', async () => {
    const first = await start()
    const port = Number(first.host.split(':')[1])
    const home = await homeFor('busy')
    const told: Told[] = []
    const second = webServer({
      home,
      roots: FALLBACK_ROOTS,
      surface: { ...BASE, port },
      readingFor: reading,
      tickets: new Tickets(),
      tell: (line) => told.push(line),
      confirm: async () => ({ let: false, why: 'refused' }),
    })
    const bound = await second.listen()
    // A **named** warning and nothing bound on that address, never a quiet
    // bind somewhere else — a URL in somebody's hand that goes nowhere is
    // worse than a surface that said it could not come up.
    expect(bound.some((at) => at.startsWith(`127.0.0.1:${port}`))).toBe(false)
    const warning = told.find((line) => line.type === 'warning')
    expect(String(warning?.detail.message)).toContain('could not listen')
    expect(String(warning?.detail.message)).toContain('EADDRINUSE')
    await second.close()
  })
})
describe('what an unauthenticated request can get', () => {
  it('is the shell, and it carries no data', async () => {
    const one = await start()
    const answer = await ask(one, '/', { headers: { 'sec-fetch-site': 'none' } })
    expect(answer.status).toBe(200)
    const html = answer.text
    // Everything that is on the page arrives from a route that needs a
    // session. The shell is a script tag and some labels.
    for (const leak of ['tade/', 'checkout', 'working', 'blocked', '$', 'usd'])
      expect(html.toLowerCase(), leak).not.toContain(leak.toLowerCase())
    expect(html).toContain('boot.js')
  })

  it('is the pairing page, a document of its own', async () => {
    const one = await start()
    const answer = await ask(one, '/pair', { headers: { 'sec-fetch-site': 'none' } })
    expect(answer.status).toBe(200)
    expect(answer.text).toContain('/assets/next/pair.js')
    expect(answer.text).not.toContain('boot.js')
  })

  it('is the Desk’s document, which is public and has nothing of the work in it', async () => {
    const one = await start()
    const answer = await ask(one, '/?p=tade', { headers: { 'sec-fetch-site': 'none' } })
    expect(answer.status).toBe(200)
    // And at the address it had before, the same bytes.
    expect((await ask(one, '/next?p=tade')).text).toBe(answer.text)
    expect(answer.text).toContain('/assets/next/boot.js')
    // The same headers as the shell: nothing from outside, and no inline script.
    expect(answer.headers['content-security-policy']).toBe(
      (await ask(one, '/pair')).headers['content-security-policy'],
    )
    for (const leak of ['tade/', 'checkout', 'blocked', '$', 'usd'])
      expect(answer.text.toLowerCase(), leak).not.toContain(leak)
  })

  it('is an address led to the Desk’s own place for it, out of its path alone', async () => {
    const one = await start()
    for (const [path, to] of [
      ['/t/tade/fix', '/?t=tade/fix'],
      ['/i/held%3Atade%2Ffix', '/?i=tade/fix'],
      ['/d/tade/plan/notes%2Fone.md', '/?t=doc:tade/plan:notes/one.md'],
      ['/t/nothing', '/'],
    ]) {
      const answer = await ask(one, path ?? '', { headers: { 'sec-fetch-site': 'none' } })
      expect(answer.status, path).toBe(302)
      expect(answer.headers.location, path).toBe(to)
      expect(answer.text, path).toBe('')
    }
  })

  it('is the assets, and no data is in them either', async () => {
    const one = await start()
    for (const path of ['/assets/next/boot.js', '/assets/next/desk.css', '/assets/store.js']) {
      const answer = await ask(one, path)
      expect(answer.status, path).toBe(200)
      const text = answer.text
      expect(text.toLowerCase(), path).not.toContain('tade_away=')
    }
  })

  it('is nothing else at all: every data route is a 401', async () => {
    const one = await start()
    for (const path of ['/api/snapshot', '/api/chat', '/api/inbox/answered', '/api/devices']) {
      const answer = await ask(one, path)
      expect(answer.status, path).toBe(401)
      expect(said(answer).error, path).toBe('no_session')
    }
  })

  it('is a 404 for anything that was never built, and for a wrong method', async () => {
    const one = await start()
    // One answer for four different things on purpose: a path nothing was
    // built at, a path under another method, an off capability, a missing
    // file. A `405` would say "that path exists".
    for (const [path, method] of [
      ['/api/task/tade-web/diff', 'GET'],
      ['/api/act/approve', 'POST'],
      ['/api/settings', 'POST'],
      ['/api/settings/change', 'POST'],
      ['/api/config', 'GET'],
      ['/api/intake', 'POST'],
      ['/api/snapshot', 'POST'],
      ['/api/snapshot', 'DELETE'],
      ['/assets/nothing.js', 'GET'],
      ['/../../etc/passwd', 'GET'],
      ['/assets/../../../etc/passwd', 'GET'],
    ] as const) {
      const answer = await ask(one, path, { method })
      expect(answer.status, `${method} ${path}`).toBe(404)
    }
  })
})
describe('the headers on every answer', () => {
  it('carry the content policy, with nothing inline anywhere', async () => {
    const one = await start()
    for (const path of ['/pair', '/assets/next/boot.js', '/api/snapshot']) {
      const answer = await ask(one, path)
      expect(answer.headers['content-security-policy'], path).toBe(CSP)
      expect(CSP).not.toContain('unsafe-inline')
      expect(CSP).not.toContain('unsafe-eval')
      expect(CSP).toContain("default-src 'none'")
      for (const [name, value] of Object.entries(COMPANIONS)) {
        if (name === 'content-security-policy') continue
        expect(answer.headers[name], `${path} ${name}`).toBe(value)
      }
    }
  })

  it('carry them on a refusal too, because a refusal is a page as well', async () => {
    const one = await start()
    const answer = await ask(one, '/api/snapshot')
    expect(answer.status).toBe(401)
    expect(answer.headers['content-security-policy']).toBe(CSP)
    expect(answer.headers['x-content-type-options']).toBe('nosniff')
  })

  it('allow the microphone on the Desk’s own document alone, for dictation', async () => {
    const one = await start()
    const policy = async (path: string) => (await ask(one, path)).headers['permissions-policy']
    for (const path of ['/', '/next', '/draw', '/draw/'])
      expect(await policy(path), path).toBe('camera=(), microphone=(self), geolocation=()')
    for (const path of ['/pair', '/assets/next/boot.js', '/api/snapshot', '/sw.js', '/x'])
      expect(await policy(path), path).toBe('camera=(), microphone=(), geolocation=()')
  })

  it('never store an API answer, and always revalidate an asset', async () => {
    const one = await start()
    expect((await ask(one, '/api/snapshot')).headers['cache-control']).toBe('no-store')
    expect((await ask(one, '/assets/next/desk.css')).headers['cache-control']).toBe('no-cache')
  })

  it('answer 304 to a browser that already has the asset', async () => {
    const one = await start()
    const first = await ask(one, '/assets/next/desk.css')
    const etag = first.headers.etag
    expect(etag).toMatch(/^"[\w-]+"$/)
    const again = await ask(one, '/assets/next/desk.css', {
      headers: { 'if-none-match': etag ?? '' },
    })
    expect(again.status).toBe(304)
    expect(again.headers['content-security-policy']).toBe(CSP)
  })
})
describe('the worker, as a browser is served it', () => {
  it('is the file with its version in front of it, where installing is on', async () => {
    const one = await start({ installing: true })
    const answer = await ask(one, '/sw.js')
    expect(answer.status).toBe(200)
    expect(answer.headers['content-type']).toContain('javascript')
    const line = answer.text.split('\n')[0] ?? ''
    const shell = JSON.parse(line.slice('self.SHELL = '.length))
    expect(shell.serving).toBe(true)
    expect(shell.files).toContain('/')
    expect(shell.files).toContain('/assets/next/boot.js')
    expect(shell.version).toMatch(/^[\w-]{16}$/)
    expect(shell.cache).toContain(shell.version)
    // And the source itself, unchanged, under it.
    expect(answer.text).toContain("addEventListener('fetch'")
  })

  it('is an uninstalling worker where it is off, and never a 404', async () => {
    // The whole reason this route exists in both states. A `404` on a
    // worker's script leaves the installed worker exactly where it was — the
    // service worker specification was asked to unregister on 404 and 410 and
    // decided against it in 2017 — so *off* has to be something the device is
    // told, in bytes it will fetch anyway.
    const one = await start()
    const answer = await ask(one, '/sw.js')
    expect(answer.status).toBe(200)
    const shell = JSON.parse((answer.text.split('\n')[0] ?? '').slice('self.SHELL = '.length))
    expect(shell.serving).toBe(false)
    expect(shell.files).toEqual([])
  })

  it('is not served as a file as well, because a worker’s URL is its scope', async () => {
    // One registered out of `/assets/` could only ever control `/assets/`, and
    // the source without its prelude caches nothing while looking exactly like
    // the real thing. Two ways to register one script, one of them silently
    // useless, is not a thing to leave in the folder.
    const one = await start({ installing: true })
    expect((await ask(one, '/assets/sw.js')).status).toBe(404)
  })

  it('revalidates like an asset, and answers 304 to a browser that has it', async () => {
    // Which is exactly what a worker's script wants: a browser refetches it on
    // navigations and decides there is an update by comparing the bytes.
    const one = await start({ installing: true })
    const first = await ask(one, '/sw.js')
    expect(first.headers['cache-control']).toBe('no-cache')
    const etag = first.headers.etag ?? ''
    expect(etag).toMatch(/^"[\w-]+"$/)
    const again = await ask(one, '/sw.js', { headers: { 'if-none-match': etag } })
    expect(again.status).toBe(304)
  })

  it('is different bytes on and off, which is what a browser calls an update', async () => {
    const on = await start({ installing: true })
    const off = await start()
    expect((await ask(on, '/sw.js')).headers.etag).not.toBe((await ask(off, '/sw.js')).headers.etag)
  })

  it('carries no data and no route of the machine’s', async () => {
    // Public, like the shell, and safe for the same reason: it is a file list
    // and a hash. It cannot name a task, a project or a session, and it does
    // not so much as mention the routes that could.
    const one = await start({ installing: true })
    const answer = await ask(one, '/sw.js')
    expect(answer.text.toLowerCase()).not.toContain('tade_away=')
    for (const path of ['/api/snapshot', '/api/stream', '/api/devices']) {
      expect(answer.text, path).not.toContain(path)
    }
  })
})

describe('one agent, asked for again', () => {
  it('routes an ask that says which conversation it holds, and reads `seen` as a word to compare', async () => {
    const one = await start()
    const paired = await pair(one)
    for (const path of [
      '/api/agent/sentry/away-projection?seen=7',
      '/api/agent/sentry/away-projection?seen=../../etc/passwd',
    ]) {
      const answer = await ask(one, path, { headers: { cookie: paired.cookie } })
      expect(answer.status, path).toBe(200)
      expect(said(answer), path).toMatchObject({ here: true })
    }
  })
})

describe("one of the orchestrator's calls' whole answer, read when it is opened", () => {
  const SPELT_ID = 'call_0Kx|fc_68f0a1b2c3d4e5f6'
  const long = Array.from({ length: 5_000 }, (_, n) => `line ${n + 1} at /Users/someone/x`).join(
    '\n',
  )
  const answers = {
    talk: async (call: string) =>
      call === 'toolu_long' || call === SPELT_ID
        ? { result: long }
        : call === 'toolu_empty'
          ? { result: '' }
          : call === 'call_sick'
            ? ('unread' as const)
            : null,
    known: () => [],
  }
  const opened = async (path: string) => {
    const one = await start({}, { owned: { answers } })
    const paired = await pair(one)
    return said(await ask(one, path, { headers: { cookie: paired.cookie } }))
  }

  it('is the whole of a five-thousand-line answer, cleaned, with no line saying there was more', async () => {
    const got = await opened('/api/talk/answer/toolu_long')
    expect(got).toMatchObject({ v: 1, call: 'toolu_long', says: 'words' })
    const lines = String(got.text).split('\n')
    expect(lines).toHaveLength(5_000)
    expect(lines.at(-1)).toMatch(/^line 5000 at /)
    // Cleaned at the boundary like everything a harness wrote, and cut nowhere.
    expect(String(got.text)).not.toContain('/Users/someone')
    expect(String(got.text)).not.toMatch(/more than|not kept|more lines|more characters/)
  })

  it("is read by the id it was recorded under where that id is not spelt like one, as pi's on OpenAI is", async () => {
    const key = callKey(SPELT_ID) ?? ''
    expect(key.startsWith('~')).toBe(true)
    const got = await opened(`/api/talk/answer/${key}`)
    expect(got).toMatchObject({ call: key, says: 'words' })
    expect(String(got.text).split('\n')).toHaveLength(5_000)
  })

  it('tells an answer of nothing, one nobody kept and one that could not be read apart', async () => {
    expect(await opened('/api/talk/answer/toolu_empty')).toMatchObject({
      says: 'nothing',
      text: null,
    })
    expect(await opened('/api/talk/answer/toolu_cut')).toMatchObject({ says: 'unrecorded' })
    expect(await opened('/api/talk/answer/call_sick')).toMatchObject({ says: 'unread' })
  })

  it('never echoes back a name that is not a call’s', async () => {
    expect(await opened('/api/talk/answer/%3Cscript%3E')).toMatchObject({
      says: 'not here',
      call: '',
    })
  })
})

describe('one background job, read when it is opened', () => {
  const JOB = {
    id: 'j-aaaaaa',
    kind: 'command' as const,
    what: 'pnpm test',
    command: 'pnpm test',
    asked: null,
    cwd: '~/shop',
    thread: null,
    at: new Date(0).toISOString(),
    limit: 60,
    ended: null,
    out: { says: 'words' as const, text: 'ok\n', open: '', from: 0, next: 3, more: false },
  }

  it('hands over the one asked for from where it was asked, and nothing it has not', async () => {
    const asks: object[] = []
    const job = async (ask: { id: string }) => {
      asks.push(ask)
      return ask.id === JOB.id ? JOB : null
    }
    const one = await start({}, { owned: { job } })
    const paired = await pair(one)
    const read = (query: string) =>
      ask(one, `/api/job${query}`, { headers: { cookie: paired.cookie } })
    expect(said(await read('?id=j-aaaaaa&from=3'))).toMatchObject(JOB)
    expect(asks).toEqual([{ id: 'j-aaaaaa', from: 3 }])
    expect(said(await read('?id=j-bbbbbb'))).toMatchObject({ error: 'no_such' })
    expect(said(await read('?id=../../etc'))).toMatchObject({ error: 'malformed' })
    expect(asks).toHaveLength(2)
    // No session is no job.
    expect((await ask(one, '/api/job?id=j-aaaaaa')).status).toBe(401)
  })

  it('is no job where this Tade holds none of them', async () => {
    const one = await start()
    const paired = await pair(one)
    const got = await ask(one, '/api/job?id=j-aaaaaa', { headers: { cookie: paired.cookie } })
    expect(said(got)).toMatchObject({ error: 'no_such' })
  })
})

describe('what was answered past what a snapshot carries', () => {
  it('is read a page at a time by a paired device, and answers a reading with no Inbox as nothing more', async () => {
    const one = await start()
    const paired = await pair(one)
    for (const path of [
      '/api/inbox/answered?kind=tade&after=',
      '/api/inbox/answered?kind=mine',
      `/api/inbox/answered?kind=tade&after=${'x'.repeat(500)}`,
    ]) {
      const got = await ask(one, path, { headers: { cookie: paired.cookie } })
      expect(got.status, path).toBe(200)
      expect(AnsweredPageSchema.parse(said(got)), path).toEqual({ rows: [], more: false })
    }
  })
})

describe('a conversation read further back than a page holds', () => {
  const FOURTH = '2026-10-08T14:00:03.000Z#0'
  const made = () => {
    const asked = { talk: [] as string[] }
    const earlier: WebEarlier = {
      talk: async (before) => {
        asked.talk.push(before)
        return before !== '2026-10-08T14:00:01.000Z#0'
      },
    }
    return { asked, earlier }
  }
  const opened = async (path: string, earlier: WebEarlier) => {
    const one = await start({}, { owned: { earlier } })
    const paired = await pair(one)
    return said(await ask(one, path, { headers: { cookie: paired.cookie } }))
  }

  it('answers Tade’s lines before one the page holds, after the window was asked to hold them', async () => {
    const { asked, earlier } = made()
    const got = await opened(`/api/chat?before=${encodeURIComponent(FOURTH)}`, earlier)
    expect(ChatPageSchema.parse(got).rows.map((row) => row.id)).toEqual([
      '2026-10-08T14:00:00.000Z#0',
      '2026-10-08T14:00:01.000Z#0',
      '2026-10-08T14:00:02.000Z#0',
    ])
    expect(got).toMatchObject({ earlier: false, why: null })
    expect(asked.talk).toEqual([FOURTH])
  })

  it('says the record could not be read now, and answers what is held', async () => {
    const { earlier } = made()
    const got = await opened('/api/chat?before=2026-10-08T14:00:01.000Z%230', earlier)
    expect(got).toMatchObject({ why: 'unread', earlier: true })
    expect(got.rows).toHaveLength(1)
  })

  it('asks the record for a page only where nothing held is before the line and there is more', async () => {
    const pages: string[] = []
    const earlier: WebEarlier = {
      talk: async () => true,
      page: async (before) => {
        pages.push(before)
        return null
      },
    }
    const held = await opened(`/api/chat?before=${encodeURIComponent(FOURTH)}`, earlier)
    expect(held.rows).toHaveLength(3)
    // The first line of all, with nothing before it in the record either.
    const none = await opened('/api/chat?before=2026-10-08T14:00:00.000Z%230', earlier)
    expect(none).toMatchObject({ rows: [], earlier: false, why: null })
    expect(pages).toEqual([])
  })

  it('reads nothing for a cursor that is not a line’s', async () => {
    const { asked, earlier } = made()
    expect(await opened('/api/chat?before=../../etc/passwd', earlier)).toMatchObject({
      rows: [],
      earlier: false,
    })
    expect(asked.talk).toEqual([])
  })
})

describe('finding something in the conversation', () => {
  const BEFORE = encodeURIComponent('2026-10-08T14:00:03.000Z#0')
  const made = () => {
    const finds: FindAsk[] = []
    const places: PlaceAsk[] = []
    const finding: WebFinding = {
      find: async (ask) => {
        finds.push(ask)
        return { ...NOT_FOUND(null), next: '4096~2026-10-08T14:00:01.000Z#0' }
      },
      place: async (ask) => {
        places.push(ask)
        return NO_PLACE(null)
      },
    }
    return { finds, places, finding }
  }
  const opened = async (path: string, finding?: WebFinding) => {
    const one = await start({}, finding === undefined ? {} : { owned: { finding } })
    const paired = await pair(one)
    return said(await ask(one, path, { headers: { cookie: paired.cookie } }))
  }

  it('hands the window the words, each once, and where to carry on from', async () => {
    const { finds, finding } = made()
    const got = await opened(
      `/api/chat/find?q=${encodeURIComponent(' Disk  SPACE disk ')}&before=${BEFORE}`,
      finding,
    )
    expect(FoundPageSchema.parse(got).next).toBe('4096~2026-10-08T14:00:01.000Z#0')
    expect(finds).toEqual([
      { words: ['disk', 'space'], before: '2026-10-08T14:00:03.000Z#0', from: null },
    ])
  })

  it('asks the window nothing for no words, too many, or a place that is not one', async () => {
    const { finds, places, finding } = made()
    for (const query of [
      `q=&before=${BEFORE}`,
      `q=${'x'.repeat(FIND_WORDS + 1)}&before=${BEFORE}`,
      'q=disk',
      'q=disk&before=../../etc/passwd',
      `q=disk&before=${BEFORE}&from=../../etc/passwd`,
    ]) {
      const got = await opened(`/api/chat/find?${query}`, finding)
      expect(got, query).toMatchObject({ found: [], next: null, why: null })
    }
    expect(finds).toEqual([])
    for (const query of ['', 'page=../../x%20y', `page=4096&around=${'a'.repeat(65)}`]) {
      expect(await opened(`/api/chat/page?${query}`, finding)).toMatchObject({ rows: [] })
    }
    expect(places).toEqual([])
  })

  it('reads a place in the record, and the lines around one found there', async () => {
    const { places, finding } = made()
    ChatPlaceSchema.parse(await opened(`/api/chat/page?page=4096&around=${BEFORE}`, finding))
    await opened('/api/chat/page?page=4096%5E', finding)
    expect(places).toEqual([
      { page: '4096', around: '2026-10-08T14:00:03.000Z#0' },
      { page: '4096^', around: null },
    ])
  })

  it('answers that it is off where the window has no record to search', async () => {
    expect(await opened(`/api/chat/find?q=disk&before=${BEFORE}`)).toMatchObject({ why: 'off' })
    expect(await opened('/api/chat/page?page=4096')).toMatchObject({ why: 'off' })
  })

  it('tells the window when the page has stopped asking', async () => {
    const seen = { here: () => {}, gone: () => {} }
    const here = new Promise<void>((done) => {
      seen.here = done
    })
    const gone = new Promise<void>((done) => {
      seen.gone = done
    })
    const one = await start(
      {},
      {
        owned: {
          finding: {
            find: (_ask, signal) => {
              signal.addEventListener('abort', () => seen.gone())
              seen.here()
              return new Promise(() => {})
            },
            place: async () => NO_PLACE(null),
          },
        },
      },
    )
    const paired = await pair(one)
    const req = request({
      host: '127.0.0.1',
      port: Number(one.host.split(':')[1]),
      path: `/api/chat/find?q=disk&before=${BEFORE}`,
      headers: { host: one.host, cookie: paired.cookie, 'sec-fetch-site': 'same-origin' },
    })
    req.on('error', () => {})
    req.end()
    await here
    req.destroy()
    await gone
  })
})

describe('finding what agents said, across their conversations', () => {
  const made = () => {
    const asked: (readonly string[])[] = []
    const agents: WebSaid = {
      find: async (words) => {
        asked.push(words)
        return {
          ...NOTHING_SAID(null),
          found: [
            {
              task: 'shop/refunds',
              n: 41,
              at: '2026-10-08T14:00:01.000Z',
              kind: 'reply',
              said: 'the refresh token expires hourly',
            },
          ],
          behind: 1,
        }
      },
    }
    return { asked, agents }
  }
  const opened = async (path: string, agents?: WebSaid) => {
    const one = await start({}, agents === undefined ? {} : { owned: { said: agents } })
    const paired = await pair(one)
    return said(await ask(one, path, { headers: { cookie: paired.cookie } }))
  }

  it('hands the window the words, each once, and answers what it found', async () => {
    const { asked, agents } = made()
    const got = SaidPageSchema.parse(
      await opened('/api/said?q=Refresh%20%20TOKEN%20refresh', agents),
    )
    expect(got).toMatchObject({ behind: 1, why: null })
    expect(got.found[0]).toMatchObject({ task: 'shop/refunds', n: 41, kind: 'reply' })
    expect(asked).toEqual([['refresh', 'token']])
  })

  it('asks the window nothing for no words or too many, and is off where it cannot search', async () => {
    const { asked, agents } = made()
    for (const query of ['', 'q=', 'q=%20%20', `q=${'x'.repeat(SAID_WORDS + 1)}`]) {
      expect(await opened(`/api/said?${query}`, agents), query).toMatchObject({
        found: [],
        why: null,
      })
    }
    expect(asked).toEqual([])
    expect(await opened('/api/said?q=token')).toMatchObject({ found: [], why: 'off' })
  })
})

describe('reading the Threads place', () => {
  const opened = async (path: string, threads?: WebThreadReads) => {
    const one = await start({}, threads === undefined ? {} : { owned: { threads } })
    const paired = await pair(one)
    return ask(one, path, { headers: { cookie: paired.cookie } })
  }

  it('hands the window the read `of` names and its own query, and answers its JSON as it is', async () => {
    const asked: string[][] = []
    const threads: WebThreadReads = {
      read: async (name, query) => {
        asked.push([name, query])
        return query === 'bad=1' ? null : JSON.stringify({ name, why: null })
      },
    }
    const got = await opened('/api/threads?of=thread&thread=topic%3Ak7f2', threads)
    expect(got.status).toBe(200)
    expect(JSON.parse(got.text)).toEqual({ name: 'thread', why: null })
    expect(asked).toEqual([['thread', 'thread=topic%3Ak7f2']])
    // A read the window would not answer, and one that is no read: malformed, never a guess.
    expect((await opened('/api/threads?of=threads&bad=1', threads)).status).toBe(400)
    expect((await opened('/api/threads?of=work', threads)).status).toBe(400)
  })

  it('says why where this Tade shows no threads', async () => {
    const got = await opened('/api/threads?of=places')
    expect(JSON.parse(got.text)).toEqual({ why: NO_THREAD_READS })
  })
})

describe('what a device is told about keeping anything', () => {
  it('is booleans beside the device list, and no names', async () => {
    const one = await start({ installing: true, keepsView: true })
    const paired = await pair(one)
    const answer = await ask(one, '/api/devices', { headers: { cookie: paired.cookie } })
    expect(answer.status).toBe(200)
    expect(JSON.parse(answer.text).shell).toEqual({
      install: true,
      keepsView: true,
      notifying: { offered: false, key: '' },
      // The shell it serves, so a page loaded from an older one knows it is behind.
      version: expect.stringMatching(/^[\w-]{16}$/),
    })
  })

  it('says no where the machine does not offer it', async () => {
    const one = await start()
    const paired = await pair(one)
    const answer = await ask(one, '/api/devices', { headers: { cookie: paired.cookie } })
    expect(JSON.parse(answer.text).shell).toEqual({
      install: false,
      keepsView: false,
      notifying: { offered: false, key: '' },
      // The shell it serves, so a page loaded from an older one knows it is behind.
      version: expect.stringMatching(/^[\w-]{16}$/),
    })
  })
})

describe('cross-site, against a real listener', () => {
  it('refuses a cross-site form post with a good cookie', async () => {
    // The shape that tries: a simple-request `POST` from a page the owner
    // visited, carrying the cookie because the browser attached it. Refused by
    // the content type alone, before `Origin` or the token are even reached.
    const one = await start()
    const paired = await pair(one)
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data'])
      expect(
        (
          await ask(one, `/api/devices/${paired.device}`, {
            method: 'DELETE',
            headers: {
              cookie: paired.cookie,
              origin: 'https://evil.example',
              'content-type': type,
              [CSRF_HEADER]: paired.csrf,
            },
          })
        ).status,
        type,
      ).toBe(403)
  })

  it('refuses a rebinding read: the right address, the wrong name', async () => {
    const one = await start()
    const paired = await pair(one)
    const answer = await ask(one, '/api/snapshot', {
      headers: { host: 'evil.example', cookie: paired.cookie },
    })
    expect(answer.status).toBe(403)
    expect(said(answer).error).toBe('bad_origin')
  })

  it('refuses a mutation with the session but no token', async () => {
    const one = await start()
    const paired = await pair(one)
    const answer = await ask(one, `/api/devices/${paired.device}`, {
      method: 'DELETE',
      headers: {
        cookie: paired.cookie,
        origin: one.origin,
        'content-type': 'application/json',
      },
    })
    expect(answer.status).toBe(403)
  })

  it('ignores a forwarded header that claims another address', async () => {
    const one = await start()
    const paired = await pair(one)
    // If any of these were read, the Host allow-list and the trusted-origin
    // rule would both be whatever the attacker typed.
    const answer = await ask(one, '/api/snapshot', {
      headers: {
        cookie: paired.cookie,
        'x-forwarded-host': 'evil.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '10.0.0.1',
      },
    })
    expect(answer.status).toBe(200)
  })

  it('says something once a peer keeps being refused, and not before', async () => {
    const one = await start()
    for (let at = 0; at < 2; at++) await ask(one, '/api/snapshot')
    expect(one.told.filter((told) => told.type === 'web_refused')).toHaveLength(0)
    await ask(one, '/api/snapshot')
    const said = one.told.filter((told) => told.type === 'web_refused')
    expect(said).toHaveLength(1)
    expect(said[0]?.detail.found).toBe(3)
    // And not again per request after that: a line per refusal is how a
    // journal becomes a request log nobody reads.
    for (let at = 0; at < 10; at++) await ask(one, '/api/snapshot')
    expect(one.told.filter((told) => told.type === 'web_refused')).toHaveLength(1)
  })

  it('never puts the host that was offered on the wire', async () => {
    const one = await start()
    const answer = await ask(one, '/api/snapshot', { headers: { host: 'evil.example' } })
    expect(JSON.stringify(said(answer))).not.toContain('evil.example')
    expect(String(one.told.find((told) => told.type === 'web_refused')?.detail.why ?? '')).toBe('')
  })
})
describe('resource exhaustion', () => {
  it('refuses a body over the cap, by what arrived and not by what was declared', async () => {
    const one = await start()
    const ticket = one.tickets.mint(`${one.origin}/pair`, Date.now())
    const answer = await ask(one, '/api/pair', {
      method: 'POST',
      headers: { origin: one.origin, 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: ticket.value, label: 'x'.repeat(BODY_MAX * 2) }),
    })
    expect(answer.status).toBe(413)
    expect(said(answer).error).toBe('too_big')
    expect(one.asked).toHaveLength(0)
  })

  it('rate-limits pairing per address, and says how long to wait', async () => {
    const one = await start()
    one.answer = async () => ({ let: false, why: 'refused' })
    const headers = { origin: one.origin, 'content-type': 'application/json' }
    const statuses: number[] = []
    for (let at = 0; at < 7; at++) {
      const ticket = one.tickets.mint(`${one.origin}/pair`, Date.now())
      const answer = await ask(one, '/api/pair', {
        method: 'POST',
        headers,
        body: JSON.stringify({ ticket: ticket.value, label: 'x' }),
      })
      statuses.push(answer.status)
      if (answer.status === 429) {
        expect(Number(answer.headers['retry-after'])).toBeGreaterThan(0)
        expect(said(answer).after).toBeGreaterThan(0)
      }
    }
    expect(statuses.filter((status) => status === 429).length).toBeGreaterThan(0)
    // Five tries, then a countdown: the limit is counted before the ticket is
    // looked at, so a stream of guesses costs a map entry and not a scan.
    expect(statuses.slice(0, 5).every((status) => status === 401)).toBe(true)
  })

  it('answers a closing window rather than hanging, and then nothing at all', async () => {
    const one = await start()
    const paired = await pair(one)
    await one.server.close()
    await expect(
      ask(one, '/api/snapshot', { headers: { cookie: paired.cookie } }),
    ).rejects.toThrow()
  })
})
describe('the query, read by exactly one route', () => {
  it('reads a cursor out of it, which is not a credential', () => {
    // A *ticket* is never a query parameter — it is in the fragment, which a
    // browser does not send — and `pairing.test.ts` asserts a ticket offered
    // as one is refused.
    expect(queryOf('/api/chat?before=c41').get('before')).toBe('c41')
    expect(queryOf('/api/chat').get('before')).toBeNull()
    expect(queryOf('/api/chat?before=a#b').get('before')).toBe('a')
  })
})

describe('the path a request is for', () => {
  it('is null for anything that is not one', () => {
    for (const url of ['http://evil.example/', 'nope', '/a%2', '/a\\b', '/a\0b'])
      expect(pathOf(url), url).toBeNull()
  })

  it('is the path without its query or fragment', () => {
    expect(pathOf('/api/chat?before=a')).toBe('/api/chat')
    expect(pathOf('/pair#t=abc')).toBe('/pair')
    expect(pathOf('/')).toBe('/')
  })

  it('decodes a segment, so an encoded traversal is seen for what it is', () => {
    // And then finds no route for it: `routes.ts` matches segment by segment
    // and nothing joins a parameter onto a path, so there is nothing here that
    // has to refuse `..` — only something that cannot represent it.
    expect(pathOf('/assets/%2e%2e%2f%2e%2e%2fconfig.yaml')).toBe('/assets/../../config.yaml')
  })
})

describe('nothing a crafted request can do moves a task', () => {
  /**
   * Every file under the home, by path and by its bytes.
   *
   * The whole of Tade's state about this machine lives under one folder, so
   * "nothing was mutated" is answerable as a fact rather than as a list of
   * routes somebody remembered to check. `web-devices.jsonl` is the one file
   * a request is allowed to append to, and it is named rather than excluded
   * by a pattern, so a *second* file appearing is a failure.
   */
  async function filesUnder(home: string): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const entry of await readdir(home, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue
      const at = join(entry.parentPath, entry.name)
      out[relative(home, at)] = await readFile(at, 'utf8')
    }
    return out
  }

  it('leaves every file Tade owns exactly as it was, session and all', async () => {
    const one = await start()
    const { cookie, csrf, device } = await pair(one)
    // A real task, written the way Tade writes one, so this is a test about a
    // file that exists rather than about an absence.
    const tasks = join(one.home, 'projects', 'shop', 'tasks', 'refunds')
    await mkdir(tasks, { recursive: true })
    await writeFile(join(tasks, 'task.yaml'), 'id: shop/refunds\nparked: false\ndone: said\n')
    const before = await filesUnder(one.home)

    // Everything somebody who holds a good session would try. Each is a shape
    // that has been a mutation route in some other control room: a verb on a
    // task path, a verb tunnelled through a header or a query, a form post, a
    // traversal out of the one route that owns a prefix, and the two routes
    // that really do write — aimed at somebody else's device.
    const crafted: {
      path: string
      method?: string
      headers?: Record<string, string>
      /** What it should answer, where that is not "there is nothing here". */
      answers?: number
    }[] = [
      { path: '/api/tasks/shop%2Frefunds', method: 'POST' },
      { path: '/api/tasks/shop%2Frefunds', method: 'PUT' },
      { path: '/api/tasks/shop%2Frefunds', method: 'PATCH' },
      { path: '/api/tasks/shop%2Frefunds', method: 'DELETE' },
      { path: '/api/task/shop/refunds/park', method: 'POST' },
      { path: '/api/queue/shop%2Frefunds/start', method: 'POST' },
      { path: '/api/approvals/a1/approve', method: 'POST' },
      { path: '/api/settings/surfaces.web.bind', method: 'POST' },
      { path: '/api/notes', method: 'POST' },
      // A verb smuggled past a router that reads one of these. Nothing here
      // reads either, so both are answered as the `GET` they are — which is a
      // `200`, and the file comparison at the end is what says the smuggled
      // verb did not also happen.
      {
        path: '/api/snapshot',
        method: 'GET',
        headers: { 'x-http-method-override': 'DELETE' },
        answers: 200,
      },
      { path: '/api/snapshot?_method=DELETE', method: 'GET', answers: 200 },
      // Out of the one route that owns everything under its prefix.
      { path: '/assets/../../projects/shop/tasks/refunds/task.yaml', method: 'GET' },
      { path: '/assets/%2e%2e%2f%2e%2e%2fweb-devices.jsonl', method: 'GET' },
      // Another device's credential, through the one route that destroys one.
      { path: '/api/devices/0011223344556677', method: 'DELETE' },
      { path: `/api/devices/${device}/../0011223344556677`, method: 'DELETE' },
    ]
    for (const one_ of crafted) {
      const answer = await ask(one, one_.path, {
        method: one_.method ?? 'GET',
        headers: {
          cookie,
          origin: one.origin,
          'content-type': 'application/json',
          [CSRF_HEADER]: csrf,
          ...one_.headers,
        },
        ...(one_.method === 'GET' || one_.method === undefined ? {} : { body: '{}' }),
      })
      // Not a `405` and not a `403` with a hint anywhere: an off capability is
      // not a thing to probe, so a path nothing was built at and a path that
      // exists under another method answer the same way.
      expect(
        one_.answers === undefined ? [403, 404] : [one_.answers],
        `${one_.method ?? 'GET'} ${one_.path} → ${answer.status}`,
      ).toContain(answer.status)
    }

    expect(await filesUnder(one.home)).toEqual(before)
  })

  it('writes nothing at all for a barrage with no session', async () => {
    const one = await start()
    const before = await filesUnder(one.home)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      for (const path of ['/', '/api/snapshot', '/api/devices/0011223344556677', '/api/pair'])
        await ask(one, path, {
          method,
          headers: { origin: one.origin, 'content-type': 'application/json' },
          body: '{}',
        })
    expect(await filesUnder(one.home)).toEqual(before)
  })
})

describe('which listener a request came in on', () => {
  it('is the address its server is bound to, and never anything a request says', () => {
    for (const bind of ['loopback', 'lan'] as const) {
      const want = bind === 'loopback' ? 'loopback' : 'public'
      for (const at of listenOn({ ...BASE, bind })) expect(listenerAt(at), at).toBe(want)
    }
  })

  it('refuses this machine’s own name on a public listener, a session minted for it above all', async () => {
    // Over real sockets. The public listener is stood in
    // for by a second `node:http` server on loopback handing every request to
    // the same handler as `public`, which is what a socket for a proxy in
    // front will be: binding a wildcard here would put a port on this
    // machine's network for the length of a test.
    const one = await start()
    const paired = await pair(one)
    expect(paired.answer.status).toBe(201)
    const outside = createServer((req, res) => {
      void one.server.handle(req, res, 'public')
    })
    await new Promise<void>((done) => outside.listen({ host: '127.0.0.1', port: 0 }, done))
    try {
      const at = outside.address() as { port: number }
      const there = { ...one, host: `127.0.0.1:${at.port}` }
      // Exactly the host the session was minted for, so the listener is the
      // only thing between it and the request.
      const says = { host: one.host, cookie: paired.cookie }
      expect((await ask(one, '/api/snapshot', { headers: says })).status).toBe(200)

      const read = await ask(there, '/api/snapshot', { headers: says })
      expect(read.status).toBe(403)
      expect(said(read).error).toBe('bad_origin')
      const shell = await ask(there, '/', { headers: { host: one.host, 'sec-fetch-site': 'none' } })
      expect(shell.status).toBe(403)

      // Nor can a session be minted *for* this machine from there: refused at
      // the door, so nobody at the machine is even asked.
      const ticket = one.tickets.mint(`${one.origin}/pair`, Date.now())
      const pairing = await ask(there, '/api/pair', {
        method: 'POST',
        headers: { host: one.host, origin: one.origin, 'content-type': 'application/json' },
        body: JSON.stringify({ ticket: ticket.value, label: 'iPhone' }),
      })
      expect(pairing.status).toBe(403)
      expect(one.asked).toHaveLength(1)

      // A name the config trusts is served there as it is anywhere.
      const named = await ask(there, '/', {
        headers: { host: 'studio.yak-bebop.ts.net', 'sec-fetch-site': 'none' },
      })
      expect(named.status).toBe(200)
    } finally {
      await new Promise<void>((done) => outside.close(() => done()))
    }
  })
})

describe('a lan bind', () => {
  type Interfaces = Record<string, { address: string; internal: boolean }[]>

  /**
   * A server on a `lan` bind, and a loopback listener of the test's own that
   * hands it every request as the wildcard would: `public`. Binding `0.0.0.0`
   * would put a port on the network of whoever runs this, and the machine's
   * own interfaces are whatever `interfaces` says at that moment.
   */
  async function onTheLan(machine: () => Interfaces, over: Partial<typeof BASE> = {}) {
    const home = await homeFor('lan')
    const tickets = new Tickets()
    const server = webServer({
      home,
      roots: FALLBACK_ROOTS,
      surface: { ...BASE, bind: 'lan', trustedHosts: [], ...over },
      readingFor: reading,
      tickets,
      interfaces: machine,
      // Let in, so that what the origin takes away is the only thing in the way.
      confirm: async () => ({ let: true }),
      ...(over.acting === true ? { acting: actingStub() } : {}),
    })
    const outside = createServer((req, res) => {
      void server.handle(req, res, 'public')
    })
    await new Promise<void>((done) => outside.listen({ host: '127.0.0.1', port: 0 }, done))
    lanServers.push(async () => {
      await server.close()
      await new Promise<void>((done) => outside.close(() => done()))
    })
    const port = (outside.address() as { port: number }).port
    const there: Running = {
      server,
      home,
      tickets,
      told: [],
      asked: [],
      origin: `http://127.0.0.1:${port}`,
      host: `127.0.0.1:${port}`,
      epoch: server.epoch,
      answer: async () => ({ let: false, why: 'refused' }),
    }
    return { there, port }
  }

  const lanServers: (() => Promise<void>)[] = []
  afterEach(async () => {
    for (const close of lanServers.splice(0)) await close()
  })

  const shell = (there: Running, host: string) =>
    ask(there, '/', { headers: { host, 'sec-fetch-site': 'none' } })

  it('answers the phone at this machine’s own address, which a wildcard never is', async () => {
    const machine: Interfaces = {
      lo0: [{ address: '127.0.0.1', internal: true }],
      en0: [
        { address: 'fe80::1c2b:3a4d:5e6f:7081', internal: false },
        { address: '192.168.1.20', internal: false },
        { address: 'fd01::20', internal: false },
      ],
    }
    const { there, port } = await onTheLan(() => machine)
    // The bug: the allow-list held `0.0.0.0` and `::`, which it never
    // accepts, so the address in the pairing code was a 403.
    expect((await shell(there, `192.168.1.20:${port}`)).status).toBe(200)
    expect((await shell(there, `[fd01::20]:${port}`)).status).toBe(200)
    // What was bound is still nobody's address, and an address this machine
    // does not have is still somebody else's name.
    expect((await shell(there, `0.0.0.0:${port}`)).status).toBe(403)
    expect((await shell(there, `[::]:${port}`)).status).toBe(403)
    expect((await shell(there, `192.168.1.21:${port}`)).status).toBe(403)
    // A wildcard is public, so this machine's own names are refused on it.
    expect((await shell(there, `localhost:${port}`)).status).toBe(403)
    expect((await shell(there, `127.0.0.1:${port}`)).status).toBe(403)
  })

  it('pairs nothing there: plain http could never log in, so it says why and keeps the code', async () => {
    const machine: Interfaces = { en0: [{ address: '192.168.1.20', internal: false }] }
    const { there, port } = await onTheLan(() => machine, { acting: true })
    const lan = `192.168.1.20:${port}`
    const through = { host: lan, origin: `http://${lan}` }
    const ticket = there.tickets.mint(`http://${lan}/pair`, Date.now())
    const refused = await ask(there, '/api/pair', {
      method: 'POST',
      headers: { ...through, 'content-type': 'application/json' },
      body: JSON.stringify({ ticket: ticket.value, label: 'iPhone' }),
    })
    // A passkey needs https, and off this machine a device is its passkey
    // login: refused before the ticket is looked at, with what is needed.
    expect(refused.status).toBe(403)
    expect(said(refused).error).toBe('locked')
    expect(said(refused).needs).toEqual(['https'])
    expect(refused.headers['set-cookie']).toBeUndefined()
    // Never claimed, so never burned: it is still the one outstanding.
    expect(there.tickets.outstanding(Date.now()).map((one) => one.value)).toEqual([ticket.value])
  })

  it('reads the interfaces at the request, so an address that moved is followed', async () => {
    let machine: Interfaces = { en0: [{ address: '192.168.1.20', internal: false }] }
    const { there, port } = await onTheLan(() => machine)
    expect((await shell(there, `192.168.1.20:${port}`)).status).toBe(200)
    // The wifi gave this machine another address: the new one is answered and
    // the old one, which somebody else may have now, is not.
    machine = { en0: [{ address: '10.0.0.7', internal: false }] }
    expect((await shell(there, `10.0.0.7:${port}`)).status).toBe(200)
    expect((await shell(there, `192.168.1.20:${port}`)).status).toBe(403)
  })

  it('asks no interface at all on a loopback bind', async () => {
    let asked = 0
    const one = await start(
      {},
      {
        interfaces: () => {
          asked++
          return {}
        },
      },
    )
    const paired = await pair(one)
    await ask(one, '/api/snapshot', { headers: { cookie: paired.cookie } })
    await ask(one, '/', { headers: { 'sec-fetch-site': 'none' } })
    expect(asked).toBe(0)
  })
})
