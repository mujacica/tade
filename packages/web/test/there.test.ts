import { afterEach, describe, expect, it, vi } from 'vitest'
import { HERE, type Place, type PlacePeek, type PlaceReadAsk } from '../src/places.ts'
import { ask, closeAll, pair, start } from './harness.ts'

// A project's documents, trees and plain screens with another machine chosen on the rail
// (`?m=<place>`): every one is asked of that place through the rail's own door (`there.ts`),
// or says in words why it is not. This machine's own halves are never asked for another's.

afterEach(closeAll)

function tile(id: string): Place {
  return {
    ...{ id, name: id, kind: id === HERE ? 'this' : 'server', state: 'live' },
    ...{ asOf: null, said: null, inbox: 0, rev: 1, verbs: [] },
    projects: id === HERE ? [] : [{ name: 'shop' }, { name: 'ledger' }],
  } as unknown as Place
}

const doc = (name: string, over: object = {}) => ({
  ...{ task: 'shop/plan', name, title: null, at: '2027-01-01T09:00:00.000Z', state: 'written' },
  ...{ bytes: 10, waiting: false, decided: null, asked: null, summary: null, rev: 'r1', ...over },
})

const PEEK: PlacePeek = {
  where: { branch: 'main', worktree: null },
  base: 'origin/main',
  changes: [
    { path: 'src/a.ts', mark: 'M', added: 3, removed: 1 },
    { path: 'new.ts', mark: '?', added: null, removed: null },
  ],
  changesMore: 0,
  files: [
    { path: 'src', name: 'src', folder: true },
    { path: 'src/a.ts', name: 'a.ts', folder: false },
    { path: 'README.md', name: 'README.md', folder: false },
  ],
  filesMore: 0,
  unread: null,
}

type Answers = (ask: PlaceReadAsk) => object | string

/** A page on a rail with `ipax` on it, and this machine's halves, which must never be asked. */
async function page(answers: Answers, over: { peek?: PlacePeek | string; peeks?: boolean } = {}) {
  const asked: PlaceReadAsk[] = []
  const peeked: object[] = []
  const ours = vi.fn(async () => {
    throw new Error('this machine was asked')
  })
  const places = {
    name: 'scripted',
    capabilities: {
      ...{ acts: false, reads: true, peeks: over.peeks !== false },
      why: { peeks: 'nothing here looks at a checkout there' },
    },
    places: () => [tile(HERE), tile('ipax')],
    act: () => Promise.reject(new Error('nothing is acted here')),
    read: async (_place: string, one: PlaceReadAsk) => {
      asked.push(one)
      const said = answers(one)
      return typeof said === 'string'
        ? { kind: 'not', said }
        : { kind: 'read', body: JSON.stringify(said) }
    },
    ...(over.peeks === false
      ? {}
      : {
          peek: async (_place: string, one: object) => {
            peeked.push(one)
            const peek = over.peek ?? PEEK
            return typeof peek === 'string' ? { kind: 'not', said: peek } : { kind: 'peeked', peek }
          },
        }),
  }
  const halves = new Proxy({}, { get: () => ours })
  const one = await start({}, {
    ...{ documents: halves, trees: { read: ours }, plain: { read: ours } },
    owned: { places },
  } as unknown as Parameters<typeof start>[1])
  const { cookie } = await pair(one)
  const get = async (path: string) => {
    const got = await ask(one, path, { headers: { cookie } })
    return { ...got, body: () => JSON.parse(got.text) }
  }
  return { get, asked, peeked, ours }
}

const DOCS = '/api/documents?from=0&of=p%3Ashop'
const CHANGES = '/api/tree/changes?project=shop'
const FILES = '/api/tree/folder?project=shop'

describe('a project’s side on another machine', () => {
  it('lists that machine’s documents, changes and files', async () => {
    const list = { documents: [doc('plan.md', { title: 'The plan', waiting: true })], all: 1 }
    const { get, asked, ours } = await page(() => ({ ...list, waiting: 1, next: null, why: null }))
    const docs = await get(`${DOCS}&m=ipax`)
    expect(docs.status).toBe(200)
    expect(docs.body()).toMatchObject({ all: 1, waiting: 1, why: null })
    expect(docs.body().documents[0]).toMatchObject({
      ...{ name: 'plan.md', title: { words: 'The plan' }, followed: [], finished: false },
    })
    expect(asked).toEqual([{ name: 'documents', task: 'shop', n: null, query: 'from=0' }])

    const changes = (await get(`${CHANGES}&m=ipax`)).body()
    expect(changes).toMatchObject({ all: 2, added: 3, removed: 1, why: null })
    expect(changes.tree).toMatchObject({ project: 'shop', branch: 'main', shared: false })
    expect(changes.files.map((one: { what: string }) => one.what)).toEqual(['changed', 'new'])

    const files = (await get(`${FILES}&m=ipax`)).body()
    expect(files.entries).toEqual([
      { name: 'src', what: 'folder', size: null },
      { name: 'README.md', what: 'file', size: null },
    ])
    expect(ours).not.toHaveBeenCalled()
  })

  it('opens a folder inside others, each of them opened on the way', async () => {
    const { get, peeked } = await page(() => 'not asked')
    const got = await get('/api/tree/folder?project=shop&path=src&m=ipax')
    expect(got.body().entries).toEqual([{ name: 'a.ts', what: 'file', size: null }])
    expect(peeked).toEqual([{ project: 'shop', task: null, open: ['src'] }])
  })

  it('says a place’s own words where it is older, down or refuses, and nothing of this machine', async () => {
    const why = 'that Tade is older than this device: update it'
    const { get, ours } = await page(() => why, { peek: 'ipax is not linked right now' })
    expect((await get(`${DOCS}&m=ipax`)).body()).toMatchObject({ documents: [], why })
    for (const path of [CHANGES, FILES])
      expect((await get(`${path}&m=ipax`)).body().why).toBe('ipax is not linked right now')
    expect(ours).not.toHaveBeenCalled()
  })

  it('says why where no checkout there can be looked at', async () => {
    const { get } = await page(() => 'not asked', { peeks: false })
    expect((await get(`${CHANGES}&m=ipax`)).body().why).toBe(
      'nothing here looks at a checkout there',
    )
  })

  it('is refused for a machine the rail does not list, and asks nobody', async () => {
    const { get, asked, peeked, ours } = await page(() => ({}))
    for (const path of [DOCS, CHANGES, FILES, '/api/plain/branches?at=shop'])
      expect((await get(`${path}&m=elsewhere`)).status).toBe(404)
    expect([asked, peeked]).toEqual([[], []])
    expect(ours).not.toHaveBeenCalled()
  })

  it('asks this machine’s own where none is named, and no place', async () => {
    const { get, asked, peeked, ours } = await page(() => ({}))
    await get(CHANGES)
    await get(`${CHANGES}&m=here`)
    expect(ours).toHaveBeenCalledTimes(2)
    expect([asked, peeked]).toEqual([[], []])
  })
})

describe('what opens from it', () => {
  it('reads a document there, and one of its files whole', async () => {
    const file = { file: 'f1', why: null }
    const { get, asked } = await page((one) =>
      one.name === 'document piece'
        ? { document: doc('plan.md'), words: 'Hello', from: 0, next: null, bytes: 5, ...file }
        : one.query.includes('from=0')
          ? { from: 0, bytes: 6, data: Buffer.from('abc').toString('base64'), ...file }
          : { from: 3, bytes: 6, data: Buffer.from('def').toString('base64'), ...file },
    )
    const of = 'task=shop%2Fplan&name=plan.md&m=ipax'
    expect((await get(`/api/document/read?${of}&from=0&file=`)).body()).toMatchObject({
      ...{ words: 'Hello', why: null, row: { name: 'plan.md' } },
    })
    const saved = await get(`/api/document/file?${of}`)
    expect(saved.status).toBe(200)
    expect(saved.text).toBe('abcdef')
    expect(asked.at(-1)).toMatchObject({
      name: 'document download',
      query: 'name=plan.md&from=3&file=f1',
    })
  })

  it('draws a diff out of its hunks, and says where only its start came', async () => {
    const lines = [
      { kind: 'del', text: 'old' },
      { kind: 'add', text: 'new' },
      { kind: 'add', text: null },
    ]
    const hunks = [{ header: '@@ -1 +1,2 @@', oldStart: 1, newStart: 1, lines }]
    const { get, asked } = await page(() => ({
      ...{ path: 'a.ts', was: '', hunks, binary: false, more: true, withheld: 1, why: null },
    }))
    const got = await get('/api/tree/diff?project=shop&sha=&path=a.ts&was=&from=0&mark=&m=ipax')
    expect(got.body().words).toBe(
      '@@ -1 +1,2 @@\n-old\n+new\n+(not sent: it holds what looks like a key)\n',
    )
    expect(got.body().why).toBe('only its start is sent from ipax')
    expect(asked[0]).toEqual({ name: 'hunks', task: 'shop', n: null, query: 'path=a.ts' })
  })

  it('asks a tree of it with the tree as the read’s own task', async () => {
    const { get, asked } = await page(() => ({ tree: null, checks: [], why: null }))
    await get('/api/tree/checks?project=shop&task=shop%2Fplan&m=ipax')
    expect(asked[0]).toEqual({ name: 'tree', task: 'shop/plan', n: null, query: 'kind=checks' })
  })

  it('reads GIT’s branches there', async () => {
    const said = { page: 'branches', at: 'shop', tabs: [], by: [], said: '', parts: [], next: null }
    const { get, asked } = await page(() => ({ ...said, why: null, dropped: 0 }))
    const got = (await get('/api/plain/branches?at=shop&m=ipax')).body()
    expect(got).toEqual({ ...said, why: null })
    expect(asked[0]).toMatchObject({ name: 'plain', task: 'branches' })
  })

  it('looks through what was said there, and never says a failed look found nothing', async () => {
    const found = { found: [], pages: [], next: null, to: null, why: null }
    const good = await page(() => found)
    expect((await good.get('/api/chat/find?q=plan&before=1&m=ipax')).body()).toMatchObject(found)
    expect(good.asked[0]).toMatchObject({ name: 'chat find', task: 'here' })
    const bad = await page(() => 'ipax is not linked right now')
    expect((await bad.get('/api/chat/find?q=plan&before=1&m=ipax')).body().why).toBe('unread')
  })
})
