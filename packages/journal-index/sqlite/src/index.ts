import { createRequire } from 'node:module'
import {
  checkLimit,
  type IndexCapabilities,
  IndexClosedError,
  type IndexRow,
  type JournalIndex,
  OWN,
  type RangeQuery,
  type RebuildScope,
  type Where,
} from '@tade/journal-index-core'

// The journal's index in SQLite: a line's columns and its position, never the
// line. Measured on ipax at 10M events (design §6.3, `journal-bench.mjs`): 190
// bytes a row against 742 for today's whole-JSON rows, a user's latest 100 in
// 0.41 ms at p99, and a rebuild of everything in 58 s. The benchmark is held as
// a test (`@tade/journal`'s `journal.probe.test.ts`).
//
// **One table, keyed by origin and seq, without a rowid**, so a row is found by
// the key it is written under and the five secondary indexes each carry it.
// Each index leads with the origin, because every read is inside one journal
// (`port.ts`), and ends with `seq`, so a page before or after a cursor is one
// range scan in order and never a sort.
//
// **WAL, `synchronous = NORMAL`.** The journal fsyncs its own lines before
// their rows come here, and the index is derived: a row lost with the power is
// a row the next open catches up from the segments. A full rebuild drops the
// secondary indexes, inserts, and builds them once, which is one sort each
// rather than a B-tree insert per row (19 of the 58 s at 10M).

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
  readonly inTransaction: boolean
  close(): void
}

/** What the rows look like; a database written by another shape is emptied and rebuilt from the segments. */
const SHAPE = 1

const TABLE = `
CREATE TABLE IF NOT EXISTS rows (
  origin TEXT NOT NULL,
  seq INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  rank INTEGER NOT NULL,
  actor TEXT,
  for_ TEXT,
  project TEXT,
  task TEXT,
  lane TEXT,
  seg INTEGER NOT NULL,
  off INTEGER NOT NULL,
  len INTEGER NOT NULL,
  PRIMARY KEY (origin, seq)
) WITHOUT ROWID;
`

/** The five secondary indexes the design names, each inside one origin and in `seq` order. */
const INDEXES = {
  rows_for: 'rows(origin, for_, seq)',
  rows_task: 'rows(origin, task, seq)',
  rows_project: 'rows(origin, project, seq)',
  rows_actor: 'rows(origin, actor, seq)',
  rows_type: 'rows(origin, type, seq)',
}

const CREATE_INDEXES = Object.entries(INDEXES)
  .map(([name, on]) => `CREATE INDEX IF NOT EXISTS ${name} ON ${on};`)
  .join('\n')
const DROP_INDEXES = Object.keys(INDEXES)
  .map((name) => `DROP INDEX IF EXISTS ${name};`)
  .join('\n')

const COLUMNS = 'origin, seq, ts, type, rank, actor, for_, project, task, lane, seg, off, len'

interface Stored {
  origin: string
  seq: number
  ts: number
  type: string
  rank: number
  actor: string | null
  for_: string | null
  project: string | null
  task: string | null
  lane: string | null
  seg: number
  off: number
  len: number
}

const CAPABILITIES: IndexCapabilities = {
  durable: true,
  shared: false,
  why: {
    shared:
      'it is one SQLite file on one machine, so one master holds it; a second master needs an index both can reach, such as Postgres',
  },
}

function rowOf(stored: Stored): IndexRow {
  const { for_, ...rest } = stored
  return { ...rest, for: for_ }
}

/**
 * Which index a read goes through, named rather than left to the planner.
 *
 * Without statistics SQLite reads `ORDER BY seq LIMIT n` through the primary
 * key, to avoid a sort, and filters as it goes: a read of a busy user's latest
 * hundred finds them at once that way, and a read of one task's fifty lines
 * walks the whole origin to find them (measured: 2.9 ms at 60k lines, growing
 * with the journal). So the most selective column asked for picks its index,
 * and the read is a range on it. Only a read by `lane` alone has no index of
 * its own, and goes along the primary key.
 */
const BY: ReadonlyArray<readonly [keyof Where, string]> = [
  ['task', 'rows_task'],
  ['for', 'rows_for'],
  ['project', 'rows_project'],
  ['actor', 'rows_actor'],
  ['types', 'rows_type'],
]

function indexFor(where: Where = {}): string {
  for (const [column, name] of BY) {
    if (where[column] !== undefined) return ` INDEXED BY ${name}`
  }
  return ''
}

function whereSql(where: Where = {}): { sql: string[]; params: unknown[] } {
  const sql = ['origin = ?']
  const params: unknown[] = [where.origin ?? OWN]
  const column = (name: string, value: string | undefined) => {
    if (value === undefined) return
    sql.push(`${name} = ?`)
    params.push(value)
  }
  column('for_', where.for)
  column('actor', where.actor)
  column('project', where.project)
  column('task', where.task)
  column('lane', where.lane)
  if (where.types) {
    sql.push(`type IN (${where.types.map(() => '?').join(',') || 'NULL'})`)
    params.push(...where.types)
  }
  if (where.maxRank !== undefined) {
    sql.push('rank <= ?')
    params.push(where.maxRank)
  }
  return { sql, params }
}

export interface SqliteIndexOptions {
  /** The database file: `journal.db` in a server's home. */
  path: string
  /**
   * Read only, for a question asked beside the one writer (`tade server log`):
   * a database that is not there is refused rather than made, and nothing is
   * written to it, not even its shape.
   */
  readonly?: boolean
}

/**
 * Open the index at a path, made if it is not there. A database another shape
 * wrote, or one that will not open as a database at all, is the caller's to
 * delete and open again: this throws rather than guessing.
 */
export function openSqliteIndex(opts: SqliteIndexOptions): JournalIndex {
  const Ctor = require('better-sqlite3') as new (
    path: string,
    opts?: { readonly: boolean; fileMustExist: boolean },
  ) => Database
  if (opts.readonly) {
    const db = new Ctor(opts.path, { readonly: true, fileMustExist: true })
    return new SqliteIndex(db, true)
  }
  const db = new Ctor(opts.path)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    const shape = db.pragma('user_version', { simple: true }) as number
    if (shape !== 0 && shape !== SHAPE) {
      db.exec(`DROP TABLE IF EXISTS rows;`)
    }
    db.exec(TABLE)
    db.exec(CREATE_INDEXES)
    db.pragma(`user_version = ${SHAPE}`)
  } catch (cause) {
    db.close()
    throw cause
  }
  return new SqliteIndex(db)
}

class SqliteIndex implements JournalIndex {
  readonly name = 'sqlite'
  readonly capabilities = CAPABILITIES
  private readonly db: Database
  private readonly insertMany: (rows: readonly IndexRow[]) => void
  private readonly insert: Statement | null
  private readonly statements = new Map<string, Statement>()
  private closed = false
  /**
   * Every call, one after another. A rebuild holds a transaction open across
   * the reads of its rows, and an append arriving in between would try to open
   * a second one on the same connection: so nothing interleaves.
   */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(db: Database, readonly = false) {
    this.db = db
    this.insert = readonly
      ? null
      : db.prepare(
          `INSERT OR REPLACE INTO rows (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
    this.insertMany = db.transaction((rows: readonly IndexRow[]) => {
      for (const one of rows) this.put(one)
    })
  }

  private put(one: IndexRow): void {
    if (!this.insert) throw new Error('this journal index was opened to read, and writes nothing')
    this.insert.run(
      one.origin,
      one.seq,
      one.ts,
      one.type,
      one.rank,
      one.actor,
      one.for,
      one.project,
      one.task,
      one.lane,
      one.seg,
      one.off,
      one.len,
    )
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
    if (this.closed) throw new IndexClosedError(this.name)
  }

  private serial<T>(work: () => T | Promise<T>): Promise<T> {
    const run = this.queue.then(work)
    this.queue = run.catch(() => {})
    return run
  }

  append(rows: readonly IndexRow[]): Promise<void> {
    return this.serial(() => {
      this.open()
      if (rows.length > 0) this.insertMany(rows)
    })
  }

  range(query: RangeQuery): Promise<IndexRow[]> {
    return this.serial(() => this.select(query))
  }

  private select(query: RangeQuery): IndexRow[] {
    this.open()
    checkLimit(query.limit)
    const { sql, params } = whereSql(query.where)
    if (query.after !== undefined) {
      sql.push('seq > ?')
      params.push(query.after)
    }
    if (query.before !== undefined) {
      sql.push('seq < ?')
      params.push(query.before)
    }
    const order = query.order === 'desc' ? 'DESC' : 'ASC'
    const text = `SELECT ${COLUMNS} FROM rows${indexFor(query.where)} WHERE ${sql.join(' AND ')} ORDER BY seq ${order} LIMIT ?`
    const found = this.statement(text).all(...params, query.limit) as Stored[]
    return found.map(rowOf)
  }

  byCursor(after: number, limit: number, where?: Where): Promise<IndexRow[]> {
    return this.range({ ...(where ? { where } : {}), order: 'asc', after, limit })
  }

  rebuild(scope: RebuildScope, rows: Iterable<IndexRow> | AsyncIterable<IndexRow>): Promise<void> {
    return this.serial(() => this.replace(scope, rows))
  }

  private async replace(
    scope: RebuildScope,
    rows: Iterable<IndexRow> | AsyncIterable<IndexRow>,
  ): Promise<void> {
    this.open()
    // An origin that is all the index holds is rebuilt as everything is: the
    // secondary indexes dropped and built once over the rows, which is what a
    // deleted `journal.db` costs at the next open.
    const drop =
      scope === 'everything'
        ? null
        : 'seg' in scope
          ? () =>
              this.db
                .prepare('DELETE FROM rows WHERE origin = ? AND seq BETWEEN ? AND ?')
                .run(scope.origin, scope.first, scope.last)
          : this.db.prepare('SELECT 1 FROM rows WHERE origin <> ? LIMIT 1').get(scope.origin) ===
              undefined
            ? null
            : () => this.db.prepare('DELETE FROM rows WHERE origin = ?').run(scope.origin)
    const whole = drop === null
    // Opened by hand because the transaction spans the reads of an async
    // stream; every other call waits its turn behind it (`serial`).
    this.db.exec('BEGIN')
    try {
      if (whole) {
        this.db.exec(DROP_INDEXES)
        this.db.exec('DELETE FROM rows')
      } else drop()
      if (Symbol.asyncIterator in rows) for await (const one of rows) this.put(one)
      else for (const one of rows) this.put(one)
      if (whole) this.db.exec(CREATE_INDEXES)
      this.db.exec('COMMIT')
    } catch (cause) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      if (whole) this.db.exec(CREATE_INDEXES)
      throw cause
    }
    // A transaction this size leaves a write-ahead log as big as itself, which
    // nothing reads again.
    if (whole) this.db.pragma('wal_checkpoint(TRUNCATE)')
  }

  last(origin: string = OWN): Promise<number> {
    return this.serial(() => {
      this.open()
      const found = this.statement('SELECT MAX(seq) AS m FROM rows WHERE origin = ?').get(
        origin,
      ) as { m: number | null }
      return found.m ?? 0
    })
  }

  count(where?: Where): Promise<number> {
    return this.serial(() => {
      this.open()
      const { sql, params } = whereSql(where)
      const found = this.statement(
        `SELECT COUNT(*) AS c FROM rows${indexFor(where)} WHERE ${sql.join(' AND ')}`,
      ).get(...params) as { c: number }
      return found.c
    })
  }

  close(): Promise<void> {
    return this.serial(() => {
      if (this.closed) return
      this.closed = true
      this.statements.clear()
      this.db.close()
    })
  }
}

export { ftsQuery, openSqliteSaidIndex, type SqliteSaidOptions } from './said.ts'
