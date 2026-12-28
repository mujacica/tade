import { BACKLOG_BYTES } from './frames.ts'
import type { Following } from './serve.ts'

// Where a bounded backlog begins (`BACKLOG_MOST`, `backlogMost`): what each
// backend that serves a `tasks` or `usage` stream asks before it follows its
// journal, so a sub from null hands over the newest lines and not the whole
// history. One read of the newest lines after the cursor, counting only those
// the stream keeps — what an index cannot ask (a task's line, a project the
// person may see) — and never more than `BACKLOG_SCAN` of them, so finding the
// start costs the same however long the journal is.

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
