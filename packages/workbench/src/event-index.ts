import { createRequire } from 'node:module'
import { type EventFilter, type TadeEvent, typeNames, URGENCY_RANK } from '@tade/core/events'

// A SQLite index over the event log. It is derived state: every row can be
// rebuilt from events.jsonl, so losing or corrupting the database is never
// data loss — and neither is deleting it on purpose, which is worth saying
// because it is the biggest file Tade has. It holds each event's whole JSON
// beside its columns and three indexes over them, so it runs to roughly twice
// the journal: 110 MB against 54 on the machine this was measured on — and
// only while it gives back the room its deleted rows leave (`giveBack`). It is
// rebuilt whenever it disagrees with the file, so `rm events.jsonl.db*` costs
// one rebuild on the next open and nothing else. `tade logs --size` and the
// Journal settings group say so where somebody looking at a full disk will
// find it.

const require = createRequire(import.meta.url)

interface Statement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}
interface Database {
  exec(sql: string): void
  prepare(sql: string): Statement
  transaction<T extends (...args: never[]) => unknown>(fn: T): T
  /** Whether a transaction is open, which SQLite may already have rolled back on an error. */
  readonly inTransaction: boolean
  close(): void
}

const TABLE = `
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY,
  ts TEXT NOT NULL,
  type TEXT NOT NULL,
  urgency TEXT NOT NULL,
  rank INTEGER NOT NULL,
  task TEXT,
  lane TEXT,
  run TEXT,
  json TEXT NOT NULL
);
`

/** The three secondary indexes, by name and by what makes them. */
const INDEXES = {
  events_task: 'events(task, seq)',
  events_type: 'events(type, seq)',
  events_rank: 'events(rank, seq)',
}

const CREATE_INDEXES = Object.entries(INDEXES)
  .map(([name, on]) => `CREATE INDEX IF NOT EXISTS ${name} ON ${on};`)
  .join('\n')

const DROP_INDEXES = Object.keys(INDEXES)
  .map((name) => `DROP INDEX IF EXISTS ${name};`)
  .join('\n')

/** One row the index holds, by what names it: its number and the word it was written as. */
export interface IndexedRow {
  seq: number
  type: string
}

export class EventIndex {
  private readonly db: Database
  private readonly insertStmt: Statement | null

  private constructor(db: Database, readonly = false) {
    this.db = db
    if (readonly) {
      this.insertStmt = null
      return
    }
    // Before any table exists, which is the only time SQLite takes it: a file
    // made without it never hands a freed page back to the disk. See `giveBack`.
    this.db.exec('PRAGMA auto_vacuum = INCREMENTAL;')
    this.db.exec('PRAGMA journal_mode = WAL;')
    this.db.exec(TABLE)
    this.db.exec(CREATE_INDEXES)
    this.insertStmt = this.db.prepare(
      'INSERT OR REPLACE INTO events (seq, ts, type, urgency, rank, task, lane, run, json)' +
        ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
  }

  /** Returns null when SQLite is unavailable: the log still works without an index. */
  static open(path: string): EventIndex | null {
    try {
      const Ctor = require('better-sqlite3') as new (p: string) => Database
      return new EventIndex(new Ctor(path))
    } catch {
      return null
    }
  }

  /** One read on a thread's own read-only connection, without the open-time writes. */
  static queryReadonly(path: string, filter: EventFilter): TadeEvent[] {
    const Ctor = require('better-sqlite3') as new (p: string, opts: object) => Database
    const index = new EventIndex(new Ctor(path, { readonly: true, fileMustExist: true }), true)
    try {
      return index.query(filter)
    } finally {
      index.close()
    }
  }

  insert(e: TadeEvent): void {
    this.insertStmt!.run(
      e.seq,
      e.ts,
      e.type,
      e.urgency,
      URGENCY_RANK[e.urgency],
      e.task,
      e.lane,
      e.run,
      JSON.stringify(e),
    )
  }

  insertMany(events: Iterable<TadeEvent>): void {
    const run = this.db.transaction((list: TadeEvent[]) => {
      for (const e of list) this.insert(e)
    })
    run([...events])
  }

  /**
   * Hold exactly `events`, and nothing that was here before.
   *
   * The rows first and the three indexes after, in one transaction. Inserted
   * with the indexes in place, every row is three more B-tree inserts in an
   * order none of them is sorted by; built once over rows already there, each
   * is one sort. Over the 136,116 events of the journal this was measured on,
   * 4.1–4.7 s as it was and 0.93–0.98 s this way, emptying the log included
   * (load 10 on 14 cores) — and the old way was the rebuild a window open sat
   * through before it drew anything. One transaction, so a crash part way
   * leaves the index as it was rather than rows with no indexes over them.
   *
   * The write-ahead log is emptied afterwards: one transaction this size
   * leaves a log as big as the database beside it (88 MB on that machine),
   * which nothing reads again and which stays on the disk while the window is
   * open.
   *
   * Each event is inserted as it arrives and let go, so a journal read
   * straight off the disk is never held whole: on 26 Nov the Mac's was
   * 762 MB, and a rebuild handed it as one array, then copied, held all of it
   * twice before the first row went in. The transaction is opened by hand
   * because it spans the reads, and nothing else touches this connection
   * until the rebuild resolves — the log that owns it is not made until then.
   */
  async rebuild(events: Iterable<TadeEvent> | AsyncIterable<TadeEvent>): Promise<void> {
    this.db.exec('BEGIN')
    try {
      this.db.exec(DROP_INDEXES)
      this.db.exec('DELETE FROM events')
      for await (const e of events) this.insert(e)
      this.db.exec(CREATE_INDEXES)
      this.db.exec('COMMIT')
    } catch (cause) {
      if (this.db.inTransaction) this.db.exec('ROLLBACK')
      throw cause
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  }

  /**
   * Take out the rows for lines that are no longer in the journal, and return
   * how many there were.
   *
   * By number and by the word each was written as, so a row is only ever
   * taken out for the line it was made from: two lines given one number — a
   * hand edit, or a crash that handed one out twice — leave the row that is
   * still in the file alone, and the count afterwards says the two disagree.
   */
  forget(rows: readonly IndexedRow[]): number {
    const drop = this.db.prepare('DELETE FROM events WHERE seq = ? AND type = ?')
    const run = this.db.transaction((list: readonly IndexedRow[]) => {
      let gone = 0
      for (const row of list) {
        const done = drop.run(row.seq, row.type) as { changes?: number }
        gone += done.changes ?? 0
      }
      return gone
    })
    return run(rows)
  }

  /**
   * Whether this file can give back the room its deleted rows leave, which one
   * made before it was asked to cannot: SQLite only sets that on a file with
   * no tables, so such a one is thrown away and built again, once.
   */
  givesBack(): boolean {
    const row = this.db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number }
    return row.auto_vacuum === 2
  }

  /**
   * Hand the pages deleted rows were on back to the disk.
   *
   * Every compaction takes rows out, and SQLite keeps the pages they were on
   * for rows to come: on 16 Dec the Mac's index was 1.16 GB beside a 345 MB
   * journal, 131,052 of its 282,936 pages free — the high-water mark of a
   * journal that had once been 762 MB, kept for good. Nothing to give back is
   * a no-op, and the write-ahead log the page moves went into is emptied, as
   * a rebuild's is.
   */
  giveBack(): void {
    const row = this.db.prepare('PRAGMA freelist_count').get() as { freelist_count: number }
    if (row.freelist_count === 0) return
    this.db.exec('PRAGMA incremental_vacuum;')
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  }

  maxSeq(): number {
    const row = this.db.prepare('SELECT MAX(seq) AS m FROM events').get() as { m: number | null }
    return row?.m ?? 0
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS c FROM events').get() as { c: number }
    return row.c
  }

  clear(): void {
    this.db.exec('DELETE FROM events')
  }

  query(filter: EventFilter): TadeEvent[] {
    return this.select(filter, filter.limit ? { newest: filter.limit } : {})
  }

  /**
   * The oldest `size` events the filter matches after its `since`, whatever
   * its `limit` says: one page of a long history, read forward a page at a
   * time (`EventLog.pages`) rather than held whole. `newest` takes the other
   * end of it, before its `before`, and still answers oldest first.
   */
  page(filter: EventFilter, size: number, newest = false): TadeEvent[] {
    const names = filter.types ? typeNames(filter.types) : []
    const narrowed =
      filter.task !== undefined || filter.lane !== undefined || filter.minUrgency !== undefined
    if (names.length < 2 || narrowed)
      return this.select(filter, newest ? { newest: size } : { oldest: size })
    // Each type's own next `size`, in the order its index holds them, and the
    // oldest of those. Asked as one `type IN`, SQLite gathered and sorted every
    // line still to come for each page of them: pages of 100 ms and more.
    const way = newest ? ' DESC' : ''
    const one = `SELECT * FROM (SELECT seq FROM events WHERE type = ? AND seq > ? AND seq < ? ORDER BY seq${way} LIMIT ?)`
    const since = filter.since ?? -1
    const before = filter.before ?? Number.MAX_SAFE_INTEGER
    const rows = this.db
      .prepare(
        `SELECT json FROM events WHERE seq IN (${names.map(() => one).join(' UNION ALL ')}` +
          ` ORDER BY seq${way} LIMIT ?) ORDER BY seq`,
      )
      .all(...names.flatMap((name) => [name, since, before, size]), size) as Array<{ json: string }>
    return rows.map((row) => JSON.parse(row.json) as TadeEvent)
  }

  private select(filter: EventFilter, cut: { newest?: number; oldest?: number }): TadeEvent[] {
    const where: string[] = []
    const params: unknown[] = []
    if (filter.since !== undefined) {
      where.push('seq > ?')
      params.push(filter.since)
    }
    if (filter.before !== undefined) {
      where.push('seq < ?')
      params.push(filter.before)
    }
    if (filter.task !== undefined) {
      where.push('task = ?')
      params.push(filter.task)
    }
    if (filter.lane !== undefined) {
      where.push('lane = ?')
      params.push(filter.lane)
    }
    if (filter.types && filter.types.length > 0) {
      // By every name these were ever written under: the column holds the word
      // in the journal, and rows written before the rename still hold the old
      // one. An index built before the rename is never rebuilt for it.
      const names = typeNames(filter.types)
      where.push(`type IN (${names.map(() => '?').join(',')})`)
      params.push(...names)
    }
    if (filter.minUrgency) {
      where.push('rank <= ?')
      params.push(URGENCY_RANK[filter.minUrgency])
    }
    const order = cut.newest ? ' DESC LIMIT ?' : cut.oldest ? ' LIMIT ?' : ''
    const sql =
      `SELECT json FROM events${where.length ? ` WHERE ${where.join(' AND ')}` : ''}` +
      ` ORDER BY seq${order}`
    if (cut.newest || cut.oldest) params.push(cut.newest ?? cut.oldest)
    const rows = this.db.prepare(sql).all(...params) as Array<{ json: string }>
    const events = rows.map((r) => JSON.parse(r.json) as TadeEvent)
    return cut.newest ? events.reverse() : events
  }

  close(): void {
    this.db.close()
  }
}
