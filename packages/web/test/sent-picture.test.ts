import { afterEach, describe, expect, it } from 'vitest'
import { mintOwner } from '../src/owner.ts'
import type { SentPictureWanted } from '../src/sent-picture.ts'
import { sentPictureHere, sentPictureWanted } from '../src/sent-picture.ts'
import { workOut } from '../src/work.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// A picture the person sent to an agent, asked for by where it was said: what
// the route lets through, over a real listener. What the window reads for it is
// `packages/app/test/wire/web-sent-pictures.test.ts`.

afterEach(closeAll)

const png = { type: 'image/png', bytes: Buffer.from('png') }
const AT = '/api/agent/shop/refunds/work/picture/12-0?record=wk'
const signal = new AbortController().signal

describe('a picture sent to an agent', () => {
  it('is answered by where it was said, never kept and never a script', async () => {
    const asked: [string, SentPictureWanted][] = []
    const one = await start(
      {},
      {
        owned: {
          sentPicture: async (task, wanted) => {
            asked.push([task, wanted])
            return png
          },
        },
      },
    )
    const { cookie } = await pair(one)
    const answer = await ask(one, AT, { headers: { cookie } })
    expect([answer.status, answer.text]).toEqual([200, 'png'])
    expect(answer.headers['content-type']).toBe('image/png')
    expect(answer.headers['cache-control']).toBe('no-store')
    expect(answer.headers['x-content-type-options']).toBe('nosniff')
    expect(asked).toEqual([['shop/refunds', { record: 'wk', n: 12, at: 0 }]])
    // Nobody with no session, and no page but this machine's own.
    expect((await ask(one, AT)).status).toBe(401)
    const other = { cookie, 'sec-fetch-site': 'cross-site' }
    expect((await ask(one, AT, { headers: other })).status).toBe(403)
    expect(asked).toHaveLength(1)
  })

  it('is refused to a machine that links here', async () => {
    let asked = 0
    const one = await start(
      {},
      {
        owned: {
          sentPicture: async () => {
            asked += 1
            return png
          },
        },
      },
    )
    const port = Number(new URL(one.origin).port)
    const owner = await mintOwner(one.home, { port, label: 'mac', from: '' }, Date.now())
    const headers = { host: owner.host, cookie: `tade_away=${owner.cookie}` }
    const answer = await ask(one, AT, { headers })
    expect([answer.status, answer.text]).toEqual([403, expect.stringContaining('out_of_scope')])
    expect(asked).toBe(0)
  })

  it('is not there for what is no place, for one that is gone, and for anything but a picture', async () => {
    const one = await start({}, { owned: { sentPicture: async () => null } })
    const { cookie } = await pair(one)
    const status = async (path: string) => (await ask(one, path, { headers: { cookie } })).status
    expect(await status(AT)).toBe(404)
    for (const id of ['%2e%2e', '..%2f..%2fetc%2fpasswd', 'a.png', '1', '1-', '-1-0', '1-0-0'])
      expect(await status(`/api/agent/shop/refunds/work/picture/${id}?record=wk`), id).toBe(404)
    const bare = await start({})
    const mine = await pair(bare)
    expect((await ask(bare, AT, { headers: { cookie: mine.cookie } })).status).toBe(404)
    const wanted = { record: 'wk', n: 1, at: 0 }
    const svg = { type: 'image/svg+xml', bytes: Buffer.from('<svg/>') }
    expect(await sentPictureHere('a/b', wanted, async () => svg, signal)).toBeNull()
    expect(await sentPictureHere('a/b', wanted, undefined, signal)).toBeNull()
    expect(await sentPictureHere('a/b', null, async () => png, signal)).toBeNull()
    expect(await sentPictureHere('a/b', wanted, async () => png, signal)).toBe(png)
  })

  it('is a number, a place and a record, and nothing a path could be written in', () => {
    const wanted = (id: string, query: string) => sentPictureWanted(id, new URLSearchParams(query))
    expect(wanted('12-3', 'record=w_k-1')).toEqual({ record: 'w_k-1', n: 12, at: 3 })
    for (const query of ['', 'record=', 'record=../x', 'record=a/b', `record=${'a'.repeat(65)}`])
      expect(wanted('12-3', query), query).toBeNull()
    for (const id of ['', '1', '1-2-3', '1.5-0', '1-1000', '../1-0', '1-0\n'])
      expect(wanted(id, 'record=wk'), id).toBeNull()
  })

  it('is offered only for a file a page could draw, by its place', () => {
    const images = ['picture', '/a/b.png', 'b.png', '/a/b.txt', '/a/c.JPG', 'https://x/y.png']
    const out = workOut(
      { n: 1, at: 0, kind: 'sent', text: 'look', images },
      { known: [], places: { work: '/a', tade: null, home: null } },
    )
    expect(out).toMatchObject({ kind: 'sent', pictures: [1, 4] })
    expect(JSON.stringify(out)).not.toContain('/a/b.png')
  })
})
