import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { Streams } from '../src/peers.ts'
import { ROUTES, routeFor } from '../src/routes.ts'
import { HEARTBEAT_MS, KEEP_ALIVE, STALL_MS } from '../src/stream.ts'
import { noWork, type WorkBatch, type WorkCursor } from '../src/work.ts'
import type { WebWorkFinding } from '../src/work-find.ts'
import { followWork } from '../src/work-follow.ts'
import { WORK_PER_DEVICE, WorkStreams } from '../src/work-streams.ts'
import { ask, closeAll, pair, type Running, said, start } from './harness.ts'

// A page following one agent: what it is sent, when it ends, and that nothing is
// lost or doubled when the connection goes.

afterEach(closeAll)

/** A page that takes what it is handed, until it is told not to. */
function page() {
  const got: string[] = []
  const it = {
    got,
    takes: true,
    ended: 0,
    sink: {
      write: (text: string) => {
        got.push(text)
        return it.takes
      },
      end: () => {
        it.ended += 1
      },
    },
  }
  return it
}
const opened = (streams: WorkStreams, device = 'phone', until = 1e15) => {
  const one = page()
  const peer = streams.open({ device, until, sink: one.sink, now: 0 })
  if (peer === null) throw new Error('it was refused')
  one.got.length = 0
  return { ...one, one, peer }
}
const batch = (over: Partial<WorkBatch>): WorkBatch => ({
  json: null,
  reset: false,
  record: 'R',
  next: 0,
  why: null,
  ...over,
})
const tick = () => new Promise((done) => setImmediate(done))
async function until(is: () => boolean): Promise<void> {
  const late = Date.now() + 5_000
  while (!is()) {
    if (Date.now() > late) throw new Error(`never: ${is}`)
    await tick()
  }
}

describe('the streams of agents’ work', () => {
  it('are counted on their own, and one too many is told so and ended', () => {
    const streams = new WorkStreams({ total: WORK_PER_DEVICE + 1 })
    for (let n = 0; n < WORK_PER_DEVICE; n++) opened(streams)
    const over = page()
    expect(streams.open({ device: 'phone', until: 1, sink: over.sink, now: 0 })).toBeNull()
    expect(over.got.join('')).toContain(`already follows ${WORK_PER_DEVICE} agents`)
    expect(over.ended).toBe(1)
    expect(streams.full).toBe(false)
    const other = opened(streams, 'tablet')
    expect(streams.full).toBe(true)
    expect(streams.listening()).toContain('tablet')
    streams.gone(other.peer)
    streams.gone(other.peer)
    expect(streams.count).toBe(WORK_PER_DEVICE)
    expect(other.one.ended).toBe(1)
  })

  it('say they are alive, only to a page that takes what it is handed', async () => {
    const streams = new WorkStreams()
    const { one, peer } = opened(streams)
    streams.beat(HEARTBEAT_MS - 1)
    expect(one.got).toEqual([])
    streams.beat(HEARTBEAT_MS)
    expect(one.got).toEqual([KEEP_ALIVE])
    one.takes = false
    peer.write('frame', HEARTBEAT_MS)
    const ready = peer.ready()
    streams.beat(3 * HEARTBEAT_MS - 1)
    expect(one.got).toEqual([KEEP_ALIVE, 'frame'])
    peer.drained()
    await ready
    await peer.ready()
    streams.beat(3 * HEARTBEAT_MS)
    expect(one.got).toHaveLength(3)
  })

  it('end when a page stops reading, a session runs out or is taken away, and Tade closes', async () => {
    const told: string[] = []
    const streams = new WorkStreams({ tell: (line) => told.push(JSON.stringify(line)) })
    const slow = opened(streams, 'slow')
    slow.one.takes = false
    slow.peer.write('frame', 0)
    const waiting = slow.peer.ready()
    streams.beat(STALL_MS + 1)
    await waiting
    expect(slow.one.ended).toBe(1)
    expect(slow.peer.gone.aborted).toBe(true)
    expect(told.join()).toContain('stopped reading')

    const expiring = opened(streams, 'a', 100)
    streams.beat(100)
    expect(expiring.one.got.join('')).toContain('event: revoked')
    const renewed = opened(streams, 'b', 100)
    streams.renewed('b', 200)
    streams.renewed('other', 1)
    streams.beat(150)
    expect(renewed.peer.open).toBe(true)
    streams.revoke('b', 'signed out')
    expect(renewed.one.got.join('')).toContain('event: revoked')
    const last = opened(streams, 'c')
    streams.closeAll('closing')
    expect(last.one.got.join('')).toContain('event: notice')
    expect(streams.count).toBe(0)
    last.peer.write('after', 1)
    expect(last.one.got.join('')).not.toContain('after')
  })

  it('end with the others: one beat, one revocation and one close for all of them', () => {
    const streams = new Streams()
    const a = opened(streams.work, 'a', 50)
    expect(streams.listening()).toEqual(['a'])
    // Not one of the projection's: nothing of it is built for a page that only follows an agent.
    expect(streams.projected()).toEqual([])
    streams.renewed('a', 100)
    streams.beat(60)
    expect(a.peer.open).toBe(true)
    streams.beat(100)
    expect(a.peer.open).toBe(false)
    const b = opened(streams.work, 'b')
    streams.revoke('b')
    expect(b.peer.open).toBe(false)
    const c = opened(streams.work, 'c')
    streams.closeAll('closing')
    expect(c.peer.open).toBe(false)
  })
})

describe('following one agent', () => {
  const follow = (
    from: WorkCursor | null,
    answers: (cursor: WorkCursor | null) => Promise<WorkBatch>,
  ) => {
    const streams = new WorkStreams()
    const { one, peer } = opened(streams)
    return {
      one,
      peer,
      streams,
      over: followWork({ peer, streams, from, next: answers, now: () => 1 }),
    }
  }

  it('starts at the end where nobody says where, and carries on from each number', async () => {
    const asked: (WorkCursor | null)[] = []
    const { one, peer, over, streams } = follow(null, async (cursor) => {
      asked.push(cursor)
      if (cursor === null) return batch({ next: 10 })
      if (cursor.after === 10) return batch({ next: 20, json: '{"events":[1]}' })
      if (cursor.after === 20) return batch({ next: 30 })
      streams.gone(peer)
      return batch({ next: 40, json: 'never' })
    })
    await over
    expect(one.got).toEqual([
      'event: start\nid: R:10\ndata: {"record":"R","next":10,"why":"new"}\n\n',
      'event: work\nid: R:20\ndata: {"events":[1]}\n\n',
    ])
    // Nothing came after 20, and where it read to is where it goes on from.
    expect(asked).toEqual([
      null,
      { record: 'R', after: 10 },
      { record: 'R', after: 20 },
      { record: 'R', after: 30 },
    ])
  })

  it('says it starts again where the number is another record’s', async () => {
    const { one, over } = follow({ record: 'old', after: 5 }, async (cursor) =>
      cursor?.record === 'old'
        ? batch({ reset: true, record: 'new', next: 99 })
        : batch({ why: 'none', record: '' }),
    )
    await over
    expect(one.got[0]).toContain('id: new:99')
    expect(one.got[0]).toContain('"why":"reset"')
    expect(one.got[1]).toContain('no agent has run here')
    expect(one.got[1]).toContain('retry: 10000')
    expect(one.ended).toBe(1)
  })

  it('says the record could not be read, ends so that it is asked for again, and reports it', async () => {
    const { one, over } = follow({ record: 'R', after: 5 }, () => Promise.reject(new Error('gone')))
    await expect(over).rejects.toThrow('gone')
    expect(one.got.join('')).toContain('event: unread')
    expect(one.ended).toBe(1)
  })

  it('reads nothing more until the page took what it was handed', async () => {
    let reads = 0
    const { one, peer, over, streams } = follow({ record: 'R', after: 0 }, async () => {
      reads += 1
      return batch({ next: reads, json: '{}' })
    })
    one.takes = false
    await until(() => one.got.length > 0)
    for (let n = 0; n < 20; n++) await tick()
    expect(reads).toBe(1)
    peer.drained()
    await until(() => one.got.length >= 2)
    expect(reads).toBe(2)
    streams.gone(peer)
    await over
  })
})

const WORK = '/api/agent/shop/refunds/work'

/** A stand-in for the window's half, over a list of numbers. */
function half() {
  const all: number[] = []
  const asked: unknown[] = []
  const waits: (() => void)[] = []
  const work: WebWorkFinding = {
    page: async (task, wanted) => JSON.stringify({ ...noWork('none'), task, wanted }),
    piece: async (task, wanted) => JSON.stringify({ task, wanted }),
    find: async (task, wanted) => JSON.stringify({ task, wanted }),
    follow: async (task, thread, cursor, signal) => {
      asked.push({ task, thread, cursor })
      if (cursor === null) return batch({ next: all.length })
      while (all.length <= cursor.after && !signal.aborted) {
        await new Promise<void>((done) => {
          waits.push(done)
          signal.addEventListener('abort', () => done(), { once: true })
        })
      }
      const events = all.slice(cursor.after, cursor.after + 2)
      return batch({ next: cursor.after + events.length, json: JSON.stringify({ events }) })
    },
  }
  return {
    work,
    asked,
    add(...events: number[]) {
      all.push(...events)
      for (const one of waits.splice(0)) one()
    },
  }
}

/** A stream read until it holds something, and then let go of. */
async function read(one: Running, path: string, headers: Record<string, string>, has: string) {
  const [address, port] = one.host.split(':')
  return new Promise<{ status: number; text: string; type: string }>((done, failed) => {
    let text = ''
    const req = request(
      {
        host: address,
        port: Number(port),
        path,
        headers: { host: one.host, 'sec-fetch-site': 'same-origin', ...headers },
      },
      (res) => {
        const over = () => {
          done({ status: res.statusCode ?? 0, text, type: res.headers['content-type'] ?? '' })
          req.destroy()
        }
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
          if (text.includes(has)) over()
        })
        res.on('end', over)
      },
    )
    req.on('error', failed)
    req.end()
  })
}
const numbersIn = (text: string) =>
  [...text.matchAll(/^data: (\{"events".*)$/gm)].flatMap(
    (one) => (JSON.parse(one[1] ?? '') as { events: number[] }).events,
  )

describe('an agent’s work, over a real listener', () => {
  const serving = async () => {
    const it = half()
    const one = await start({}, { owned: { work: it.work } as never })
    const { cookie } = await pair(one)
    return { ...it, one, cookie }
  }

  it('is reads that change nothing, each with a session', async () => {
    const { one, cookie } = await serving()
    for (const path of [WORK, `${WORK}/stream`, `${WORK}/at/5`, `${WORK}/picture/0-5`]) {
      const route = routeFor('GET', path)?.route
      expect(route, path).toMatchObject({ needs: 'read', mutates: false })
      expect(route?.public).toBeUndefined()
      expect(routeFor('POST', path)).toBeNull()
    }
    expect(ROUTES.filter((route) => route.path.includes('/work'))).toHaveLength(8)
    expect((await ask(one, WORK)).status).toBe(401)
    expect((await ask(one, `${WORK}/at/5?record=R`)).status).toBe(401)
    // A browser told 401 on a stream never asks again, and one told 204 stops.
    expect((await ask(one, `${WORK}/stream`)).status).toBe(204)
    const evil = { cookie, host: 'evil.example' }
    expect((await ask(one, WORK, { headers: evil })).status).not.toBe(200)
  })

  it('is what the window’s half made, for what was asked', async () => {
    const { one, cookie } = await serving()
    const got = await ask(one, `${WORK}?before=4096&record=R&thread=a1`, { headers: { cookie } })
    expect(got.status).toBe(200)
    expect(said(got)).toMatchObject({
      task: 'shop/refunds',
      wanted: { before: 4096, record: 'R', thread: 'a1', limit: 100 },
    })
    const piece = await ask(one, `${WORK}/at/5?record=R&text=1`, { headers: { cookie } })
    expect(said(piece)).toMatchObject({ task: 'shop/refunds', wanted: { n: 5, text: 1 } })
    for (const path of [`${WORK}?before=x`, `${WORK}/at/x?record=R`, `${WORK}/stream?after=x`]) {
      expect((await ask(one, path, { headers: { cookie } })).status, path).toBe(400)
    }
  })

  it('is said not to be read where nothing was given to read it with', async () => {
    const one = await start()
    const { cookie } = await pair(one)
    expect(said(await ask(one, WORK, { headers: { cookie } }))).toMatchObject({ why: 'off' })
    const piece = await ask(one, `${WORK}/at/5?record=R`, { headers: { cookie } })
    expect(said(piece)).toMatchObject({ why: 'off' })
    expect((await ask(one, `${WORK}/stream`, { headers: { cookie } })).status).toBe(404)
  })

  it('loses nothing and says nothing twice when the connection goes again and again', async () => {
    const { one, cookie, add } = await serving()
    const path = `${WORK}/stream?record=R&after=0`
    add(1, 2, 3, 4, 5)
    const first = await read(one, path, { cookie }, '[3,4]')
    expect(first.status).toBe(200)
    expect(first.type).toContain('text/event-stream')
    // The connection went after the first frame: a browser asks again with its id.
    const id = /^id: (.*)$/m.exec(first.text)?.[1] ?? ''
    expect(id).toBe('R:2')
    add(6)
    const second = await read(one, path, { cookie, 'last-event-id': id }, '[5,6]')
    expect([...numbersIn(first.text).slice(0, 2), ...numbersIn(second.text)]).toEqual([
      1, 2, 3, 4, 5, 6,
    ])
  })

  it('starts at the end with no number, and a page from there is all there was', async () => {
    const { one, cookie, add, asked } = await serving()
    add(1, 2)
    const got = read(one, `${WORK}/stream?thread=a1`, { cookie }, '[3]')
    await until(() => asked.length >= 2)
    add(3)
    const { text } = await got
    expect(text).toContain('data: {"record":"R","next":2,"why":"new"}')
    expect(numbersIn(text)).toEqual([3])
    expect(asked[0]).toEqual({ task: 'shop/refunds', thread: 'a1', cursor: null })
  })

  it('ends when its device is signed out', async () => {
    const { one, cookie } = await serving()
    const mine = await pair(one)
    const other = read(one, `${WORK}/stream`, { cookie: mine.cookie }, 'event: revoked')
    await until(() => one.server.streams.work.count > 0)
    const out = await ask(one, `/api/devices/${mine.device}`, {
      method: 'DELETE',
      headers: {
        cookie: mine.cookie,
        origin: one.origin,
        'content-type': 'application/json',
        'x-tade-csrf': mine.csrf,
      },
    })
    expect(out.status).toBe(200)
    expect((await other).text).toContain('event: revoked')
    expect(cookie).not.toBe(mine.cookie)
  })

  it('is refused as busy past the most there may be', async () => {
    const streams = new Streams()
    const it = half()
    const one = await start({}, { streams, owned: { work: it.work } as never })
    const { cookie } = await pair(one)
    for (let n = 0; !streams.work.full; n++) opened(streams.work, `d${n}`)
    const got = await ask(one, `${WORK}/stream`, { headers: { cookie } })
    expect(got.status).toBe(503)
    expect(got.headers['retry-after']).toBe('5')
  })
})
