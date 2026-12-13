import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { openKnowledgeDb } from '../src/db.ts'
import {
  edgesAcross,
  findSymbols,
  forgetCommits,
  indexCommit,
  latestIndexed,
  neighbours,
} from '../src/graph.ts'
import { FetchSchedule, Mirror } from '../src/mirror.ts'

const open: Array<{ close(): void }> = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

function world() {
  const root = tmp('tade-mirrors-')
  const ledger = mkrepo()
  ledger.commit('ledger', {
    'package.json': '{"name":"@acme/ledger","version":"1.0.0"}\n',
    'src/server.ts':
      "export function listEntries() {}\napp.get('/ledger/entries/:id', listEntries)\nprocess.env.LEDGER_URL\n",
    'db/001.sql': 'CREATE TABLE entries (id int);\n',
  })
  const payments = mkrepo()
  payments.commit('payments', {
    'package.json': '{"name":"payments","private":true,"dependencies":{"@acme/ledger":"1"}}\n',
    'src/pay.ts':
      'export class Payer {}\nconst r = await fetch(`http://ledger/ledger/entries/' +
      '$' +
      "{id}`)\nprocess.env.LEDGER_URL\nconst q = 'select * from entries where 1'\n",
  })
  const db = openKnowledgeDb(':memory:')
  open.push(db)
  return { root, ledger, payments, db }
}

describe('mirrors', () => {
  it('mirrors a repository, and follows it when it moves', async () => {
    const { root, ledger } = world()
    const mirror = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    expect(await mirror.head()).toBe(ledger.head())
    const next = ledger.commit('more', { 'src/more.ts': 'export const x = 1\n' })
    const fetched = await mirror.fetch()
    expect(fetched).toEqual({ before: expect.any(String), after: next })
    expect(await mirror.diff(fetched.before as string, next)).toEqual({
      added: ['src/more.ts'],
      modified: [],
      deleted: [],
    })
    expect(await mirror.show(next, 'src/more.ts')).toBe('export const x = 1\n')
    expect(await mirror.show(next, 'nope.ts')).toBeNull()
    // Asking again with the same address is the same mirror, not a second clone.
    expect((await Mirror.ensure(root, 'acme/ledger', ledger.root)).dir).toBe(mirror.dir)
  })

  it('refuses a name that is not a repository and an address git would take for an option', async () => {
    const root = tmp()
    await expect(Mirror.ensure(root, '../escape', '/x')).rejects.toThrow(/not a repository name/)
    await expect(Mirror.ensure(root, 'acme/x', '--upload-pack=touch /tmp/x')).rejects.toThrow(
      /not a url/,
    )
  })

  it('says why a fetch failed instead of saying nothing was new', async () => {
    const { root, ledger } = world()
    const mirror = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    await mirror.fetch()
    const gone = Mirror.open(root, 'acme/missing')
    await expect(gone.fetch()).rejects.toThrow()
  })

  it('is due on a push and every ten minutes, and not otherwise', () => {
    const schedule = new FetchSchedule()
    const repos = ['a/a', 'b/b']
    expect(schedule.due(repos, 0)).toEqual(repos)
    schedule.fetched('a/a', 0)
    schedule.fetched('b/b', 0)
    expect(schedule.due(repos, 599_999)).toEqual([])
    schedule.push('b/b')
    expect(schedule.due(repos, 1_000)).toEqual(['b/b'])
    expect(schedule.due(repos, 600_000)).toEqual(['a/a', 'b/b'])
    schedule.fetched('b/b', 600_000)
    expect(schedule.due(repos, 600_001)).toEqual(['a/a'])
  })
})

describe('the graph', () => {
  it('draws the edges across repositories, each cited on both sides', async () => {
    const { root, ledger, payments, db } = world()
    const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    const p = await Mirror.ensure(root, 'acme/payments', payments.root)
    const lsha = ledger.head()
    const psha = payments.head()
    await indexCommit(db, l, lsha, { now: 1 })
    await indexCommit(db, p, psha, { now: 2 })
    const edges = edgesAcross(
      db,
      new Map([
        ['acme/ledger', lsha],
        ['acme/payments', psha],
      ]),
    )
    const pairs = edges.map((e) => `${e.kind} ${e.what}: ${e.from} ${e.how} ${e.to}`)
    expect(pairs).toEqual([
      'env LEDGER_URL: acme/ledger shares acme/payments',
      'package npm:@acme/ledger: acme/payments uses acme/ledger',
      'route /ledger/entries/*: acme/payments uses acme/ledger',
      'table entries: acme/payments uses acme/ledger',
    ])
    const route = edges.find((e) => e.kind === 'route')
    expect(route).toMatchObject({
      fromAt: `acme/payments@${psha}:src/pay.ts#2`,
      toAt: `acme/ledger@${lsha}:src/server.ts#2`,
    })
    expect(neighbours(edges, 'acme/payments').get('acme/ledger')).toHaveLength(4)
  })

  it('draws no edge inside one repository, nor from a repository that is not among the heads', async () => {
    const { root, ledger, db } = world()
    const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    await indexCommit(db, l, ledger.head(), { now: 1 })
    expect(edgesAcross(db, new Map([['acme/ledger', ledger.head()]]))).toEqual([])
    expect(edgesAcross(db, new Map())).toEqual([])
  })

  it('indexes a push by reading only what changed, and carries the rest over', async () => {
    const { root, ledger, db } = world()
    const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    const first = await indexCommit(db, l, ledger.head(), { now: 1 })
    expect(first).toMatchObject({ read: 4, kept: 0, from: null })
    expect(await indexCommit(db, l, ledger.head(), { now: 2 })).toMatchObject({ read: 0 })

    const next = ledger.commit('edit', { 'src/server.ts': 'export function renamed() {}\n' })
    await l.fetch()
    const again = await indexCommit(db, l, next, { now: 3 })
    expect(again).toMatchObject({ read: 1, from: first.sha })
    expect(again.kept).toBe(3)
    expect(latestIndexed(db, 'acme/ledger')).toBe(next)
    const heads = new Map([['acme/ledger', next]])
    expect(findSymbols(db, heads, 'renamed').map((s) => s.path)).toEqual(['src/server.ts'])
    expect(findSymbols(db, heads, 'listEntries')).toEqual([])
    expect(findSymbols(db, heads, 'ren*')).toHaveLength(1)
    // What was carried over is still there, and the old commit is still what it was.
    expect(edgesAcross(db, heads)).toEqual([])
    expect(findSymbols(db, new Map([['acme/ledger', first.sha]]), 'listEntries')).toHaveLength(1)
    expect(forgetCommits(db, 'acme/ledger', [next])).toBe(1)
    expect(findSymbols(db, new Map([['acme/ledger', first.sha]]), 'listEntries')).toEqual([])
  })

  it('reads the whole tree again where the commit it built on is gone', async () => {
    const { root, ledger, db } = world()
    const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    await indexCommit(db, l, ledger.head(), { now: 1 })
    const next = ledger.commit('more', { 'src/more.ts': 'export const x = 1\n' })
    await l.fetch()
    const result = await indexCommit(db, l, next, { now: 2, parent: '0'.repeat(40) })
    expect(result).toMatchObject({ from: null, kept: 0, read: 5 })
  })
})
