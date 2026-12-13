import type { Note } from '@tade/core/memory'
import type { Database } from './db.ts'

// Full-text search (design §5.2): one SQLite FTS5 index over pages, documents
// and notes, in `knowledge.db`. Derived and deletable: it is filled from what
// the stores hold, and a document put twice replaces itself.
//
// **A personal note is found by its owner and nobody else** (`owner`), and a
// retired note is found by nobody: what is told to an agent is what is
// searched.

export type DocKind = 'page' | 'document' | 'note'

export interface Doc {
  /** Stable: putting the same key again replaces it. */
  key: string
  kind: DocKind
  title: string
  body: string
  /** Where it is from, as a citation or a url. */
  source: string
  /** The user it belongs to, for a personal note; null for what everybody who may search may read. */
  owner?: string | null
  /** When it was last edited where it came from, in ms, for a document copied from elsewhere. */
  edited?: number | null
  /** Where a person opens it, for a document copied from elsewhere. */
  url?: string | null
  /** What of it could not be read, said rather than dropped. */
  partial?: string | null
}

export interface Hit {
  key: string
  kind: DocKind
  title: string
  source: string
  /** A passage with the matched words in `[` `]`. */
  snippet: string
  /** Lower is better (FTS5's bm25). */
  rank: number
  /**
   * When this copy was put in the index, in ms: for a document copied from
   * elsewhere, when it was **fetched**, which every answer citing it says —
   * a copy is only as fresh as its fetch (design §18, Notion's missed webhooks).
   */
  fetched: number
  /** When it was last edited where it came from, in ms; null where that is not a thing it has. */
  edited: number | null
  url: string | null
}

/** Puts a document in the index, replacing the one under its key. */
export function putDoc(db: Database, doc: Doc, now: number): void {
  const put = db.transaction(() => {
    db.prepare('DELETE FROM docs_fts WHERE key = ?').run(doc.key)
    db.prepare(
      `INSERT OR REPLACE INTO docs (key, kind, title, source, owner, at, edited, url, partial)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      doc.key,
      doc.kind,
      doc.title,
      doc.source,
      doc.owner ?? null,
      now,
      doc.edited ?? null,
      doc.url ?? null,
      doc.partial ?? null,
    )
    db.prepare('INSERT INTO docs_fts (title, body, key) VALUES (?, ?, ?)').run(
      doc.title,
      doc.body,
      doc.key,
    )
  })
  put()
}

/** Takes a document out; whether there was one. */
export function removeDoc(db: Database, key: string): boolean {
  let had = false
  const drop = db.transaction(() => {
    db.prepare('DELETE FROM docs_fts WHERE key = ?').run(key)
    had = db.prepare('DELETE FROM docs WHERE key = ?').run(key).changes > 0
  })
  drop()
  return had
}

/** Takes out every document of a kind whose key is not among `keep`: the index follows its source. */
export function pruneDocs(db: Database, kind: DocKind, keep: ReadonlySet<string>): number {
  const rows = db.prepare('SELECT key FROM docs WHERE kind = ?').all(kind) as { key: string }[]
  let removed = 0
  for (const row of rows) if (!keep.has(row.key) && removeDoc(db, row.key)) removed++
  return removed
}

/**
 * What a person typed, as an FTS5 query that cannot be a syntax error: every
 * word quoted and all of them required, the last one a prefix, so a half-typed
 * word still finds. Null where there is no word to look for.
 */
export function toQuery(text: string): string | null {
  const words = text.match(/[\p{L}\p{N}_]+/gu) ?? []
  if (words.length === 0) return null
  return words.map((word, i) => (i === words.length - 1 ? `"${word}"*` : `"${word}"`)).join(' ')
}

export interface SearchOptions {
  kinds?: readonly DocKind[]
  /** Who is asking: their personal notes are found, other people's are not. */
  as?: string
  limit?: number
}

export function search(db: Database, text: string, opts: SearchOptions = {}): Hit[] {
  const query = toQuery(text)
  if (query === null) return []
  const kinds = opts.kinds ?? ['page', 'document', 'note']
  const marks = kinds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `SELECT d.key AS key, d.kind AS kind, d.title AS title, d.source AS source,
              d.at AS fetched, d.edited AS edited, d.url AS url,
              snippet(docs_fts, 1, '[', ']', '…', 24) AS snippet, bm25(docs_fts, 4.0, 1.0) AS rank
         FROM docs_fts JOIN docs d ON d.key = docs_fts.key
        WHERE docs_fts MATCH ? AND d.kind IN (${marks}) AND (d.owner IS NULL OR d.owner = ?)
        ORDER BY rank LIMIT ?`,
    )
    .all(query, ...kinds, opts.as ?? '', opts.limit ?? 20) as Hit[]
  return rows
}

/** A note's key: where and when it was said, and who by — never its words, which are never the identity. */
export function noteKey(note: Pick<Note, 'scope' | 'at' | 'by'>, owner?: string): string {
  return `note:${owner ? `u:${owner}` : 'shared'}:${note.scope ?? '*'}:${note.at}:${note.by}`
}

/**
 * Brings the index's notes in line with `notes`: each live note put, each
 * retired or gone one taken out. `owner` is a personal file's user.
 */
export function indexNotes(
  db: Database,
  notes: readonly Note[],
  now: number,
  owner?: string,
): { put: number; removed: number } {
  const keep = new Set<string>()
  let put = 0
  for (const note of notes) {
    if (note.retired) continue
    const key = noteKey(note, owner)
    keep.add(key)
    putDoc(
      db,
      {
        key,
        kind: 'note',
        title: note.summary ?? (note.scope ? `Note on ${note.scope}` : 'Note'),
        body: note.text,
        source: `note:${note.at}`,
        owner: owner ?? null,
      },
      now,
    )
    put++
  }
  const prefix = `note:${owner ? `u:${owner}` : 'shared'}:`
  const existing = db
    .prepare('SELECT key FROM docs WHERE kind = ? AND substr(key, 1, ?) = ?')
    .all('note', prefix.length, prefix) as { key: string }[]
  let removed = 0
  for (const row of existing) if (!keep.has(row.key) && removeDoc(db, row.key)) removed++
  return { put, removed }
}
