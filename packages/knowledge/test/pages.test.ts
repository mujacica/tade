import { note } from '@tade/core/memory'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { openKnowledgeDb } from '../src/db.ts'
import { edgesAcross, indexCommit } from '../src/graph.ts'
import { Mirror } from '../src/mirror.ts'
import {
  buildPage,
  formatSource,
  integrationFacts,
  pagePath,
  parsePage,
  parseSource,
  plainWriter,
  renderPage,
  repositoryFacts,
  staleSources,
} from '../src/pages.ts'
import { indexNotes, pruneDocs, putDoc, search, toQuery } from '../src/search.ts'

const open: Array<{ close(): void }> = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

describe('citations', () => {
  it('round-trips a line of code at a commit and a document at the time it was edited', () => {
    for (const text of [
      'acme/ledger@0123abc:src/server.ts#10-20',
      'acme/ledger@0123abc:src/server.ts#10',
      'acme/ledger@0123abc:README.md',
      'notion:page-1@2026-12-01T10:00:00Z',
    ]) {
      const source = parseSource(text)
      expect(source).not.toBeNull()
      expect(formatSource(source as NonNullable<typeof source>)).toBe(text)
    }
    expect(parseSource('just words')).toBeNull()
  })
})

describe('a page', () => {
  it('is written with front matter naming its sources, and reads back the same', async () => {
    const page = await buildPage(
      {
        kind: 'integration',
        title: 'payments and ledger',
        repos: ['acme/payments', 'acme/ledger'],
        facts: [
          {
            text: 'route /x',
            source: { type: 'git', repo: 'acme/ledger', sha: 'abc1234', path: 'a.ts', from: 3 },
          },
          {
            text: 'again',
            source: { type: 'git', repo: 'acme/ledger', sha: 'abc1234', path: 'a.ts', from: 3 },
          },
        ],
        told: [
          note('payments talks to ledger over the internal queue, not HTTP', 'acme', 'cli', 0),
        ],
      },
      plainWriter,
      Date.UTC(2026, 11, 1),
    )
    expect(page.sources).toHaveLength(1)
    const text = renderPage(page)
    expect(text.startsWith('---\n')).toBe(true)
    expect(text).toContain('acme/ledger@abc1234:a.ts#3')
    // What people told is in the page, verbatim, under its own heading.
    expect(text).toContain('## Told')
    expect(text).toContain('payments talks to ledger over the internal queue, not HTTP')
    const read = parsePage(text)
    expect(read).toMatchObject({
      ok: true,
      page: {
        title: 'payments and ledger',
        kind: 'integration',
        generated: '2026-12-01T00:00:00.000Z',
      },
    })
  })

  it('names a page whose front matter will not read, and never reads it with a field missing', () => {
    expect(parsePage('no front matter')).toMatchObject({ ok: false })
    expect(parsePage('---\ntitle: x\n---\nbody')).toMatchObject({
      ok: false,
      why: expect.stringMatching(/kind/),
    })
    expect(
      parsePage('---\ntitle: x\nkind: module\nrepos: []\nsources: [nonsense]\n---\n'),
    ).toMatchObject({
      ok: false,
      why: expect.stringMatching(/not a citation/),
    })
    expect(parsePage('---\n: : :\n---\n')).toMatchObject({ ok: false })
  })

  it('has a path under its project', () => {
    expect(pagePath('Acme Shop', 'repository', 'acme/ledger')).toBe(
      'knowledge/acme-shop/acme-ledger.md',
    )
    expect(pagePath('acme', 'integration', 'a+b')).toBe('knowledge/acme/integration-a-b.md')
  })

  it('is stale when a file it cites changed, and when it could not be checked', async () => {
    const page = await buildPage(
      {
        kind: 'repository',
        title: 't',
        repos: ['a/a'],
        facts: [
          { text: 'x', source: { type: 'git', repo: 'a/a', sha: 'old1234', path: 'one.ts' } },
          { text: 'y', source: { type: 'git', repo: 'a/a', sha: 'old1234', path: 'two.ts' } },
          { text: 'z', source: { type: 'doc', system: 'notion', id: 'p', edited: 'e' } },
        ],
        told: [],
      },
      plainWriter,
      0,
    )
    const heads = new Map([['a/a', 'new5678']])
    const stale = await staleSources(page, heads, async () => new Set(['two.ts']))
    expect(stale.map(formatSource)).toEqual(['a/a@old1234:two.ts'])
    expect(
      await staleSources(page, new Map([['a/a', 'old1234']]), async () => new Set(['two.ts'])),
    ).toEqual([])
    expect(await staleSources(page, heads, async () => null)).toHaveLength(2)
    expect(await staleSources(page, new Map(), async () => new Set())).toEqual([])
  })

  it('cites what the graph read, on both sides of an integration', async () => {
    const root = tmp()
    const ledger = mkrepo()
    ledger.commit('l', {
      'package.json': '{"name":"@acme/ledger"}\n',
      'src/s.ts': "export class Ledger {}\napp.get('/ledger/entries', h)\n",
    })
    const payments = mkrepo()
    payments.commit('p', {
      'package.json': '{"name":"p","private":true,"dependencies":{"@acme/ledger":"1"}}\n',
    })
    const db = openKnowledgeDb(':memory:')
    open.push(db)
    const l = await Mirror.ensure(root, 'acme/ledger', ledger.root)
    const p = await Mirror.ensure(root, 'acme/payments', payments.root)
    await indexCommit(db, l, ledger.head(), { now: 1 })
    await indexCommit(db, p, payments.head(), { now: 1 })
    const edges = edgesAcross(
      db,
      new Map([
        ['acme/ledger', ledger.head()],
        ['acme/payments', payments.head()],
      ]),
    )
    const facts = repositoryFacts(db, 'acme/ledger', ledger.head(), edges)
    expect(facts.map((f) => f.text)).toContain('class `Ledger` in `src/s.ts`')
    expect(facts.some((f) => f.text.includes('is used by acme/payments'))).toBe(true)
    const both = integrationFacts(edges, 'acme/payments', 'acme/ledger')
    expect(both.map((f) => ('repo' in f.source ? f.source.repo : ''))).toEqual([
      'acme/payments',
      'acme/ledger',
    ])
    expect(integrationFacts(edges, 'acme/payments', 'acme/other')).toEqual([])
  })
})

describe('full-text search', () => {
  function index() {
    const db = openKnowledgeDb(':memory:')
    open.push(db)
    return db
  }

  it('finds a page by a word in it, a half-typed word, and the title above the body', () => {
    const db = index()
    putDoc(
      db,
      {
        key: 'p:1',
        kind: 'page',
        title: 'Ledger entries',
        body: 'Entries are posted to the ledger nightly.',
        source: 'acme/ledger@abc:a.md',
      },
      1,
    )
    putDoc(
      db,
      {
        key: 'p:2',
        kind: 'page',
        title: 'Payments',
        body: 'Refunds go through the ledger.',
        source: 's',
      },
      1,
    )
    expect(search(db, 'nightly').map((h) => h.key)).toEqual(['p:1'])
    expect(search(db, 'refun').map((h) => h.key)).toEqual(['p:2'])
    expect(search(db, 'ledger').map((h) => h.key)[0]).toBe('p:1')
    expect(search(db, 'post')[0]?.snippet).toMatch(/\[post/)
  })

  it('cannot be made to fail by what is typed, and answers nothing for no words', () => {
    const db = index()
    putDoc(db, { key: 'a', kind: 'page', title: 't', body: 'say hello', source: 's' }, 1)
    for (const text of ['"', 'hello AND', 'NEAR(', '*', "x' OR '1'='1", 'a:b', '()']) {
      expect(() => search(db, text)).not.toThrow()
    }
    expect(search(db, '   ')).toEqual([])
    expect(toQuery('a-b "c"')).toBe('"a" "b" "c"*')
  })

  it('replaces a document put twice, and filters by kind', () => {
    const db = index()
    putDoc(db, { key: 'k', kind: 'page', title: 't', body: 'first words', source: 's' }, 1)
    putDoc(db, { key: 'k', kind: 'page', title: 't', body: 'second words', source: 's' }, 2)
    putDoc(
      db,
      { key: 'd', kind: 'document', title: 'doc', body: 'second doc', source: 'notion:x@y' },
      2,
    )
    expect(search(db, 'first')).toEqual([])
    expect(
      search(db, 'second')
        .map((h) => h.key)
        .sort(),
    ).toEqual(['d', 'k'])
    expect(search(db, 'second', { kinds: ['document'] }).map((h) => h.key)).toEqual(['d'])
    expect(pruneDocs(db, 'page', new Set())).toBe(1)
    expect(search(db, 'second').map((h) => h.key)).toEqual(['d'])
  })

  it('finds a personal note for its owner alone, and never a retired one', () => {
    const db = index()
    const shared = note('the ledger is the source of truth', null, 'cli', 1)
    const mine = note('my ledger shortcut', null, 'cli', 2)
    const gone = note('old ledger fact', null, 'cli', 3)
    // A retired note is removed from the notes (`memory.jsonl` folds `retire`
    // as a removal), so the index is only ever handed the ones that stand.
    expect(indexNotes(db, [shared, gone], 4)).toEqual({ put: 2, removed: 0 })
    expect(indexNotes(db, [shared], 5)).toEqual({ put: 1, removed: 1 })
    indexNotes(db, [mine], 5, 'u_amir')
    expect(search(db, 'ledger', { as: 'u_amir' })).toHaveLength(2)
    expect(search(db, 'ledger', { as: 'u_other' })).toHaveLength(1)
    expect(search(db, 'ledger')).toHaveLength(1)
    expect(search(db, 'old')).toEqual([])
    // Retiring one takes it out of the index on the next pass.
    expect(indexNotes(db, [], 6)).toEqual({ put: 0, removed: 1 })
    expect(search(db, 'truth')).toEqual([])
    expect(search(db, 'shortcut', { as: 'u_amir' })).toHaveLength(1)
  })
})
