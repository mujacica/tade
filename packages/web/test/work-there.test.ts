import { request } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { noWork } from '../src/work.ts'
import { noFound } from '../src/work-find.ts'
import { THERE_MOST, type WebWorkThere, WorkThere } from '../src/work-there.ts'
import { closeAll, pair, start } from './harness.ts'

// An agent's words and work on another machine: what is asked of it, what is
// passed on, and what is refused before anything is asked.

afterEach(closeAll)

const IN = { machine: 'cellar', project: 'shop', task: 'refunds' }
const gone = () => new AbortController().signal
const text = (words: string) => ({ words, more: 0, text: 0 })
const event = (n: number, over: object) => ({ n, at: null, taken: 0, ...over })

/** A machine that answers this, and what it was asked. */
function cellar(answer: unknown, status = 200) {
  const asked: string[] = []
  const there: WebWorkThere = {
    read: async (machine, path) => {
      asked.push(`${machine} ${path}`)
      return typeof answer === 'string' ? (answer as 'down') : { status, body: answer }
    },
  }
  const read = async (kind: 'page' | 'piece' | 'find', query: string, params = {}) => {
    const got = await new WorkThere().read(
      kind,
      { ...IN, ...params },
      new URLSearchParams(query),
      there,
      gone(),
    )
    return got === null ? null : JSON.parse(got)
  }
  return { asked, there, read }
}

const page = (...events: object[]) => ({ ...noWork('none'), why: null, events })

describe('an agent’s work on another machine', () => {
  it('is asked for by that machine’s own routes, and passed on', async () => {
    const one = cellar(page(event(1, { kind: 'reply', text: text('hello') })))
    expect((await one.read('page', 'before=9&limit=3&record=r&thread=a1')).events).toHaveLength(1)
    const piece = cellar({ v: 1, words: 'rest', from: 0, more: 0, why: null })
    expect(await piece.read('piece', 'record=r&text=2&from=5', { n: '41' })).toMatchObject({
      words: 'rest',
    })
    const find = cellar({ ...noFound(null), found: [{ n: 1, said: 'x' }] })
    expect((await find.read('find', 'q=Two words&before=8&record=r')).found).toHaveLength(1)
    expect([...one.asked, ...piece.asked, ...find.asked]).toEqual([
      'cellar /api/agent/shop/refunds/work?thread=a1&record=r&before=9&limit=3',
      'cellar /api/agent/shop/refunds/work/at/41?record=r&text=2&from=5',
      'cellar /api/agent/shop/refunds/work/find?q=two+words&record=r&before=8',
    ])
  })

  it('asks nothing for an ask that is not one, or a machine that is no name', async () => {
    const one = cellar(page())
    expect(await one.read('page', 'before=x')).toBeNull()
    expect(await one.read('piece', 'record=r', { n: '-4' })).toBeNull()
    expect(await one.read('find', 'q=')).toBeNull()
    expect(await one.read('page', '', { machine: '../x' })).toBeNull()
    await one.read('page', '', { project: 'a b', task: '../../devices?x=' })
    expect(one.asked).toEqual(['cellar /api/agent/a%20b/..%2F..%2Fdevices%3Fx%3D/work?limit=100'])
  })

  it('says why where there is nothing: not linked, down, older, busy', async () => {
    expect(await cellar('not linked').read('page', '')).toMatchObject({ why: 'not linked' })
    expect(await cellar('down').read('piece', 'record=r', { n: '1' })).toMatchObject({
      why: 'down',
      words: '',
    })
    expect(await cellar({}, 404).read('find', 'q=a')).toMatchObject({ why: 'older', found: [] })
    expect(await cellar({}, 500).read('page', '')).toMatchObject({ why: 'unread' })
    const none = await new WorkThere().read('page', IN, new URLSearchParams(), undefined, gone())
    expect(JSON.parse(none ?? '')).toMatchObject({ why: 'not linked' })
    const stuck = new WorkThere()
    let release = () => {}
    const held: WebWorkThere = {
      read: () =>
        new Promise((done) => {
          const was = release
          release = () => {
            was()
            done('down')
          }
        }),
    }
    const ask = () => stuck.read('page', IN, new URLSearchParams(), held, gone())
    const going = Array.from({ length: 8 }, ask)
    expect(JSON.parse((await ask()) ?? '')).toMatchObject({ why: 'busy' })
    release()
    await Promise.all(going)
    release = () => {}
    const after = ask()
    release()
    expect(JSON.parse((await after) ?? '')).toMatchObject({ why: 'down' })
  })

  it('passes on every kind of event as it is drawn, and nothing with another shape', async () => {
    const good = [
      event(1, { kind: 'sent', text: text('a'), images: [] }),
      event(2, { kind: 'call', call: 'c', tool: 'Bash', brief: null, input: text('a') }),
      event(3, { kind: 'result', call: 'c', ok: null, text: text('a') }),
      event(4, { kind: 'helper', about: null, text: null, state: 'done' }),
      event(5, { kind: 'todo', whole: true, items: [{ id: '1', text: null, state: null }] }),
      event(6, {
        kind: 'question',
        plan: null,
        asks: [{ ask: text('a'), options: [{ label: text('b'), about: null }] }],
      }),
      event(7, {
        kind: 'answered',
        text: text(''),
        answers: [{ ask: text('a'), answer: text('b') }],
      }),
      event(8, { kind: 'turn', state: 'done', text: null }),
      event(9, { kind: 'note', about: 'trouble', text: text('a') }),
      event(10, { kind: 'reply', text: text('a') }),
      event(11, { kind: 'a later Tade’s own' }),
    ]
    expect((await cellar(page(...good)).read('page', '')).events).toHaveLength(good.length)
    const bad: unknown[] = [
      null,
      ['words'],
      { ...page(), v: 'one' },
      { ...page(), why: 4 },
      { ...page(), record: null },
      { ...page(), next: 'later' },
      { ...page(), events: 'none' },
      page(event(1, { kind: 'reply', text: 'bare' })),
      { ...page(), events: [null] },
      { ...page(), events: [{ kind: 'reply', text: text('a') }] },
      page(event(1, { kind: 'question', plan: null, asks: [{ ask: text('a') }] })),
      page(event(1, { kind: 'todo', items: 4 })),
      page(event(1, { kind: 'reply', text: text('x'.repeat(THERE_MOST)) })),
    ]
    for (const one of bad) {
      expect(
        await cellar(one as object).read('page', ''),
        JSON.stringify(one)?.slice(0, 80),
      ).toMatchObject({
        why: 'unread',
        events: [],
      })
    }
    expect(await cellar({ v: 1, why: null }).read('piece', 'record=r', { n: '1' })).toMatchObject({
      why: 'unread',
    })
    expect(await cellar({ ...noFound(null), found: [{}] }).read('find', 'q=a')).toMatchObject({
      why: 'unread',
    })
  })
})

describe('the routes', () => {
  it('are a paired device’s, and read an agent here and one there', async () => {
    const one = cellar(page())
    const made = await start(
      {},
      {
        workThere: one.there,
        work: {
          page: async () => '{}',
          piece: async () => '{}',
          find: async (task, wanted) => JSON.stringify({ task, words: wanted.words }),
          follow: async () => ({ json: null, reset: false, record: '', next: -1, why: 'none' }),
        },
      },
    )
    const phone = await pair(made)
    const get = (path: string, cookie: string | null = phone.cookie) =>
      new Promise<{ status: number; body: string }>((done, failed) => {
        const headers = {
          host: made.origin.replace(/^https?:\/\//, ''),
          'sec-fetch-site': 'same-origin',
          ...(cookie === null ? {} : { cookie }),
        }
        const req = request(made.origin + path, { headers }, (res) => {
          let body = ''
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => done({ status: res.statusCode ?? 0, body }))
        })
        req.on('error', failed)
        req.end()
      })
    expect(JSON.parse((await get('/api/agent/shop/refunds/work/find?q=a')).body)).toEqual({
      task: 'shop/refunds',
      words: ['a'],
    })
    expect((await get('/api/agent/shop/refunds/work/find?q=')).status).toBe(400)
    const there = '/api/there/agent/cellar/shop/refunds/work'
    expect((await get(there)).status).toBe(200)
    expect((await get(`${there}/at/3?record=r`)).status).toBe(200)
    expect((await get(`${there}/find?q=a`)).status).toBe(200)
    expect((await get(`${there}?before=x`)).status).toBe(400)
    expect((await get(there, null)).status).toBe(401)
    expect(one.asked).toHaveLength(3)
  })
})
