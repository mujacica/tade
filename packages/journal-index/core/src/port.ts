// The journal's index, as a port: what a server's journal (`@tade/journal`)
// asks of whatever finds its lines again.
//
// The journal is append-only JSONL cut into sealed segments, and it is the
// truth. The index is derived from it and always safe to delete: it holds a
// line's columns and **where the line is** — its segment, its byte offset and
// its length — and never the line itself. Every read is a range on one column
// in `seq` order, followed by a read of the lines it names, so nothing ever
// reads a whole file and nothing but the journal holds a line's words.
//
// One implementation today, SQLite. The port is here so that SQL stays out of
// every caller, and so that a Postgres index, built when a server needs more
// than one master or passes about 500M events, is rebuilt from the same
// segments and passes the same suite (`conformance.ts`).
//
// **Origins.** A server's index covers its own journal and the copies it holds
// of its nodes' journals (nodes are feeds). A `seq` means something only inside
// the journal it came from, so every row names its origin — `''` for the home's
// own journal, a node's name for a copy — and every read is inside one origin.
// Nothing here orders one origin's lines against another's.

/** Where one line is: which segment, at which byte, and how long, without its newline. */
export interface Position {
  seg: number
  off: number
  len: number
}

/** The origin of a home's own journal. Every other origin is a node's name. */
export const OWN = ''

/**
 * One line, as the index holds it: the columns a read can ask by, and where the
 * line is. `ts` is milliseconds, `rank` the urgency's rank (lower is more
 * urgent). A column the line does not have is null.
 */
export interface IndexRow extends Position {
  origin: string
  seq: number
  ts: number
  type: string
  rank: number
  actor: string | null
  for: string | null
  project: string | null
  task: string | null
  lane: string | null
}

/**
 * What a read asks for: every condition given must hold. `origin` absent is the
 * home's own journal (`OWN`). `types` is any of them; `maxRank` is at least
 * that urgent.
 */
export interface Where {
  origin?: string
  for?: string
  actor?: string
  project?: string
  task?: string
  lane?: string
  types?: readonly string[]
  maxRank?: number
}

/**
 * A page of rows: those after `after` oldest first, or those before `before`
 * newest first. A cursor is a `seq`, and a page is never more than `limit`.
 */
export interface RangeQuery {
  where?: Where
  order: 'asc' | 'desc'
  /** Only rows with a higher `seq`. */
  after?: number
  /** Only rows with a lower `seq`. */
  before?: number
  limit: number
}

/** One segment's rows: an origin's lines numbered `first` to `last`, kept in segment `seg`. */
export interface SegmentRef {
  origin: string
  seg: number
  first: number
  last: number
}

/** Everything one origin holds, or everything the index holds. */
export type RebuildScope = SegmentRef | { origin: string } | 'everything'

/**
 * What an index can say of itself.
 *
 * - `durable`: what it holds survives the process. An in-memory index is
 *   rebuilt at every open, which is right for a test and nothing else.
 * - `shared`: more than one master may read and write it at once.
 */
export interface IndexCapabilities {
  durable: boolean
  shared: boolean
  /** Why, for each capability it lacks, in a sentence somebody can act on (R3). */
  why: Partial<Record<'durable' | 'shared', string>>
}

/** What an index answers with once it has been closed: named, so nobody mistakes it for an empty one. */
export class IndexClosedError extends Error {
  constructor(name: string) {
    super(`the ${name} journal index is closed`)
    this.name = 'IndexClosedError'
  }
}

export interface JournalIndex {
  readonly name: string
  readonly capabilities: IndexCapabilities
  /**
   * Hold these rows, written after the lines they name are on the disk. A row
   * whose origin and `seq` the index already holds is replaced, so catching up
   * after a crash may hand a row twice.
   */
  append(rows: readonly IndexRow[]): Promise<void>
  /** One page of rows, in `seq` order. */
  range(query: RangeQuery): Promise<IndexRow[]>
  /** The rows after a cursor, oldest first: how a client catches up. `range` with `asc`. */
  byCursor(after: number, limit: number, where?: Where): Promise<IndexRow[]>
  /**
   * Hold exactly `rows` for what `scope` names, and nothing else of it: one
   * segment after it was compacted or erased (by `seq`, from `first` to
   * `last`, in its origin), one origin set aside, or everything.
   */
  rebuild(scope: RebuildScope, rows: Iterable<IndexRow> | AsyncIterable<IndexRow>): Promise<void>
  /** The highest `seq` held for an origin, nought for none: where catching up starts. */
  last(origin?: string): Promise<number>
  /** How many rows match. */
  count(where?: Where): Promise<number>
  close(): Promise<void>
}

/** Whether a row answers a `Where`: the one meaning every implementation is held to. */
export function matchesWhere(row: IndexRow, where: Where = {}): boolean {
  if (row.origin !== (where.origin ?? OWN)) return false
  if (where.for !== undefined && row.for !== where.for) return false
  if (where.actor !== undefined && row.actor !== where.actor) return false
  if (where.project !== undefined && row.project !== where.project) return false
  if (where.task !== undefined && row.task !== where.task) return false
  if (where.lane !== undefined && row.lane !== where.lane) return false
  if (where.types && !where.types.includes(row.type)) return false
  if (where.maxRank !== undefined && row.rank > where.maxRank) return false
  return true
}

/** Whether a row is inside a rebuild's scope. */
export function inScope(row: Pick<IndexRow, 'origin' | 'seq'>, scope: RebuildScope): boolean {
  if (scope === 'everything') return true
  if (row.origin !== scope.origin) return false
  return !('seg' in scope) || (row.seq >= scope.first && row.seq <= scope.last)
}

/** A page's size is a whole number from one up: a read with no bound is the read this port exists to prevent. */
export function checkLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError(
      `a page of the journal's index is a whole number of rows from one up, not ${limit}`,
    )
  }
}
