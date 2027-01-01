import { open } from 'node:fs/promises'

// What a background job printed, a part at a time: its end when somebody opens
// it, what came before when they ask, and what it has said since while it runs.
//
// **A part is cut at the end of a line, and comes with what stands either side
// of it** (`before`, `after`): whoever cleans it looks for a key over its edges
// too (`@tade/web`'s `cleanPiece`), so none is let through in two halves. A
// line longer than a part is cut where it has to be, for the same reason safely.

/** How much either side of a part is read with it: more than the longest private key there is. */
const AROUND = 16 * 1024

/** Which part: the end of it for neither, what comes before a place, or what came after one. */
export type OutAsk = { from?: number; before?: number }

export interface OutPart {
  /** What stands before it in the file, for finding a key that runs into it. Never shown. */
  before: string
  /** Whole lines. */
  text: string
  /**
   * The line still being written, which the next part says again. Empty once the job
   * ended, and while it was written to a moment ago (`SETTLED_MS`).
   */
  open: string
  /** What stands after it, as `before` does. Never shown. */
  after: string
  /** Where `text` starts, in bytes: nought is the start of what it printed. */
  from: number
  /** Where to ask `from` for what comes next. */
  next: number
  /** Everything it has printed so far, in bytes. */
  size: number
  /** Whether more than this was printed already, past `next`. */
  more: boolean
}

/**
 * How long a line has stood unfinished before it is shown: one caught half
 * written may be half a key, which no rule would know.
 */
const SETTLED_MS = 750

const NEWLINE = 10
const RETURN = 13

/** Whether a line ends just before `at`: after a `\n`, or a `\r` no `\n` follows. */
function lineEnds(bytes: Buffer, at: number, last: boolean): boolean {
  const before = bytes[at - 1]
  if (before === NEWLINE) return true
  // A `\r` that is the last byte read may be half of a `\r\n`.
  return before === RETURN && (at < bytes.length ? bytes[at] !== NEWLINE : last)
}

/** The nearest place at or after `at` where a character starts. */
function characterAt(bytes: Buffer, at: number): number {
  let to = at
  while (to < bytes.length && ((bytes[to] ?? 0) & 0xc0) === 0x80) to += 1
  return to
}

/**
 * A part of the file at `path`, `most` bytes of it and no more; null where it is
 * not there. `ended` is whether anything may still be written to it.
 */
export async function outPart(
  path: string,
  ask: OutAsk,
  most: number,
  ended: boolean,
): Promise<OutPart | null> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, 'r')
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw err
  }
  try {
    const { size, mtimeMs } = await handle.stat()
    const onwards = ask.from !== undefined
    const to = onwards
      ? Math.min(size, Math.min(ask.from ?? 0, size) + most)
      : Math.min(size, ask.before ?? size)
    const start = onwards ? Math.min(ask.from ?? 0, size) : Math.max(0, to - most)
    const first = Math.max(0, start - AROUND)
    const room = Buffer.alloc(Math.min(size, to + AROUND) - first)
    const { bytesRead } = await handle.read(room, 0, room.length, first)
    const bytes = room.subarray(0, bytesRead)
    const end = Math.min(to - first, bytes.length)

    let begin = Math.min(start - first, end)
    if (!onwards && start > 0) {
      let at = begin
      while (at < end && !lineEnds(bytes, at, false)) at += 1
      begin = at < end ? at : Math.min(end, characterAt(bytes, begin))
    }
    // Where the whole lines end; the rest is being written still, or is the next part's.
    let whole = end
    const atEnd = first + end >= size
    const settled = ask.before !== undefined || (atEnd && ended)
    if (!settled) {
      while (whole > begin && !lineEnds(bytes, whole, false)) whole -= 1
      // One line longer than a part: cut at a character, and never at nothing.
      if (whole === begin && !atEnd) {
        whole = end
        while (whole > begin && ((bytes[whole] ?? 0) & 0xc0) === 0x80) whole -= 1
      }
    }
    const said = (from: number, until: number) => bytes.toString('utf8', from, until)
    const unfinished = atEnd && !settled
    return {
      before: said(0, begin),
      text: said(begin, whole),
      open: unfinished && Date.now() - mtimeMs >= SETTLED_MS ? said(whole, end) : '',
      after: said(unfinished ? end : whole, bytes.length),
      from: first + begin,
      next: first + whole,
      size,
      more: !atEnd,
    }
  } finally {
    await handle.close()
  }
}
