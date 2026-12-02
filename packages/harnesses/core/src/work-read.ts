import { createHash } from 'node:crypto'
import { type FileHandle, open, stat } from 'node:fs/promises'
import { momentOf } from './history.ts'
import { NO_WORK, type WorkAsk, type WorkEvent, type WorkItem, type WorkPage } from './work.ts'

// Events out of a record with a line for each thing that happened.
//
// **A number is a place**: the byte a line starts at, times `PER_LINE`, plus
// which event of that line it is. So it needs no index and no count, is the
// same for every reader and after every restart, and finding what comes after
// one is opening the file there. A record only ever grows; one that was
// written again is told apart by its first line (`recordId`), and a number
// that is not the start of a line in this one is refused rather than guessed.
//
// **The last number of a line, `THROUGH`, is the line break's own**: "all up to
// this byte has been read". It is what a reader carries on from when the lines
// it passed held no event, so a hundred megabytes of bookkeeping is read once.
//
// **Never whole.** A page reads back from where it stands, `CHUNK` at a time
// and at most `REACH` in all; one that reached that far with fewer events than
// it was asked for says where to go on. A line too long to hold is counted
// past, and said (`unread`), never loaded.
//
// **A message written down in pieces, a line for each, is put together here**
// (`joined`): numbered by its first, and handed over once something else follows
// it. Words are cleaned of keys by whoever sends them, and a key half in one
// piece and half in the next would be found in neither. So no page and no cursor
// ends in the middle of one, short of `TOGETHER`.

/** Events one line can hold, and the numbers one line takes. */
export const PER_LINE = 4096
const THROUGH = PER_LINE - 1
const CHUNK = 256 * 1024
/** How far one ask reads. */
export const REACH = 16 * 1024 * 1024
/** How far one ask reads for a message in pieces to end, before it is taken as it stands. */
const TOGETHER = 2 * REACH
/** How much of a page one ask gathers before it answers with what it has. */
const GATHERED = 4 * 1024 * 1024
/** The longest line that is read: a longer one is said, with its size. */
export const LINE_MOST = 32 * 1024 * 1024
/** How much of a line `WorkReader.skip` is shown. */
const PEEK = 256
/** How much of a record's first line says which record it is. */
const FIRST = 4096

/** How one harness's record is read. */
export interface WorkReader {
  /** What one line holds, oldest first; null for one that is nothing of the work. Never throws. */
  read(line: string): WorkItem[] | null
  /** Whether a line is certainly nothing, by its first characters, so it need not be parsed. */
  skip?(start: string): boolean
}

/** A number as the line it is in and which event of it; `line` is where the next one starts for a break. */
function placeOf(n: number): { line: number; index: number } {
  const line = Math.floor(n / PER_LINE)
  const index = n - line * PER_LINE
  return index === THROUGH ? { line: line + 1, index: -1 } : { line, index }
}

/** The number that says everything before the byte `at` — the start of a line — has been read. */
const throughTo = (at: number): number => (at === 0 ? -1 : (at - 1) * PER_LINE + THROUGH)

export async function workIn(
  file: string | null,
  ask: WorkAsk,
  reader: WorkReader,
): Promise<WorkPage> {
  if (file === null) return goneFrom(ask)
  const handle = await open(file, 'r').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw new Error(`could not read ${file}: ${err.message}`)
  })
  if (handle === null) return goneFrom(ask)
  try {
    return await pageOf(handle, ask, reader)
  } catch (err) {
    throw new Error(`could not read ${file}: ${err instanceof Error ? err.message : String(err)}`)
  } finally {
    await handle.close()
  }
}

/** No record: nothing, and whoever had read some of one is told it is gone. */
function goneFrom(ask: WorkAsk): WorkPage {
  return { ...NO_WORK, reset: (ask.record ?? '') !== '' }
}

async function pageOf(handle: FileHandle, ask: WorkAsk, reader: WorkReader): Promise<WorkPage> {
  const size = (await handle.stat()).size
  const record = await recordId(handle, size)
  if (record === '') return goneFrom(ask)
  const asked = ask.record ?? ''
  const other = async (): Promise<WorkPage> => {
    const { next } = await newestIn(handle, size, 1, reader)
    return { ...NO_WORK, record, reset: true, next }
  }
  const after = ask.after ?? null
  const before = ask.before ?? null
  // A record that was not there is carried on from its beginning, whichever it is.
  if (asked !== '' && asked !== record) return other()
  if (after !== null) {
    if (!(await isPlace(handle, size, after))) return other()
    return afterIn(handle, size, record, after, ask.limit, reader)
  }
  if (before !== null) {
    if (!(await isPlace(handle, size, before))) return other()
    const place = placeOf(before)
    const own =
      place.index > 0
        ? (await afterIn(handle, size, record, throughTo(place.line), 1, reader)).events.filter(
            (one) => one.n < before && one.n >= place.line * PER_LINE,
          )
        : []
    const page = await beforeIn(handle, place.line, ask.limit - own.length, reader)
    return {
      record,
      reset: false,
      events: [...page.events, ...own],
      earlier: page.earlier,
      next: before - 1,
      more: true,
    }
  }
  return { record, reset: false, more: false, ...(await newestIn(handle, size, ask.limit, reader)) }
}

/** The newest events, and where to carry on from: before a message still being written. */
async function newestIn(
  handle: FileHandle,
  size: number,
  limit: number,
  reader: WorkReader,
): Promise<Pick<WorkPage, 'events' | 'earlier' | 'next'>> {
  const end = await endOf(handle, size)
  const { events, earlier, open } = await beforeIn(handle, end, limit, reader)
  if (open === null) return { events, earlier, next: throughTo(end) }
  return { events: events.slice(0, -1), earlier, next: throughTo(placeOf(open.n).line) }
}

/** Whether an event goes on from the one before it: the next piece of the same words. */
function continues(one: WorkEvent, next: WorkEvent): boolean {
  return (
    (next.kind === 'reply' || next.kind === 'thought') &&
    next.part !== null &&
    one.kind === next.kind &&
    one.part !== null &&
    one.message === next.message
  )
}

/**
 * Events with each run of pieces put together, oldest first; `open` is the last
 * of them where it is a run that nothing follows yet. A message's name is told
 * apart by where it starts, since one that something came into the middle of is
 * two here, and neither replaces the other.
 */
function joined(events: readonly WorkEvent[]): { events: WorkEvent[]; open: WorkEvent | null } {
  const out: WorkEvent[] = []
  let words: string[] = []
  let first: WorkEvent | undefined
  const close = () => {
    if (first?.kind !== 'reply' && first?.kind !== 'thought') return
    const message = first.message === null ? null : `${first.message}/${first.n}`
    out.push({ ...first, message, text: words.join(''), part: null })
    first = undefined
  }
  for (const one of events) {
    if (first !== undefined && !continues(first, one)) close()
    if ((one.kind === 'reply' || one.kind === 'thought') && one.part !== null) {
      if (first === undefined) {
        first = one
        words = []
      }
      words.push(one.text)
    } else out.push(one)
  }
  const open = first !== undefined
  close()
  return { events: out, open: open ? (out.at(-1) ?? null) : null }
}

/** Which record this is: its first line, or as much of it as `FIRST`; '' before there is one. */
async function recordId(handle: FileHandle, size: number): Promise<string> {
  const start = await bytesAt(handle, 0, Math.min(FIRST, size))
  const end = start.indexOf(0x0a)
  if (end < 0 && start.length < FIRST) return ''
  return createHash('sha256')
    .update(end < 0 ? start : start.subarray(0, end))
    .digest('base64url')
    .slice(0, 16)
}

/** Whether a number is a place in this record: the start of a line of it, or its end. */
async function isPlace(handle: FileHandle, size: number, n: number): Promise<boolean> {
  if (n === -1) return true
  if (!Number.isSafeInteger(n) || n < 0) return false
  const { line } = placeOf(n)
  if (line > size) return false
  if (line === 0) return true
  return (await bytesAt(handle, line - 1, 1))[0] === 0x0a
}

/** Where the last whole line ends: a line being written is not one yet. */
async function endOf(handle: FileHandle, size: number): Promise<number> {
  let end = size
  while (end > 0) {
    const from = Math.max(0, end - CHUNK)
    const at = (await bytesAt(handle, from, end - from)).lastIndexOf(0x0a)
    if (at >= 0) return from + at + 1
    end = from
  }
  return 0
}

async function bytesAt(handle: FileHandle, from: number, length: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length)
  let got = 0
  while (got < length) {
    const { bytesRead } = await handle.read(buffer, got, length - got, from + got)
    if (bytesRead === 0) break
    got += bytesRead
  }
  return buffer.subarray(0, got)
}

/** The pieces of a line, up to the most that is held. */
class Line {
  private pieces: Buffer[] = []
  length = 0

  add(piece: Buffer, where: 'front' | 'back'): void {
    this.length += piece.length
    if (this.length > LINE_MOST) this.pieces = []
    else if (where === 'back') this.pieces.push(piece)
    else this.pieces.unshift(piece)
  }

  /** What it holds, as events, and how much that is. */
  events(at: number, reader: WorkReader): { events: WorkEvent[]; size: number } {
    const items = this.items(reader)
    const events = items.map((item, index) => ({ ...item, n: at * PER_LINE + index }))
    return { events, size: items.length === 0 ? 0 : this.length }
  }

  private items(reader: WorkReader): WorkItem[] {
    if (this.length === 0) return []
    if (this.length > LINE_MOST)
      return [unread(`${megabytes(this.length)} in one line, which is too much to read`)]
    const bytes = this.pieces.length === 1 ? (this.pieces[0] as Buffer) : Buffer.concat(this.pieces)
    if (reader.skip?.(bytes.toString('latin1', 0, PEEK))) return []
    let items: WorkItem[]
    try {
      items = reader.read(bytes.toString('utf8')) ?? []
    } catch (err) {
      // Said in its place: a line nobody could read is not a line with nothing in it.
      const name = err instanceof Error ? err.name : 'an error'
      return [unread(`one line that could not be read (${name})`)]
    }
    if (items.length < THROUGH) return items
    const kept = items.slice(0, THROUGH - 1)
    return [
      ...kept,
      unread(`${items.length - kept.length} more in the same line, which is too much to read`),
    ]
  }
}

const megabytes = (bytes: number): string => `${Math.ceil(bytes / 1e6)} MB`
const unread = (what: string): WorkItem => ({
  kind: 'note',
  at: 0,
  about: 'unread',
  text: `the record has ${what}`,
})

/** Events after a number, oldest first. */
async function afterIn(
  handle: FileHandle,
  size: number,
  record: string,
  after: number,
  limit: number,
  reader: WorkReader,
): Promise<WorkPage> {
  const start = after === -1 ? 0 : placeOf(after).line
  const events: WorkEvent[] = []
  let count = 0
  let gathered = 0
  /** Where the next unread line starts. */
  let at = start
  let line = new Line()
  let from = start
  while (from < size) {
    const chunk = await bytesAt(handle, from, Math.min(CHUNK, size - from))
    if (chunk.length === 0) break
    from += chunk.length
    let cut = 0
    for (;;) {
      const end = chunk.indexOf(0x0a, cut)
      if (end < 0) break
      line.add(chunk.subarray(cut, end), 'back')
      const read = line.events(at, reader)
      for (const one of read.events) {
        events.push(one)
        // One up to the number was read only to know what it runs on into.
        if (one.n > after) count += 1
      }
      gathered += read.size
      at = from - chunk.length + end + 1
      cut = end + 1
      line = new Line()
      // Never in the middle of a message, whose next piece may be on the next line.
      if (!isPiece(events.at(-1)) && (count >= limit || gathered > GATHERED)) return done(at < size)
      if (at - start > TOGETHER) return done(true, true)
    }
    line.add(chunk.subarray(cut), 'back')
    if (at - start > REACH && !isPiece(events.at(-1))) return done(true)
  }
  // What is left is a line still being written: read when it is whole.
  return done(false)

  function done(more: boolean, asItIs = false): WorkPage {
    const { events: whole, open: last } = joined(events)
    const open = asItIs ? null : last
    const kept = whole.filter((one) => one.n > after && one !== open)
    const read = open === null ? throughTo(at) : throughTo(placeOf(open.n).line)
    // A run that goes on from what was already handed over is nothing new, and
    // neither is where it starts.
    const next = Math.max(after, kept.at(-1)?.n ?? -1, read)
    return { record, reset: false, events: kept, earlier: kept[0]?.n ?? null, next, more }
  }
}

/** Whether an event is a piece of something its reader puts together. */
function isPiece(one: WorkEvent | undefined): boolean {
  return one !== undefined && (one.kind === 'reply' || one.kind === 'thought') && one.part !== null
}

/**
 * Events in the lines before the byte `end`, which is the start of a line,
 * oldest first; `open` is the last of them where it is a message something has
 * to follow before it is whole.
 */
async function beforeIn(
  handle: FileHandle,
  end: number,
  limit: number,
  reader: WorkReader,
): Promise<{ events: WorkEvent[]; earlier: number | null; open: WorkEvent | null }> {
  if (end === 0 || limit <= 0) {
    return { events: [], earlier: end === 0 ? null : end * PER_LINE, open: null }
  }
  const newest: WorkEvent[][] = []
  /** The oldest event there is so far. */
  let head: WorkEvent | undefined
  let count = 0
  let gathered = 0
  /** Where the oldest line that is kept starts. */
  let kept = end
  let line = new Line()
  // The break that ends the last line is not one of its bytes.
  let to = end - 1
  const oldest = (at: number) => ({
    ...joined(newest.reverse().flat()),
    earlier: at === 0 ? null : at * PER_LINE,
  })
  const enough = () => count >= limit || gathered > GATHERED || end - kept > REACH
  /** Take one line; true where the page ends before it, or with it. */
  const take = (at: number): boolean => {
    const read = line.events(at, reader)
    line = new Line()
    if (enough()) {
      // Read only to find where the message at the head of the page starts.
      const last = read.events.at(-1)
      if (last !== undefined && !continues(last, head as WorkEvent)) return true
    }
    newest.push(read.events)
    head = read.events[0] ?? head
    count += read.events.length
    gathered += read.size
    kept = at
    return enough() && (!isPiece(head) || end - kept > TOGETHER)
  }
  while (to > 0) {
    const from = Math.max(0, to - CHUNK)
    const chunk = await bytesAt(handle, from, to - from)
    let cut = chunk.length
    for (;;) {
      const found = cut === 0 ? -1 : chunk.lastIndexOf(0x0a, cut - 1)
      if (found < 0) break
      line.add(chunk.subarray(found + 1, cut), 'front')
      cut = found
      if (take(from + found + 1)) return oldest(kept)
    }
    line.add(chunk.subarray(0, cut), 'front')
    to = from
  }
  take(0)
  return oldest(kept)
}

/** One line of JSON as an object, or null. */
export function objectIn(line: string): Record<string, unknown> | null {
  try {
    return objectOf(JSON.parse(line))
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
}

export function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const textOf = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** A moment as records write one, 0 where it does not say. */
export const workMoment = (value: unknown): number => momentOf(value)

/** How long a record is taken to be where it was last found. */
const FOUND_MS = 60_000

/**
 * Where a record was found, so following one is a look at a file and not a
 * search of every folder a harness keeps, twice a second. Looked for again
 * once it is gone, and once a minute.
 */
export class Found {
  private readonly found = new Map<string, { file: string; at: number }>()

  async at(key: string, look: () => Promise<string | null>): Promise<string | null> {
    const was = this.found.get(key)
    if (was !== undefined && Date.now() - was.at < FOUND_MS) {
      const there = await stat(was.file).catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return null
        throw err
      })
      if (there?.isFile()) return was.file
    }
    const file = await look()
    if (file === null) this.found.delete(key)
    else this.found.set(key, { file, at: Date.now() })
    return file
  }
}
