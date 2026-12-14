import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Database, latestIndexed, openKnowledgeDb, parsePage, search } from '@tade/knowledge'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { People } from '../src/home.ts'
import { KnowledgeKeeping, pageKey } from '../src/knowledge-keeping.ts'
import { ServerNotes } from '../src/notes.ts'

// Filling knowledge.db (design §5.2, §8.3): a mirror fetched on a push and on
// the clock, the graph indexed at the new head, and the pages written again
// where what they cite changed — against real repositories, never a mock.

const PEOPLE: People = { users: [{ id: 'u_1', role: 'owner' }] }
const MIN = 60_000

const open: Database[] = []
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

function world() {
  const home = tmp('tade-keeping-')
  mkdirSync(home, { recursive: true })
  const ledger = mkrepo()
  ledger.commit('ledger', {
    'package.json': '{"name":"@acme/ledger","version":"1.0.0"}\n',
    'src/server.ts':
      "export function listEntries() {}\napp.get('/ledger/entries/:id', listEntries)\n",
  })
  const payments = mkrepo()
  payments.commit('payments', {
    'package.json': '{"name":"payments","private":true,"dependencies":{"@acme/ledger":"1"}}\n',
    'src/pay.ts': 'export class Payer {}\n',
  })
  const db = openKnowledgeDb(join(home, 'knowledge.db'))
  open.push(db)
  const notes = new ServerNotes(home, () => PEOPLE)
  const keeping = new KnowledgeKeeping({ home, db: () => db, notes })
  const L = { project: 'ledger', repo: 'acme/ledger', url: ledger.root }
  const P = { project: 'payments', repo: 'acme/payments', url: payments.root }
  return { home, ledger, payments, db, notes, keeping, L, P }
}

describe('keeping the knowledge layer', () => {
  it("fetches from where the forge's credential reaches, asked only when a fetch is due", async () => {
    const w = world()
    let asked = 0
    const source = {
      ...w.L,
      // The checkout's own remote, which this machine's git could not reach.
      url: join(w.home, 'nowhere'),
      reach: async () => {
        asked++
        return { url: w.ledger.root, credential: { user: 'x-access-token', secret: 'ghs_x' } }
      },
    }
    const report = await w.keeping.keep(source, 0)
    expect(report).toMatchObject({ sha: w.ledger.head(), fetched: true })
    expect(asked).toBe(1)
    expect((await w.keeping.keep(source, 1)).fetched).toBe(false)
    expect(asked).toBe(1)
  })

  it('mirrors and indexes a repository, and writes its page into knowledge.git and the index', async () => {
    const w = world()
    const report = await w.keeping.keep(w.L, 0)
    expect(report).toMatchObject({ repo: 'acme/ledger', sha: w.ledger.head(), fetched: true })
    expect(report.written).toEqual(['knowledge/ledger/acme-ledger.md'])
    expect(latestIndexed(w.db, 'acme/ledger')).toBe(w.ledger.head())
    const pages = await w.keeping.pages()
    const page = parsePage((await pages.read('knowledge/ledger/acme-ledger.md')) ?? '')
    expect(page.ok && page.page.kind).toBe('repository')
    const hits = search(w.db, 'listEntries', { kinds: ['page'] })
    expect(hits.map((hit) => [hit.key, hit.source])).toEqual([
      [pageKey('knowledge/ledger/acme-ledger.md'), `acme/ledger@${w.ledger.head()}:.`],
    ])
  })

  it("puts the repository's own docs in the index on a push, cited at its head", async () => {
    const w = world()
    w.ledger.commit('adr', { 'docs/adr/0001-entries.md': '# Entries\nEntries are immutable.\n' })
    const report = await w.keeping.keep(w.L, 0)
    expect(report.documents).toMatchObject({ put: 2, removed: 0 })
    expect(search(w.db, 'immutable', { kinds: ['document'] }).map((hit) => hit.source)).toEqual([
      `acme/ledger@${w.ledger.head()}:docs/adr/0001-entries.md`,
    ])
    w.ledger.git('rm', '-q', 'docs/adr/0001-entries.md')
    w.ledger.commit('gone')
    w.keeping.pushed('acme/ledger')
    const next = await w.keeping.keep(w.L, 1)
    expect(next.documents).toMatchObject({ removed: 1 })
    expect(search(w.db, 'immutable', { kinds: ['document'] })).toEqual([])
  })

  it('writes the page of an integration once both sides are indexed', async () => {
    const w = world()
    await w.keeping.keep(w.L, 0)
    const report = await w.keeping.keep(w.P, 0)
    expect(report.written).toEqual([
      'knowledge/payments/acme-payments.md',
      'knowledge/payments/integration-acme-ledger--acme-payments.md',
    ])
    const text = await (await w.keeping.pages()).read(
      'knowledge/payments/integration-acme-ledger--acme-payments.md',
    )
    expect(text).toContain('@acme/ledger')
  })

  it('fetches again only on a push or after ten minutes, and writes nothing whose sources did not change', async () => {
    const w = world()
    await w.keeping.keep(w.L, 0)
    const next = w.ledger.commit('readme', { 'README.md': 'Ledger.\n' })
    // Not due: what was indexed is what is read.
    expect(await w.keeping.keep(w.L, MIN)).toMatchObject({ fetched: false, written: [] })
    expect(latestIndexed(w.db, 'acme/ledger')).not.toBe(next)
    // A push makes it due at once; nothing a page cites changed, so no page is written.
    w.keeping.pushed('acme/ledger')
    const pushed = await w.keeping.keep(w.L, 2 * MIN)
    expect(pushed).toMatchObject({ fetched: true, sha: next, written: [], commit: null })
    // A cited file changed: the page is written again, in a commit of its own.
    const again = w.ledger.commit('more', {
      'src/server.ts':
        "export function listEntries() {}\nexport function addEntry() {}\napp.get('/ledger/entries/:id', listEntries)\n",
    })
    const later = await w.keeping.keep(w.L, 13 * MIN)
    expect(later).toMatchObject({ sha: again, written: ['knowledge/ledger/acme-ledger.md'] })
    expect(later.commit).toMatch(/^[0-9a-f]{40}$/)
  })

  it('hands a page its project’s notes, verbatim, and writes it again when one is told', async () => {
    const w = world()
    await w.keeping.keep(w.L, 0)
    w.notes.remember({
      by: 'u_1',
      kind: 'project',
      scope: 'ledger',
      text: 'Entries are never deleted.',
    })
    w.keeping.pushed('acme/ledger')
    const report = await w.keeping.keep(w.L, MIN)
    expect(report.written).toEqual(['knowledge/ledger/acme-ledger.md'])
    const text = await (await w.keeping.pages()).read('knowledge/ledger/acme-ledger.md')
    expect(text).toContain('Entries are never deleted.')
  })

  it('says why a mirror could not be fetched rather than finding nothing new', async () => {
    const w = world()
    await expect(
      w.keeping.keep({ project: 'gone', repo: 'acme/gone', url: join(w.home, 'nowhere') }, 0),
    ).rejects.toThrow()
    // And a look after it still runs: one failure does not stop the queue.
    expect((await w.keeping.keep(w.L, 0)).fetched).toBe(true)
  })
})
