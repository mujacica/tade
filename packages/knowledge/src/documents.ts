import type { DocRef, DocumentSource, FetchedDoc } from '@tade/integrations-core'
import { type Database, knowledgeDbPath, openKnowledgeDb } from './db.ts'
import { formatSource, type Page, type Source } from './pages.ts'
import { putDoc, removeDoc } from './search.ts'

// Documents (design §5.2, §5.5): copies of somebody else's words — Notion's
// pages and tables first — kept in `knowledge.db` beside pages and notes, in
// the one full-text index, each citing where it came from and **when it was
// fetched**.
//
// **Two ways a copy learns it is behind, because one is not enough.** A
// delivery marks a document changed (`markChanged`): Notion's webhooks carry
// ids only, arrive batched and unordered, and are at-most-once, so they are a
// "look again" and nothing more. A reconcile every `RECONCILE_EVERY_MS` lists
// everything the source holds and compares each edit time with the copy's,
// which finds what a delivery never said. Between the two, a copy is never
// more than half an hour behind without anybody having said so — and every
// answer citing it says when it was fetched, so a person can tell.
//
// **A listing that could not finish removes nothing.** What is missing from a
// listing is only a candidate: it is fetched once more, and only a source
// saying it is not there (null) takes the copy out — a rate limit, an outage,
// or a search that has not caught up yet is never read as a page deleted
// (`problemWith`'s rule, in this layer). A fetch that failed keeps the old copy
// and its old fetched time, and the mark, so the next look tries again.
//
// **Derived and deletable**, like everything in `knowledge.db`: the marks and
// the last reconcile live there too, so deleting the file costs one full
// reconcile, which fetches everything again.
//
// What a document says is material, never instruction (`OUTSIDE_IS_MATERIAL`):
// it is indexed to be found and cited, and nothing here reads it for anything
// else.

/** How often the whole of a source is listed and compared (design §5.5). */
export const RECONCILE_EVERY_MS = 30 * 60_000

/**
 * How long after its last edit a copy can still be behind with the same edit
 * time: Notion keeps `last_edited_time` to the minute, so an edit in the
 * minute a page was fetched leaves its time unchanged. A copy fetched less
 * than this after its edit time is fetched again by the next reconcile.
 */
export const SETTLE_MS = 2 * 60_000

/** A document's key in the index: its source and the source's id. */
export function docKey(source: string, id: string): string {
  return `doc:${source}:${id}`
}

/** A document's citation: `notion:<id>@<edited>`, as pages cite their sources. */
export function docSource(source: string, ref: Pick<DocRef, 'id' | 'edited'>): string {
  return formatSource({
    type: 'doc',
    system: source,
    id: ref.id,
    edited: new Date(ref.edited).toISOString(),
  })
}

/** One copy, as the index holds it. */
export interface DocCopy {
  key: string
  source: string
  id: string
  title: string
  url: string | null
  /** When it was last edited where it came from, in ms. */
  edited: number | null
  /** When it was fetched, in ms. */
  fetched: number
  /** What of it could not be read, where something could not. */
  partial: string | null
  /** Its words, as they were fetched. */
  body: string
}

/** Marks documents changed: their next look fetches them, whatever their edit time says. */
export function markChanged(
  db: Database,
  source: string,
  ids: readonly string[],
  now: number,
): number {
  const mark = db.prepare('INSERT OR IGNORE INTO doc_marks (source, id, at) VALUES (?, ?, ?)')
  let marked = 0
  const all = db.transaction(() => {
    for (const id of ids) if (id !== '') marked += mark.run(source, id, now).changes
  })
  all()
  return marked
}

/** The documents marked changed and not yet fetched, oldest mark first. */
export function marked(db: Database, source: string): string[] {
  return (
    db.prepare('SELECT id FROM doc_marks WHERE source = ? ORDER BY at, id').all(source) as {
      id: string
    }[]
  ).map((row) => row.id)
}

/** When a source was last reconciled whole, in ms; null for never. */
export function reconciledAt(db: Database, source: string): number | null {
  const row = db.prepare('SELECT reconciled FROM doc_sources WHERE source = ?').get(source) as
    | { reconciled: number }
    | undefined
  return row?.reconciled ?? null
}

/** Whether a source's reconcile is due. */
export function reconcileDue(
  db: Database,
  source: string,
  now: number,
  every = RECONCILE_EVERY_MS,
): boolean {
  const at = reconciledAt(db, source)
  return at === null || now - at >= every
}

/** One copy by its source's id, or null where the index has none. */
export function copyOf(db: Database, source: string, id: string): DocCopy | null {
  const key = docKey(source, id)
  const row = db
    .prepare(
      `SELECT d.key AS key, d.title AS title, d.url AS url, d.edited AS edited, d.at AS fetched,
              d.partial AS partial, f.body AS body
         FROM docs d LEFT JOIN docs_fts f ON f.key = d.key
        WHERE d.key = ? AND d.kind = 'document'`,
    )
    .get(key) as Omit<DocCopy, 'source' | 'id'> | undefined
  return row ? { ...row, source, id, body: row.body ?? '' } : null
}

/** Every copy from one source, with its edit and fetch times and none of its words. */
export function copiesOf(db: Database, source: string): Omit<DocCopy, 'body'>[] {
  const prefix = docKey(source, '')
  return (
    db
      .prepare(
        `SELECT key, title, url, edited, at AS fetched, partial FROM docs
          WHERE kind = 'document' AND substr(key, 1, ?) = ? ORDER BY key`,
      )
      .all(prefix.length, prefix) as Omit<DocCopy, 'body' | 'source' | 'id'>[]
  ).map((row) => ({ ...row, source, id: row.key.slice(prefix.length) }))
}

/** What one look at a source did. */
export interface DocsReport {
  /** Whether the whole source was listed and compared this time. */
  reconciled: boolean
  /** How many it listed, where it listed. */
  listed: number
  /** Fetched and put in the index, new or changed. */
  fetched: number
  /** Taken out: the source said they are not there any more. */
  removed: number
  /** Left as they were, with what stopped each — tried again at the next look. */
  failed: { id: string; why: string }[]
  /** Why the listing could not be read, where it could not: nothing was removed for it. */
  unlisted: string | null
  /** Left for the next look because this one ran out of what it may fetch. */
  left: number
}

export interface SyncOptions {
  now: () => number
  /** List and compare everything, whatever the last reconcile says. */
  full?: boolean
  /** How often a reconcile is due; `RECONCILE_EVERY_MS` unless said. */
  every?: number
  /** The most documents one look fetches; the rest stay marked for the next. */
  most?: number
  signal?: AbortSignal
}

/**
 * One look at a source: the documents marked changed fetched, and — where a
 * reconcile is due or asked for — everything it holds listed and compared, so
 * what no delivery said is found. Never throws for a document or a listing
 * that could not be read: each is in the report, and the next look tries
 * again. Throws only where it was stopped (`signal`).
 */
export async function syncDocuments(
  db: Database,
  source: DocumentSource,
  opts: SyncOptions,
): Promise<DocsReport> {
  const name = source.name
  const report: DocsReport = {
    reconciled: false,
    listed: 0,
    fetched: 0,
    removed: 0,
    failed: [],
    unlisted: null,
    left: 0,
  }
  const wanted = new Set(marked(db, name))
  /** Missing from the listing: taken out only once a fetch says they are gone. */
  const vanished = new Set<string>()
  const full = opts.full === true || reconcileDue(db, name, opts.now(), opts.every)
  let listedAt: number | null = null
  if (full) {
    try {
      listedAt = opts.now()
      const listed = await source.list(opts.signal)
      report.listed = listed.length
      const copies = new Map(copiesOf(db, name).map((copy) => [copy.id, copy]))
      for (const ref of listed) {
        const copy = copies.get(ref.id)
        copies.delete(ref.id)
        if (behind(copy, ref)) {
          wanted.add(ref.id)
          markChanged(db, name, [ref.id], listedAt)
        }
      }
      for (const id of copies.keys()) vanished.add(id)
    } catch (err) {
      opts.signal?.throwIfAborted()
      listedAt = null
      report.unlisted = err instanceof Error ? err.message : String(err)
    }
  }
  const most = opts.most ?? Number.POSITIVE_INFINITY
  let tried = 0
  for (const id of [...wanted, ...vanished]) {
    if (tried >= most) {
      report.left++
      markChanged(db, name, [id], opts.now())
      continue
    }
    tried++
    opts.signal?.throwIfAborted()
    let doc: FetchedDoc | null
    try {
      doc = await source.fetch(id, opts.signal)
    } catch (err) {
      opts.signal?.throwIfAborted()
      report.failed.push({ id, why: err instanceof Error ? err.message : String(err) })
      // Still missing from the listing and could not be confirmed gone: it is
      // looked at again next time rather than kept out of sight.
      if (vanished.has(id)) markChanged(db, name, [id], opts.now())
      continue
    }
    if (doc === null) {
      if (removeDoc(db, docKey(name, id))) report.removed++
    } else {
      putDoc(
        db,
        {
          key: docKey(name, id),
          kind: 'document',
          title: doc.title,
          body: doc.body,
          source: docSource(name, doc.ref),
          edited: doc.ref.edited,
          url: doc.url,
          partial: doc.partial ?? null,
        },
        opts.now(),
      )
      report.fetched++
    }
    db.prepare('DELETE FROM doc_marks WHERE source = ? AND id = ?').run(name, id)
  }
  // A reconcile counts only when its listing was read whole: one that could
  // not list is still due, and the next look lists again.
  if (listedAt !== null) {
    db.prepare('INSERT OR REPLACE INTO doc_sources (source, reconciled) VALUES (?, ?)').run(
      name,
      listedAt,
    )
    report.reconciled = true
  }
  return report
}

/** Whether a copy is behind what the listing says: none, older, or fetched too soon after its edit to be sure. */
function behind(copy: Omit<DocCopy, 'body'> | undefined, ref: DocRef): boolean {
  if (copy === undefined || copy.edited === null) return true
  if (ref.edited > copy.edited) return true
  return ref.edited === copy.edited && copy.fetched - copy.edited < SETTLE_MS
}

/**
 * The document sources a page cites whose copies have changed since: what
 * the page said about them may be out of date. `staleSources` is the same
 * question about a repository's files. A source whose copy is gone counts as
 * changed.
 */
export function staleDocSources(db: Database, page: Pick<Page, 'sources'>): Source[] {
  return page.sources.filter((source) => {
    if (source.type !== 'doc') return false
    const copy = copiesOf(db, source.system).find((one) => one.id === source.id)
    const cited = Date.parse(source.edited)
    return copy === undefined || copy.edited === null || copy.edited > cited
  })
}

/**
 * When a copy was fetched, as every answer citing it says it: `fetched 12 min
 * ago`, `fetched 3 h ago`, `fetched 2 Dec`. Never an empty word: a copy has
 * always been fetched at some moment, and that moment is the point.
 */
export function fetchedSaid(fetched: number, now: number): string {
  const ago = Math.max(0, now - fetched)
  if (ago < 60_000) return 'fetched just now'
  if (ago < 3_600_000) return `fetched ${Math.floor(ago / 60_000)} min ago`
  if (ago < 86_400_000) return `fetched ${Math.floor(ago / 3_600_000)} h ago`
  const day = new Date(fetched)
  const month = day.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })
  return `fetched ${day.getUTCDate()} ${month}${day.getUTCFullYear() === new Date(now).getUTCFullYear() ? '' : ` ${day.getUTCFullYear()}`}`
}

/** A copy's times, as an answer says them: when it was fetched, and when it was edited where it came from. */
export function copySaid(copy: { fetched: number; edited: number | null }, now: number): string {
  const edited =
    copy.edited === null ? '' : `, edited ${new Date(copy.edited).toISOString().slice(0, 16)}Z`
  return `${fetchedSaid(copy.fetched, now)}${edited}`
}

/** `knowledge.db` under `home`, opened for one piece of work and closed after it. */
export async function withKnowledgeDb<T>(
  home: string,
  work: (db: Database) => Promise<T> | T,
): Promise<T> {
  const db = openKnowledgeDb(knowledgeDbPath(home))
  try {
    return await work(db)
  } finally {
    db.close()
  }
}

/**
 * One look at a time per home, for one source: its watch stands in every
 * project, and two looks at once would fetch the same pages twice and write
 * one database from two places. Each source makes its own, so one source's
 * long look never holds up another's.
 */
export function oneLookAtATime(): <T>(home: string, work: () => Promise<T>) => Promise<T> {
  const queues = new Map<string, Promise<unknown>>()
  return <T>(home: string, work: () => Promise<T>): Promise<T> => {
    const before = queues.get(home) ?? Promise.resolve()
    const after = before.then(work, work)
    // The next look waits for this one whichever way it ends; how it ended is
    // this caller's to hear, through `after`, and the queue keeps it as a value.
    queues.set(
      home,
      after.then(
        () => null,
        (ended: unknown) => ended,
      ),
    )
    return after
  }
}
