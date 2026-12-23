import { createRequire } from 'node:module'
import {
  checkSaid,
  checkSaidLimit,
  hitOf,
  queryTokens,
  type SaidBatch,
  type SaidCapabilities,
  SaidClosedError,
  type SaidEntry,
  type SaidForget,
  type SaidHit,
  type SaidIndex,
  type SaidQuery,
  type SaidRead,
} from '@tade/journal-index-core'

// What was said, in SQLite: one table of entries and an FTS5 index over their
// text (`said_words`), whose content is that table, so each text is held once.
//
// **The tokenizer is `unicode61` with diacritics kept**, which splits on what
// is not a letter or a digit and folds case — the port's `saidTokens`. A word
// looked for is a phrase of its words with the last one a prefix
// (`"refresh tok"*`), so `refresh-tok` finds `refresh-token` and `fresh` does
// not find `refresh`, as the scripted index and the suite say.
//
// **Newest first is a sort of what matched**, never a walk of every row: a
// match is found through the full-text index and only those rows are ordered.
// A word found in a large share of everything ("the") sorts that share, which
// is what somebody typing one short common word asks for.
//
// **WAL, `synchronous = NORMAL`**, as the journal's index: what is lost with the
// power is read again from the conversation's own record.

const require = createRequire(import.meta.url)

interface Statement {
  run(...params: unknown[]): { changes: number }
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}
interface Database {
  exec(sql: string): void
  prepare(sql: string): Statement
  pragma(sql: string, opts?: { simple: boolean }): unknown
  transaction<T extends (...args: never[]) => unknown>(fn: T): T
  close(): void
}

/** What the tables look like; a database written in another shape is emptied and read again. */
const SHAPE = 1

const TABLES = `
CREATE TABLE IF NOT EXISTS said (
  id INTEGER PRIMARY KEY,
  conversation TEXT NOT NULL,
  n INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  author TEXT,
  for_ TEXT,
  project TEXT,
  task TEXT,
  text TEXT NOT NULL,
  UNIQUE (conversation, n)
);
CREATE INDEX IF NOT EXISTS said_author ON said(author);
CREATE INDEX IF NOT EXISTS said_project ON said(project);
CREATE VIRTUAL TABLE IF NOT EXISTS said_words USING fts5(
  text, content = 'said', content_rowid = 'id', tokenize = 'unicode61 remove_diacritics 0'
);
CREATE TRIGGER IF NOT EXISTS said_in AFTER INSERT ON said BEGIN
  INSERT INTO said_words (rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS said_out AFTER DELETE ON said BEGIN
  INSERT INTO said_words (said_words, rowid, text) VALUES ('delete', old.id, old.text);
END;
CREATE TABLE IF NOT EXISTS read_through (
  conversation TEXT PRIMARY KEY,
  record TEXT NOT NULL,
  through INTEGER NOT NULL
) WITHOUT ROWID;
`

const DROP = `
DROP TRIGGER IF EXISTS said_in;
DROP TRIGGER IF EXISTS said_out;
DROP TABLE IF EXISTS said_words;
DROP TABLE IF EXISTS said;
DROP TABLE IF EXISTS read_through;
`

const COLUMNS = 's.conversation, s.n, s.at, s.kind, s.author, s.for_, s.project, s.task, s.text'

interface Stored extends Omit<SaidEntry, 'for'> {
  for_: string | null
}

const CAPABILITIES: SaidCapabilities = {
  durable: true,
  shared: false,
  why: {
    shared:
      'it is one SQLite file on one machine, so one process holds it; a second needs an index both can reach',
  },
}

/** The words looked for as an FTS5 query: each a quoted phrase, the last word a prefix. Null for none. */
export function ftsQuery(words: readonly string[]): string | null {
  const phrases = queryTokens(words).map((tokens) => `"${tokens.join(' ')}"*`)
  return phrases.length === 0 ? null : phrases.join(' AND ')
}

export interface SqliteSaidOptions {
  /** The database file: `said.db` in Tade's home. */
  path: string
}

/**
 * Open the index of what was said at a path, made if it is not there. A
 * database another shape wrote is emptied; one that will not open as a
 * database is the caller's to delete and open again: this throws rather than
 * guessing.
 */
export function openSqliteSaidIndex(opts: SqliteSaidOptions): SaidIndex {
  const Ctor = require('better-sqlite3') as new (path: string) => Database
  const db = new Ctor(opts.path)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    const shape = db.pragma('user_version', { simple: true }) as number
    if (shape !== 0 && shape !== SHAPE) db.exec(DROP)
    db.exec(TABLES)
    db.pragma(`user_version = ${SHAPE}`)
  } catch (cause) {
    db.close()
    throw cause
  }
  return new SqliteSaidIndex(db)
}

class SqliteSaidIndex implements SaidIndex {
  readonly name = 'sqlite'
  readonly capabilities = CAPABILITIES
  private readonly db: Database
  private readonly statements = new Map<string, Statement>()
  private readonly putAll: (batch: SaidBatch) => void
  private closed = false

  constructor(db: Database) {
    this.db = db
    this.putAll = db.transaction((batch: SaidBatch) => {
      const held = this.statement('SELECT record FROM read_through WHERE conversation = ?').get(
        batch.conversation,
      ) as { record: string } | undefined
      if (held && held.record !== batch.record) {
        this.statement('DELETE FROM said WHERE conversation = ?').run(batch.conversation)
      }
      // Deleted and put again rather than replaced: a replace would not run the trigger
      // that takes the old text out of the full-text index.
      const out = this.statement('DELETE FROM said WHERE conversation = ? AND n = ?')
      const into = this.statement(
        'INSERT INTO said (conversation, n, at, kind, author, for_, project, task, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      for (const one of batch.entries) {
        out.run(one.conversation, one.n)
        into.run(
          one.conversation,
          one.n,
          one.at,
          one.kind,
          one.author,
          one.for,
          one.project,
          one.task,
          one.text,
        )
      }
      this.statement(
        'INSERT OR REPLACE INTO read_through (conversation, record, through) VALUES (?, ?, ?)',
      ).run(batch.conversation, batch.record, batch.through)
    })
  }

  /** One prepared statement per shape of query, kept: preparing is most of a small read's cost. */
  private statement(sql: string): Statement {
    let found = this.statements.get(sql)
    if (!found) {
      found = this.db.prepare(sql)
      this.statements.set(sql, found)
    }
    return found
  }

  private open(): void {
    if (this.closed) throw new SaidClosedError(this.name)
  }

  async put(batch: SaidBatch): Promise<void> {
    this.open()
    this.putAll(checkSaid(batch))
  }

  async read(conversation: string): Promise<SaidRead | null> {
    this.open()
    const held = this.statement(
      'SELECT record, through FROM read_through WHERE conversation = ?',
    ).get(conversation) as SaidRead | undefined
    return held ?? null
  }

  async search(query: SaidQuery): Promise<SaidHit[]> {
    this.open()
    checkSaidLimit(query.limit)
    const match = ftsQuery(query.words)
    if (match === null) return []
    const sql = ['said_words MATCH ?']
    const params: unknown[] = [match]
    const within = (column: string, values: readonly string[]) => {
      sql.push(`${column} IN (${values.map(() => '?').join(', ') || 'NULL'})`)
      params.push(...values)
    }
    if (query.seen) {
      const { person, projects } = query.seen
      sql.push(
        `(s.project IN (${projects.map(() => '?').join(', ') || 'NULL'}) OR (s.project IS NULL AND s.for_ = ?))`,
      )
      params.push(...projects, person)
    }
    if (query.conversations) within('s.conversation', query.conversations)
    if (query.projects) within('s.project', query.projects)
    if (query.before) {
      const { at, conversation, n } = query.before
      sql.push(
        '(s.at < ? OR (s.at = ? AND (s.conversation < ? OR (s.conversation = ? AND s.n < ?))))',
      )
      params.push(at, at, conversation, conversation, n)
    }
    const text = `SELECT ${COLUMNS} FROM said_words JOIN said s ON s.id = said_words.rowid WHERE ${sql.join(' AND ')} ORDER BY s.at DESC, s.conversation DESC, s.n DESC LIMIT ?`
    const found = this.statement(text).all(...params, query.limit) as Stored[]
    return found.map(({ for_, ...rest }) => hitOf({ ...rest, for: for_ }, query.words))
  }

  async projects(): Promise<string[]> {
    this.open()
    const found = this.statement(
      'SELECT DISTINCT project FROM said WHERE project IS NOT NULL ORDER BY project',
    ).all() as { project: string }[]
    return found.map((one) => one.project)
  }

  async forget(scope: SaidForget): Promise<void> {
    this.open()
    if (scope === 'everything') {
      this.db.exec('DELETE FROM said; DELETE FROM read_through;')
    } else if ('conversation' in scope) {
      this.db.transaction(() => {
        this.statement('DELETE FROM said WHERE conversation = ?').run(scope.conversation)
        this.statement('DELETE FROM read_through WHERE conversation = ?').run(scope.conversation)
      })()
    } else this.statement('DELETE FROM said WHERE author = ?').run(scope.author)
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.statements.clear()
    this.db.close()
  }
}
