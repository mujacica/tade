import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NotionDocuments } from '@tade/integrations-notion'
import { FAKE_NOTION, FakeNotion } from '@tade/integrations-notion/fake'
import { describe, expect, it } from 'vitest'
import { openKnowledgeDb } from '../src/db.ts'
import {
  copiesOf,
  copyOf,
  copySaid,
  docSource,
  fetchedSaid,
  markChanged,
  marked,
  oneLookAtATime,
  RECONCILE_EVERY_MS,
  reconciledAt,
  staleDocSources,
  syncDocuments,
  withKnowledgeDb,
} from '../src/documents.ts'
import { parseSource } from '../src/pages.ts'
import { search } from '../src/search.ts'

// Documents in the knowledge layer, against the fake Notion (never a real
// workspace): marks from deliveries, the 30-minute reconcile, and every copy
// keeping when it was fetched.

const MIN = 60_000

function world() {
  const notion = new FakeNotion()
  const source = new NotionDocuments({
    token: notion.token,
    base: FAKE_NOTION,
    fetch: notion.fetch,
    sleep: async () => {},
  })
  const db = openKnowledgeDb(':memory:')
  let now = Date.parse('2026-12-13T10:00:00Z')
  return {
    notion,
    source,
    db,
    now: () => now,
    later(ms: number) {
      now += ms
    },
  }
}

describe('documents', () => {
  it('fetches everything the first time, and finds it by its words with when it was fetched', async () => {
    const w = world()
    const id = w.notion.page('Ledger write path', 'payments POSTs /v2/entries to ledger')
    const table = w.notion.table('Services', { Name: 'title', Owner: 'people' }, 'Who owns what')
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report).toMatchObject({ reconciled: true, listed: 2, fetched: 2, removed: 0 })
    expect(report.failed).toEqual([])
    const [hit] = search(w.db, 'entries ledger', { kinds: ['document'] })
    expect(hit).toMatchObject({ key: `doc:notion:${id}`, title: 'Ledger write path' })
    expect(hit?.fetched).toBe(w.now())
    expect(hit?.url).toMatch(/^https:\/\/www\.notion\.so\//)
    expect(parseSource(hit?.source ?? '')).toMatchObject({ type: 'doc', system: 'notion', id })
    expect(copyOf(w.db, 'notion', `ds:${table}`)?.body).toContain('| Owner | people |')
    expect(reconciledAt(w.db, 'notion')).toBe(w.now())
  })

  it('between reconciles fetches only what a delivery marked', async () => {
    const w = world()
    const a = w.notion.page('A', 'first words')
    const b = w.notion.page('B', 'other words')
    await syncDocuments(w.db, w.source, { now: w.now })
    w.later(5 * MIN)
    w.notion.edit(a, 'second words')
    w.notion.edit(b, 'changed too, but nobody said')
    const asked = w.notion.asked.length
    markChanged(w.db, 'notion', [a], w.now())
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report).toMatchObject({ reconciled: false, fetched: 1 })
    // A page fetched is the page and its Markdown: no listing.
    expect(w.notion.asked.slice(asked)).toEqual([`GET /pages/${a}`, `GET /pages/${a}/markdown`])
    expect(copyOf(w.db, 'notion', a)?.body).toBe('second words')
    expect(copyOf(w.db, 'notion', a)?.fetched).toBe(w.now())
    expect(copyOf(w.db, 'notion', b)?.body).toBe('other words')
    expect(marked(w.db, 'notion')).toEqual([])
  })

  it('finds what no delivery said at the next reconcile, and only that', async () => {
    const w = world()
    const a = w.notion.page('A', 'first words')
    const b = w.notion.page('B', 'other words')
    await syncDocuments(w.db, w.source, { now: w.now })
    w.later(RECONCILE_EVERY_MS)
    w.notion.edit(b, 'changed, and the webhook was lost')
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report).toMatchObject({ reconciled: true, listed: 2, fetched: 1 })
    expect(copyOf(w.db, 'notion', b)?.body).toBe('changed, and the webhook was lost')
    // The one nobody changed keeps the moment it was fetched.
    expect(copyOf(w.db, 'notion', a)?.fetched).toBe(w.now() - RECONCILE_EVERY_MS)
  })

  it('fetches again a copy taken in the minute it was edited, since its edit time cannot tell', async () => {
    const close = world()
    const id = close.notion.page('A', 'words')
    // Fetched half a minute after the edit time Notion rounded down to the minute.
    const [listed] = await close.source.list()
    expect(listed?.id).toBe(id)
    const fetchedAt = () => (listed?.edited ?? 0) + 30_000
    await syncDocuments(close.db, close.source, { now: fetchedAt })
    expect(copyOf(close.db, 'notion', id)?.fetched).toBe(fetchedAt())
    const report = await syncDocuments(close.db, close.source, {
      now: () => fetchedAt() + RECONCILE_EVERY_MS,
    })
    expect(report.fetched).toBe(1)
    // Fetched long after its edit, it is not fetched again.
    const again = await syncDocuments(close.db, close.source, {
      now: () => fetchedAt() + 2 * RECONCILE_EVERY_MS,
    })
    expect(again.fetched).toBe(0)
  })

  it('takes a copy out only once the source says it is gone', async () => {
    const w = world()
    const a = w.notion.page('A', 'words to forget')
    const b = w.notion.page('B', 'kept')
    await syncDocuments(w.db, w.source, { now: w.now })
    w.notion.unshare(a)
    w.notion.trash(b)
    w.later(RECONCILE_EVERY_MS)
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report).toMatchObject({ reconciled: true, listed: 0, removed: 2 })
    expect(copiesOf(w.db, 'notion')).toEqual([])
    expect(search(w.db, 'forget')).toEqual([])
  })

  it('removes nothing when the listing could not be read, and lists again next time', async () => {
    const w = world()
    const a = w.notion.page('A', 'still here')
    await syncDocuments(w.db, w.source, { now: w.now })
    w.later(RECONCILE_EVERY_MS)
    w.notion.refuseNext('service_unavailable')
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report.reconciled).toBe(false)
    expect(report.unlisted).toMatch(/service_unavailable/)
    expect(copyOf(w.db, 'notion', a)?.body).toBe('still here')
    expect(reconciledAt(w.db, 'notion')).toBe(w.now() - RECONCILE_EVERY_MS)
    w.later(MIN)
    expect((await syncDocuments(w.db, w.source, { now: w.now })).reconciled).toBe(true)
  })

  it('keeps the old copy and its mark when a fetch fails, and says which', async () => {
    const w = world()
    const a = w.notion.page('A', 'old words')
    await syncDocuments(w.db, w.source, { now: w.now })
    const first = copyOf(w.db, 'notion', a)?.fetched
    w.later(MIN)
    w.notion.edit(a, 'new words')
    markChanged(w.db, 'notion', [a], w.now())
    w.notion.refuseNext('internal_server_error')
    const report = await syncDocuments(w.db, w.source, { now: w.now })
    expect(report.failed).toEqual([{ id: a, why: expect.stringMatching(/internal_server_error/) }])
    expect(copyOf(w.db, 'notion', a)).toMatchObject({ body: 'old words', fetched: first })
    expect(marked(w.db, 'notion')).toEqual([a])
    w.later(MIN)
    await syncDocuments(w.db, w.source, { now: w.now })
    expect(copyOf(w.db, 'notion', a)?.body).toBe('new words')
  })

  it('fetches at most what it may in one look, and leaves the rest marked', async () => {
    const w = world()
    for (const n of [1, 2, 3, 4, 5]) w.notion.page(`P${n}`, `words ${n}`)
    const report = await syncDocuments(w.db, w.source, { now: w.now, most: 2 })
    expect(report).toMatchObject({ fetched: 2, left: 3 })
    expect(marked(w.db, 'notion')).toHaveLength(3)
    w.later(MIN)
    expect(await syncDocuments(w.db, w.source, { now: w.now })).toMatchObject({
      reconciled: false,
      fetched: 3,
    })
    expect(copiesOf(w.db, 'notion')).toHaveLength(5)
  })

  it('says a page that cites a document is stale once the copy is newer', async () => {
    const w = world()
    const a = w.notion.page('A', 'v1')
    await syncDocuments(w.db, w.source, { now: w.now })
    const cited = parseSource(
      docSource('notion', { id: a, edited: copyOf(w.db, 'notion', a)?.edited ?? 0 }),
    )
    if (cited === null) throw new Error('a citation reads back')
    expect(staleDocSources(w.db, { sources: [cited] })).toEqual([])
    w.notion.edit(a, 'v2')
    markChanged(w.db, 'notion', [a], w.now())
    await syncDocuments(w.db, w.source, { now: w.now })
    expect(staleDocSources(w.db, { sources: [cited] })).toEqual([cited])
  })

  it('says when a copy was fetched in words', () => {
    const now = Date.parse('2026-12-13T10:00:00Z')
    expect(fetchedSaid(now - 10_000, now)).toBe('fetched just now')
    expect(fetchedSaid(now - 12 * MIN, now)).toBe('fetched 12 min ago')
    expect(fetchedSaid(now - 3 * 60 * MIN, now)).toBe('fetched 3 h ago')
    expect(fetchedSaid(Date.parse('2026-12-02T08:00:00Z'), now)).toBe('fetched 2 Dec')
    expect(fetchedSaid(Date.parse('2025-11-02T08:00:00Z'), now)).toBe('fetched 2 Nov 2025')
  })

  it('says a copy was edited where it came from, beside when it was fetched', () => {
    const now = Date.parse('2026-12-13T10:00:00Z')
    expect(copySaid({ fetched: now - 12 * MIN, edited: null }, now)).toBe('fetched 12 min ago')
    expect(
      copySaid({ fetched: now - 12 * MIN, edited: Date.parse('2026-12-01T09:30:45Z') }, now),
    ).toBe('fetched 12 min ago, edited 2026-12-01T09:30Z')
  })

  it('opens knowledge.db for one piece of work and closes it after, whichever way it ends', async () => {
    const home = mkdtempSync(join(tmpdir(), 'tade-knowledge-'))
    let held: { prepare(sql: string): unknown } | undefined
    expect(await withKnowledgeDb(home, (db) => copiesOf(db, 'notion').length)).toBe(0)
    await expect(
      withKnowledgeDb(home, (db) => {
        held = db
        throw new Error('the work failed')
      }),
    ).rejects.toThrow('the work failed')
    expect(() => held?.prepare('SELECT 1')).toThrow()
  })

  it('runs one look at a time per home, and a failed look does not stop the next', async () => {
    const oneAtATime = oneLookAtATime()
    const order: string[] = []
    let release = () => {}
    const first = oneAtATime('/home/a', async () => {
      order.push('first starts')
      await new Promise<void>((resolve) => {
        release = resolve
      })
      order.push('first ends')
      throw new Error('first failed')
    })
    const second = oneAtATime('/home/a', async () => {
      order.push('second')
      return 2
    })
    const elsewhere = await oneAtATime('/home/b', async () => {
      order.push('elsewhere')
      return 'b'
    })
    expect(elsewhere).toBe('b')
    expect(order).toEqual(['first starts', 'elsewhere'])
    release()
    await expect(first).rejects.toThrow('first failed')
    expect(await second).toBe(2)
    expect(order).toEqual(['first starts', 'elsewhere', 'first ends', 'second'])
  })
})
