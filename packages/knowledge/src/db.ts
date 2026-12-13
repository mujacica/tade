import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// `knowledge.db`: the graph and the full-text index in one SQLite file on the
// master (design §5.2). **Derived and deletable**, like the journal's index:
// everything in it is rebuilt from the mirrors, the pages and the notes, so a
// file written by another shape is emptied and filled again rather than read.

const require = createRequire(import.meta.url)

export interface Statement {
  run(...params: unknown[]): { changes: number }
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

export interface Database {
  exec(sql: string): void
  prepare(sql: string): Statement
  pragma(sql: string, opts?: { simple: boolean }): unknown
  transaction<T extends (...args: never[]) => unknown>(fn: T): T
  close(): void
}

/**
 * What the tables look like; a file of another shape is emptied. 2: a
 * document keeps when it was edited where it came from, its link and what of
 * it could not be read, and the document sources their marks and reconciles.
 */
export const SHAPE = 2

const TABLES = `
CREATE TABLE IF NOT EXISTS indexed (
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  parent TEXT,
  at INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  PRIMARY KEY (repo, sha)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS files (
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  path TEXT NOT NULL,
  lang TEXT,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (repo, sha, path)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS symbols (
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS symbols_at ON symbols (repo, sha, path);
CREATE INDEX IF NOT EXISTS symbols_name ON symbols (name);
CREATE TABLE IF NOT EXISTS imports (
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  path TEXT NOT NULL,
  spec TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS imports_at ON imports (repo, sha, path);
CREATE TABLE IF NOT EXISTS signals (
  repo TEXT NOT NULL,
  sha TEXT NOT NULL,
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  role TEXT NOT NULL,
  line INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS signals_at ON signals (repo, sha, path);
CREATE INDEX IF NOT EXISTS signals_key ON signals (kind, key);
CREATE TABLE IF NOT EXISTS docs (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  owner TEXT,
  at INTEGER NOT NULL,
  edited INTEGER,
  url TEXT,
  partial TEXT
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS docs_kind ON docs (kind, key);
CREATE TABLE IF NOT EXISTS doc_marks (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (source, id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS doc_sources (
  source TEXT PRIMARY KEY,
  reconciled INTEGER NOT NULL
) WITHOUT ROWID;
CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
  title, body, key UNINDEXED, tokenize = 'porter unicode61'
);
`

const DROP = `
DROP TABLE IF EXISTS indexed; DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS symbols;
DROP TABLE IF EXISTS imports; DROP TABLE IF EXISTS signals; DROP TABLE IF EXISTS docs;
DROP TABLE IF EXISTS docs_fts; DROP TABLE IF EXISTS doc_marks; DROP TABLE IF EXISTS doc_sources;
`

/** Where a home keeps `knowledge.db`: beside its journal, derived and deletable like its index. */
export function knowledgeDbPath(home: string): string {
  return join(home, 'knowledge.db')
}

/** Opens `knowledge.db` (or `:memory:`), emptying it if another shape wrote it. */
export function openKnowledgeDb(path: string): Database {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const Sqlite = require('better-sqlite3') as new (path: string) => Database
  const db = new Sqlite(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  const found = Number(db.pragma('user_version', { simple: true }))
  if (found !== SHAPE) {
    db.exec(DROP)
    db.pragma(`user_version = ${SHAPE}`)
  }
  db.exec(TABLES)
  return db
}
