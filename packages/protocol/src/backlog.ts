import { BACKLOG_BYTES, BACKLOG_MOST, MAX_FRAME, type Opened } from './frames.ts'
import type { Following } from './serve.ts'

// Where a bounded backlog begins (`BACKLOG_MOST`, `backlogMost`): what each
// backend that serves a `tasks` or `usage` stream asks before it follows its
// journal, so a sub from null hands over the newest lines and not the whole
// history. One read of the newest lines after the cursor, counting only those
// the stream keeps — what an index cannot ask (a task's line, a project the
// person may see) — and never more than `BACKLOG_SCAN` of them, so finding the
// start costs the same however long the journal is.
//
// And where a conversation opened on its newest lines begins (`newest`,
// `followOpened`), and the pages before them (`pageBack`). Those are read back
// by the conversation's own line types a part at a time, until there are
// enough: a conversation quiet for a while still opens on its own last lines,
// however many another orchestrator's came after them.

/** The most lines read back while looking for where a bounded backlog begins. */
export const BACKLOG_SCAN = 4_000

/** One line as the start is found by: its `seq`, whether the stream keeps it, and its size as it travels. */
export interface Counted {
  seq: number
  kept: boolean
  bytes: number
}

/**
 * The cursor to follow from so that no more than `most` kept lines, and about
 * `BACKLOG_BYTES` of them, come before `caught`: `after` itself where all of
 * what is after it fits, otherwise just before the oldest kept line that does.
 * `lines` are the newest after `after`, newest first, `full` where there may
 * be more of them than were read — and then nothing older than what was read.
 */
export function startOf(
  after: number,
  most: number,
  lines: readonly Counted[],
  full: boolean,
): number {
  let kept = 0
  let bytes = 0
  let oldest: number | null = null
  for (const line of lines) {
    if (line.seq <= after) return after
    if (line.kept) {
      kept++
      bytes += line.bytes
      // The newest one is handed over whatever its size, so a stream is never empty for one long line.
      if (kept > most || (kept > 1 && bytes > BACKLOG_BYTES)) return line.seq
    }
    oldest = line.seq
  }
  return full && oldest !== null ? Math.max(after, oldest - 1) : after
}

/** `startOf`, over the newest lines after `after` as `newest` reads them, at most `limit`, newest first. */
export async function backlogFrom(
  after: number,
  most: number,
  newest: (limit: number) => Promise<readonly Counted[]>,
): Promise<number> {
  const lines = await newest(BACKLOG_SCAN)
  return startOf(after, most, lines, lines.length >= BACKLOG_SCAN)
}

/** A journal line's size as a stream sends it, near enough to bound a backlog by. */
export function travelling(line: unknown): number {
  return JSON.stringify(line).length
}

/**
 * A `Following` that begins once `start` is known: `follow` from there, or
 * `failed` where it could not be found. Closed before then, it never begins.
 */
export function followingFrom(
  start: Promise<number>,
  follow: (after: number) => Following,
  failed: (cause: unknown) => void,
): Following {
  let closed = false
  let inner: Following | null = null
  start.then(
    (after) => {
      if (!closed) inner = follow(after)
    },
    (cause: unknown) => {
      if (!closed) failed(cause)
    },
  )
  return {
    close: () => {
      closed = true
      inner?.close()
    },
  }
}

/** A conversation's line as it is read back: and, on a turn's line, whether the turn began (`turnOf`). */
export interface Back extends Counted {
  busy?: boolean
}

/** A conversation's lines after `after` and before `before`, newest first, at most `limit`. */
export type ReadBack<T extends Back> = (range: {
  after: number
  before?: number
  limit: number
}) => Promise<readonly T[]>

/**
 * Lines read back from `before` until `enough` or there are no more: a few
 * times what is wanted first, since most of what is read is kept, then
 * `BACKLOG_SCAN` at a time.
 */
async function readBack<T extends Back>(
  read: ReadBack<T>,
  from: { after: number; before?: number },
  most: number,
  enough: (lines: readonly T[]) => boolean,
): Promise<T[]> {
  const lines: T[] = []
  let before = from.before
  let limit = Math.min(BACKLOG_SCAN, most * 4)
  for (;;) {
    const part = await read({
      after: from.after,
      ...(before === undefined ? {} : { before }),
      limit,
    })
    for (const line of part) lines.push(line)
    const oldest = part.at(-1)
    if (oldest === undefined || part.length < limit || enough(lines)) return lines
    before = oldest.seq
    limit = BACKLOG_SCAN
  }
}

const keptOf = (lines: readonly Counted[]) =>
  lines.reduce((sum, line) => sum + (line.kept ? 1 : 0), 0)

/** Where a conversation asked for its `newest` lines is followed from: `opened` null where it goes on from its cursor. */
export async function openingOf(
  after: number,
  newest: number,
  read: ReadBack<Back>,
): Promise<{ from: number; opened: Opened | null }> {
  if (after > 0) {
    const since = await readBack(
      read,
      { after },
      BACKLOG_MOST,
      (lines) => keptOf(lines) > BACKLOG_MOST,
    )
    if (startOf(after, BACKLOG_MOST, since, false) === after) return { from: after, opened: null }
  }
  // Its turn too, which may have begun before all of them: looked for in `BACKLOG_SCAN` lines at least.
  const turnIn = (lines: readonly Back[]) =>
    lines.find((line) => line.kept && line.busy !== undefined)
  const lines = await readBack(
    read,
    { after: 0 },
    newest,
    (held) => keptOf(held) > newest && (turnIn(held) !== undefined || held.length >= BACKLOG_SCAN),
  )
  const from = startOf(0, newest, lines, false)
  const turn = turnIn(lines)
  return {
    from,
    opened: {
      earlier: from > 0 ? from + 1 : null,
      turn: turn?.busy === true && turn.seq <= from ? turn.seq : null,
    },
  }
}

/** A conversation followed from where `openingOf` says: `cut` first where its cursor was too far back. */
export function followOpened(
  after: number,
  newest: number,
  read: ReadBack<Back>,
  follow: (from: number, opened: Opened | undefined) => Following,
  cut: () => void,
  failed: (cause: unknown) => void,
): Following {
  let opened: Opened | null = null
  return followingFrom(
    openingOf(after, newest, read).then((one) => {
      opened = one.opened
      return one.from
    }),
    (from) => {
      if (opened !== null && after > 0) cut()
      return follow(from, opened ?? undefined)
    },
    failed,
  )
}

/** The newest `most` lines a conversation keeps before `before`, oldest first, and where to ask from next. */
export async function pageBack<T extends Back>(
  before: number,
  most: number,
  read: ReadBack<T>,
): Promise<{ lines: T[]; earlier: number | null }> {
  const back = await readBack(read, { after: 0, before }, most, (lines) => keptOf(lines) > most)
  const kept = back.filter((line) => line.kept)
  const lines = kept.slice(0, most).reverse()
  return { lines, earlier: kept.length > most ? (lines[0]?.seq ?? null) : null }
}

/**
 * A page cut to what one frame carries, its newest lines kept: what was left
 * out is where the next one begins. One line too long for a frame goes alone,
 * as it does on the stream.
 */
export function fitPage<T extends { seq: number }>(
  page: { items: readonly T[]; earlier: number | null },
  room = MAX_FRAME - 512,
): { items: T[]; earlier: number | null } {
  let bytes = 0
  for (let i = page.items.length - 1; i >= 0; i--) {
    bytes += Buffer.byteLength(JSON.stringify(page.items[i])) + 1
    const after = page.items[i + 1]
    if (bytes > room && after !== undefined)
      return { items: page.items.slice(i + 1), earlier: after.seq }
  }
  return { items: [...page.items], earlier: page.earlier }
}
