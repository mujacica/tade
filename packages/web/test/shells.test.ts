import { request } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type From, Moved, NotOffered, NotThere, type Outcome, TooMuch } from '../src/acting.ts'
import { appendDevice } from '../src/devices.ts'
import { Receipts } from '../src/receipts.ts'
import { routesFor, SHELL } from '../src/routes.ts'
import {
  carryShell,
  keysTyped,
  type ShellCall,
  type ShellCursor,
  type ShellFrame,
  type Shelling,
  type ShellWhy,
  shellBefore,
  shellCursor,
  shellNamed,
  TYPE_BOUND,
  type WebShellActing,
  type WebShells,
} from '../src/shells.ts'
import { OFF, type Surface } from '../src/surface.ts'
import {
  ask,
  BASE,
  closeAll,
  homeFor,
  oldMachineLink,
  pair,
  type Running,
  said,
  start,
} from './harness.ts'

// This machine's terminals for a page: who may read one, what the one act on
// one is asked, and that nothing typed is in anything that is kept.

afterEach(closeAll)

const DEVICE = '00112233445566aa'
const KEY = 'abcdefgh12345678'
const ON: Surface = { ...BASE, acting: true }
const ROW = {
  id: 'app/terminals/1',
  since: 5,
  project: 'app',
  task: '',
  name: 'terminal 1',
  agent: false,
}
const OPEN = { do: 'open', project: 'app', task: '', cols: 80, rows: 24 } as const
const at = { id: ROW.id, since: ROW.since }
const TYPE = { do: 'type', ...at, data: 'secret words\r', pasted: false } as const

function acting(act?: (call: ShellCall) => Outcome) {
  const calls: { call: ShellCall; from: From }[] = []
  const shells: WebShellActing = {
    unlocked: () => true,
    opens: () => true,
    act: async (call, from) => {
      calls.push({ call, from })
      return act?.(call) ?? { did: true, rev: 'r', said: call.do }
    },
  }
  return { shells, calls }
}

async function context(shells: WebShellActing, over: Partial<Shelling> = {}): Promise<Shelling> {
  const receipts = new Receipts({ home: await homeFor('shells'), epoch: 'one' })
  await receipts.open()
  return {
    shells,
    receipts,
    surface: ON,
    unlocked: true,
    rev: 0,
    origin: { scheme: 'http', host: '127.0.0.1', listener: 'loopback' },
    device: DEVICE,
    now: Date.parse('2026-12-03T09:00:00.000Z'),
    request: 'req-1',
    ...over,
  }
}

describe('the one act on a terminal', () => {
  it('is carried once, and the line is names alone', async () => {
    const made = acting()
    const ctx = await context(made.shells)
    const one = await carryShell({ key: KEY, act: TYPE }, ctx)
    expect(one.body).toEqual({ did: true, rev: 'r', said: 'type' })
    expect(one.did).toEqual({
      device: DEVICE,
      tool: 'shell type',
      task: '',
      about: ROW.id,
      keys: 13,
      pasted: false,
      state: 'type',
      why: 'done',
    })
    const again = await carryShell({ key: KEY, act: TYPE }, ctx)
    expect([again.body, again.did.why]).toEqual([one.body, 'already done'])
    const other = await carryShell({ key: KEY, act: { ...TYPE, data: 'x' } }, ctx)
    expect(other.refusal?.error).toBe('reused')
    expect(made.calls).toEqual([{ call: TYPE, from: { how: 'remote', device: DEVICE } }])
  })

  it('is one answer for two asks at once, and not known where the first broke', async () => {
    let go = (_: Outcome): void => {}
    let fail = (_: Error): void => {}
    let asked = 0
    const ctx = await context({
      unlocked: () => true,
      opens: () => true,
      act: () =>
        new Promise((done, failed) => {
          asked++
          go = done
          fail = failed
        }),
    })
    // Answered once the act was asked, never after a fixed sleep: on a loaded
    // machine the ask came after 20 ms, the answer went nowhere, and it hung.
    const askedBy = async (n: number) => {
      const until = Date.now() + 30_000
      while (asked < n) {
        if (Date.now() > until) throw new Error(`the act was asked ${asked} times, not ${n}`)
        await new Promise((done) => setTimeout(done, 5))
      }
    }
    const both = [
      carryShell({ key: KEY, act: TYPE }, ctx),
      carryShell({ key: KEY, act: TYPE }, ctx),
    ]
    await askedBy(1)
    go({ did: false, rev: 'r', said: 'it is that size' })
    const [first, second] = await Promise.all(both)
    expect([first?.did.why, second?.did.why].sort()).toEqual(['already going', 'nothing to do'])
    const broken = [
      carryShell({ key: `${KEY}b`, act: TYPE }, ctx),
      carryShell({ key: `${KEY}b`, act: TYPE }, ctx),
    ]
    await askedBy(2)
    fail(new Error('the disk is full'))
    const errors = (await Promise.all(broken)).map((each) => each.refusal?.error)
    expect(errors.sort()).toEqual(['broke', 'unsure'])
    // What happened to it is not known, so it is never done again on a guess.
    expect((await carryShell({ key: `${KEY}b`, act: TYPE }, ctx)).refusal?.error).toBe('unsure')
  })

  it('is refused with the setting off now, and from an origin nobody trusts', async () => {
    const made = acting()
    for (const [over, error] of [
      [{ unlocked: false }, 'locked'],
      [{ surface: { ...ON, acting: false } }, 'locked'],
      [{ origin: { scheme: 'http', host: 'evil.example', listener: 'lan' } }, 'locked'],
    ] as const) {
      const ctx = await context(made.shells, over as Partial<Shelling>)
      const one = await carryShell({ key: KEY, act: TYPE }, ctx)
      expect(one.refusal?.error, JSON.stringify(over)).toBe(error)
      expect(one.did.state).toBe('refused')
    }
    expect(made.calls).toEqual([])
  })

  it('takes nothing but the four words it knows, whole and bounded', async () => {
    const made = acting()
    const ctx = await context(made.shells)
    for (const act of [
      { ...TYPE, do: 'run' },
      { ...TYPE, more: 1 },
      { ...TYPE, data: '' },
      { ...TYPE, data: 'x'.repeat(TYPE_BOUND + 1) },
      { ...OPEN, cols: 10 },
      { ...OPEN, cwd: '/etc' },
      { do: 'resize', ...at, cols: 80, rows: 1_000 },
      { do: 'close', id: '', since: 1 },
      { do: 'rename', ...at, name: '' },
      { do: 'rename', ...at, name: 'a\nb' },
      { do: 'rename', ...at, name: 'x'.repeat(81) },
    ]) {
      expect((await carryShell({ key: KEY, act }, ctx)).refusal?.error).toBe('malformed')
    }
    expect((await carryShell({ key: '../x', act: TYPE }, ctx)).refusal?.error).toBe('malformed')
    expect(made.calls).toEqual([])
    const opened = await carryShell({ key: KEY, act: OPEN }, ctx)
    expect(opened.did).toMatchObject({ tool: 'shell open', about: 'app' })
  })

  it('counts the keys it typed, and says nothing of which', async () => {
    // A character each; an arrow, a function key and an Alt-letter are one.
    expect(keysTyped('ls\r')).toBe(3)
    expect(keysTyped('\x1b[A\x1b[1;5C\x1bOP\x1bb')).toBe(4)
    expect(keysTyped('\x1b')).toBe(1)
    expect(keysTyped('héllo 👋')).toBe(7)
    const ctx = await context(acting().shells)
    const pasted = await carryShell(
      { key: KEY, act: { ...TYPE, data: 'npm run deploy -- --token hunter2\r', pasted: true } },
      ctx,
    )
    expect(pasted.did).toMatchObject({ tool: 'shell type', keys: 34, pasted: true })
    expect(JSON.stringify(pasted.did)).not.toContain('hunter2')
    // A refusal counts what was asked too: what was refused is as much the audit's.
    const refused = await carryShell({ key: KEY, act: TYPE }, { ...ctx, unlocked: false })
    expect(refused.did).toMatchObject({ state: 'refused', keys: 13, pasted: false })
    // Only typing is counted.
    const opened = await carryShell({ key: `${KEY}o`, act: OPEN }, ctx)
    expect(opened.did).not.toHaveProperty('keys')
  })

  it('says why it was not done, and that the window broke', async () => {
    for (const [thrown, error] of [
      [new Moved('gone', 'gone'), 'gone'],
      [new NotThere('x'), 'no_such'],
      [new NotOffered('x'), 'not_offered'],
      [new TooMuch('x'), 'too_big'],
    ] as const) {
      const made = acting(() => {
        throw thrown
      })
      const one = await carryShell({ key: KEY, act: OPEN }, await context(made.shells))
      expect([one.refusal?.error, one.warning]).toEqual([error, null])
    }
    const made = acting(() => {
      throw new Error('no pty left')
    })
    const broke = await carryShell({ key: KEY, act: TYPE }, await context(made.shells))
    expect(broke.refusal?.error).toBe('broke')
    expect(broke.warning).toBe('the away view could not carry out shell type: Error: no pty left')
    const ctx = await context(acting().shells)
    ctx.receipts.claim = () => Promise.reject(new Error('read-only'))
    const kept = await carryShell({ key: KEY, act: TYPE }, ctx)
    expect([kept.refusal?.error, kept.warning?.includes('asked for')]).toEqual(['broke', true])
  })

  it('has a route only where acting is on', () => {
    expect(routesFor(OFF)).not.toContainEqual(SHELL[0])
    expect(routesFor(ON)).toContainEqual(SHELL[0])
    expect(SHELL).toEqual([
      expect.objectContaining({ method: 'POST', needs: 'steer', mutates: true }),
    ])
    expect(SHELL[0]?.public).toBeUndefined()
  })
})

describe('what a query says', () => {
  it('is a shell, a line and a cursor, or nothing', () => {
    const query = (text: string) => new URLSearchParams(text)
    expect(shellNamed(query('id=app/terminals/1&since=5'))).toEqual(at)
    for (const bad of ['', 'id=a', 'id=a&since=x', 'id=&since=1', 'id=a&since=-1']) {
      expect(shellNamed(query(bad)), bad).toBeNull()
    }
    expect([shellBefore(query('before=12')), shellBefore(query('before=1e3'))]).toEqual([12, null])
    expect(shellCursor('ab:3')).toEqual({ record: 'ab', rev: 3 })
    for (const bad of [null, undefined, '', 'ab', 'ab:', 'ab:x', 'a b:1', 'ab:1:2']) {
      expect(shellCursor(bad), String(bad)).toBeNull()
    }
  })
})

const frame = (rev: number, over: Partial<ShellFrame> = {}): ShellFrame => ({
  why: null,
  record: 'R',
  rev,
  all: 1,
  top: 0,
  reset: false,
  cols: 80,
  rows: 24,
  cursor: { line: 0, column: 0 },
  own: false,
  lines: [[0, `at ${rev}`]],
  ...over,
})

/** A window that has three looks at one terminal, and then says why there is no more. */
function half(end: ShellWhy = 'gone') {
  const asked: (ShellCursor | null)[] = []
  const shells: WebShells = {
    list: () => [ROW],
    follow: async (id, _since, cursor) => {
      asked.push(cursor)
      if (id === 'throws') throw new Error('it broke')
      const rev = (cursor?.rev ?? 0) + 1
      return rev > 3 ? { why: end } : frame(rev)
    },
    older: async (_id, _since, before) => ({ why: null, from: before - 1, lines: ['x'] }),
  }
  return { shells, asked }
}

/** A stream read to its end. */
function read(one: Running, path: string, headers: Record<string, string>) {
  const [host, port] = one.host.split(':')
  return new Promise<{ status: number; text: string }>((done, failed) => {
    let text = ''
    const req = request(
      { host, port: Number(port), path, headers: { host: one.host, ...headers } },
      (res) => {
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
        })
        res.on('end', () => done({ status: res.statusCode ?? 0, text }))
      },
    )
    req.on('error', failed)
    req.end()
  })
}
const STREAM = `/api/shell/stream?id=${ROW.id}&since=5`

describe('a terminal, over a real listener', () => {
  it('is listed and read back, and followed from where the page was', async () => {
    const it = half()
    const one = await start({}, { owned: { shells: it.shells } })
    const { cookie } = await pair(one)
    const headers = { cookie }
    expect(said(await ask(one, '/api/shells', { headers }))).toEqual({
      shells: [ROW],
      why: null,
      // A half that hands over no lane's own bytes is cleaned rows, even at this machine's door.
      mode: 'cleaned',
      acts: false,
      opens: false,
    })
    // Asked about another machine it lists none, rather than this one's under that one's name.
    const there = said(await ask(one, '/api/shells?m=build-box', { headers }))
    expect(there).toMatchObject({ shells: [], acts: false, opens: false })
    const lines = await ask(one, `/api/shell/lines?id=${ROW.id}&since=5&before=9`, { headers })
    expect(said(lines)).toEqual({ why: null, from: 8, lines: ['x'] })
    const whole = await read(one, STREAM, headers)
    expect([...whole.text.matchAll(/^id: (.*)$/gm)].map((each) => each[1])).toEqual([
      'R:1',
      'R:2',
      'R:3',
    ])
    expect(whole.text).toContain('"said":"This terminal is closed."')
    await read(one, STREAM, { ...headers, 'last-event-id': 'R:2' })
    await read(one, `${STREAM}&from=R:1`, headers)
    const froms = it.asked.map((each) => each?.rev ?? 0)
    expect(froms).toEqual([0, 1, 2, 3, 2, 3, 1, 2, 3])
  })

  it('says it could not be read, where the window’s half broke', async () => {
    const one = await start({}, { owned: { shells: half().shells } })
    const { cookie } = await pair(one)
    const seen: unknown[] = []
    const on = (err: unknown) => seen.push(err)
    process.on('unhandledRejection', on)
    const got = await read(one, '/api/shell/stream?id=throws&since=5', { cookie })
    expect(got.text).toContain('This terminal could not be read.')
    process.off('unhandledRejection', on)
    expect(seen).toEqual([])
    expect(one.told.some((line) => line.type === 'warning')).toBe(true)
  })

  it('is nobody’s without a session, nor another machine’s, and says nothing of one it has not', async () => {
    const it = half()
    const one = await start(
      { acting: true },
      { owned: { shells: it.shells, shellActs: acting().shells } },
    )
    for (const path of ['/api/shells', `/api/shell/lines?id=${ROW.id}&since=5&before=9`]) {
      expect((await ask(one, path)).status, path).toBe(401)
    }
    // A machine link from before they were gone holds a session that is none.
    const { headers } = await oldMachineLink(one)
    for (const path of ['/api/shells', `/api/shell/lines?id=${ROW.id}&since=5&before=9`]) {
      const answer = await ask(one, path, { headers })
      expect([answer.status, said(answer).error], path).toEqual([401, 'no_session'])
    }
    expect(it.asked).toEqual([])
    const { cookie } = await pair(one)
    for (const path of ['/api/shell/stream', '/api/shell/lines?id=a&since=1']) {
      expect(said(await ask(one, path, { headers: { cookie } })).error, path).toBe('malformed')
    }
  })

  it('is not here where the window has no half, and no more than a few at once', async () => {
    const one = await start({ acting: true })
    const { cookie, csrf } = await pair(one)
    const headers = { cookie }
    expect(said(await ask(one, '/api/shells', { headers }))).toEqual({
      shells: [],
      why: 'off',
      mode: 'cleaned',
      acts: false,
      opens: false,
    })
    expect((await ask(one, STREAM, { headers })).status).toBe(404)
    const lines = await ask(one, '/api/shell/lines?id=a&since=1&before=2', { headers })
    expect(said(lines)).toEqual({ why: 'off', from: 2, lines: [] })
    const body = JSON.stringify({ key: KEY, act: OPEN })
    const mutating = {
      ...headers,
      origin: one.origin,
      'content-type': 'application/json',
      'x-tade-csrf': csrf,
    }
    const act = await ask(one, '/api/shell/act', { method: 'POST', headers: mutating, body })
    expect(act.status).toBe(404)
  })

  it('is acted on through the guard, and refused acts are written down', async () => {
    const made = acting()
    const one = await start({ acting: true }, { owned: { shellActs: made.shells } })
    const { cookie, csrf } = await pair(one)
    const body = JSON.stringify({ key: KEY, act: TYPE })
    const headers = {
      cookie,
      origin: one.origin,
      'content-type': 'application/json',
      'x-tade-csrf': csrf,
    }
    const post = (over: Record<string, string>) =>
      ask(one, '/api/shell/act', { method: 'POST', headers: { ...headers, ...over }, body })
    expect((await post({ origin: 'http://evil.example' })).status).toBe(403)
    expect((await post({ 'x-tade-csrf': 'nope' })).status).toBe(403)
    expect((await post({ 'content-type': 'text/plain' })).status).toBe(403)
    expect((await post({ cookie: '' })).status).toBe(401)
    expect(made.calls).toEqual([])
    expect((await post({})).status).toBe(200)
    expect(made.calls).toHaveLength(1)
    const lines = one.told.filter((line) => line.type === 'web_did')
    expect(lines.at(-1)?.detail).toMatchObject({ tool: 'shell type', about: ROW.id, why: 'done' })
    expect(lines.length, 'the refused ones are written down too').toBeGreaterThan(1)
    expect(JSON.stringify(one.told)).not.toContain('secret words')
  })
})

/** A window that hands over a terminal's own bytes: what it was asked, and whether it was let go. */
function rawHalf(
  then: (bytes: (data: Uint8Array) => void, ended: (why: ShellWhy) => void) => void,
) {
  const it = { asked: [] as { id: string; since: number }[], stopped: 0 }
  const shells: WebShells = {
    ...half().shells,
    raw: async (id, since, bytes, ended) => {
      it.asked.push({ id, since })
      if (id === 'unread') return { why: 'unread' }
      // After the screen is handed back, as a lane prints: never before it.
      setImmediate(() => then(bytes, ended))
      return {
        rows: ['$ ls'],
        cols: 80,
        height: 24,
        cursor: { line: 0, column: 4 },
        stop: () => {
          it.stopped++
        },
      }
    },
  }
  return { it, shells }
}
const RAW = `/api/shell/raw?id=${ROW.id}&since=5`

/** Each event of a stream that has one, and its data. */
const events = (text: string) =>
  [...text.matchAll(/^event: (.*)\ndata: (.*)$/gm)].map((each) => [
    each[1],
    JSON.parse(each[2] ?? 'null'),
  ])

describe('a terminal’s own bytes', () => {
  it('are the screen, then every byte as it was printed, then why there are no more', async () => {
    const euro = new TextEncoder().encode('€')
    const { it: held, shells } = rawHalf((bytes, ended) => {
      bytes(new TextEncoder().encode('\x1b[31mcrimson'))
      // A character cut in two by the lane's own chunks is one character here.
      bytes(euro.slice(0, 1))
      bytes(euro.slice(1))
      ended('gone')
    })
    const one = await start({}, { owned: { shells } })
    const { cookie } = await pair(one)
    expect(said(await ask(one, '/api/shells', { headers: { cookie } })).mode).toBe('full')
    const got = await read(one, RAW, { cookie })
    expect(got.status).toBe(200)
    expect(events(got.text)).toEqual([
      ['screen', { rows: ['$ ls'], cols: 80, height: 24, cursor: { line: 0, column: 4 } }],
      ['bytes', '\x1b[31mcrimson'],
      ['bytes', '€'],
      ['over', { why: 'gone', said: 'This terminal is closed.' }],
    ])
    expect(held.asked).toEqual([at])
    await vi.waitFor(() => expect(held.stopped).toBe(1), { timeout: 30_000 })
    // Never written down: nothing printed is in what the journal is told.
    expect(JSON.stringify(one.told)).not.toContain('crimson')
  })

  it('are let go of when the page goes away', async () => {
    const { it: held, shells } = rawHalf(() => {})
    const one = await start({}, { owned: { shells } })
    const { cookie } = await pair(one)
    const [host, port] = one.host.split(':')
    const req = request({
      host,
      port: Number(port),
      path: RAW,
      headers: { host: one.host, cookie },
    })
    req.on('response', (res) => {
      res.on('error', () => {})
      res.once('data', () => req.destroy())
    })
    req.on('error', () => {})
    req.end()
    await vi.waitFor(() => expect(held.stopped).toBe(1), { timeout: 30_000 })
  })

  it('are no route from anywhere but this machine’s own door', async () => {
    const { it: held, shells } = rawHalf(() => {})
    const one = await start({ passkeyMs: 12 * 3_600_000 }, { owned: { shells } })
    // The loopback listener, reached by the name a proxy on this machine serves.
    const host = 'studio.yak-bebop.ts.net'
    const paired = await pair(one, { headers: { host, origin: `https://${host}` } })
    // Off this machine's door a session is a passkey login: the line a first one leaves.
    await appendDevice(one.home, {
      kind: 'passkey',
      device: paired.device,
      at: new Date().toISOString(),
      id: 'a'.repeat(43),
      key: 'b'.repeat(120),
      alg: -7,
      counter: 0,
      synced: true,
      transports: ['internal'],
    })
    const headers = { host, cookie: paired.cookie }
    const listed = await ask(one, '/api/shells', { headers })
    expect([listed.status, said(listed).mode]).toEqual([200, 'cleaned'])
    const answer = await ask(one, RAW, { headers })
    expect([answer.status, said(answer).error]).toEqual([404, 'no_such'])
    expect(held.asked).toEqual([])
  })

  it('are refused for a query that names none, and say why one could not be read', async () => {
    const { shells } = rawHalf(() => {})
    const one = await start({}, { owned: { shells } })
    const { cookie } = await pair(one)
    const bad = await ask(one, '/api/shell/raw?id=a', { headers: { cookie } })
    expect(said(bad).error).toBe('malformed')
    const got = await read(one, '/api/shell/raw?id=unread&since=5', { cookie })
    expect(events(got.text)).toEqual([
      ['over', { why: 'unread', said: 'This terminal could not be read.' }],
    ])
    const without = await start({}, { owned: { shells: half().shells } })
    const other = await pair(without)
    const none = await ask(without, RAW, { headers: { cookie: other.cookie } })
    expect(none.status).toBe(404)
  })
})
