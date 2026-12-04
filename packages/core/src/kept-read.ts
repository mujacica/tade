import type { BigIntStats } from 'node:fs'
import { type FileHandle, open, stat } from 'node:fs/promises'
import { linesFrom, tailOf } from './file-lines.ts'

// What a small file Tade looks at again and again said, kept against the file
// itself so that looking again at one that has not changed reads nothing.
//
// Measured on 4 Dec 2026 (REREADS.md, `what-else-tade-reads-again-and-again`):
// a 2 MB `checks.jsonl` last written the night before was read whole about
// 4,200 times a day (8.7 GB) by the batch look and `lookAtChecks`; every
// `task.yaml` was opened and parsed again on every 2 s status beat (376,000
// opens, 0.7 GB a day); `web-devices.jsonl` on every Desk request and every
// beat a stream was open. None of them had changed.
//
// **A stat is a claim, checked rather than trusted.** What was read stands
// while the file is the same file (device and inode), the same size, and its
// mtime and ctime to the nanosecond are what they were — and, like git's racy
// rule, only where it was read well after it was last changed: a write in the
// same clock tick as the read leaves every mark the same, so a file read within
// `RACY_MS` of its mtime is read again until that has passed.
//
// **A file of lines that only grew is read on from where it was**, once the
// bytes before that place are still what they were (`tailOf`). Anything else —
// another inode (a rename over it, as `writeRun` and a trim do), a shorter file,
// or the same file with other bytes where the read stopped — is read whole,
// and the answer says which (`Reread`), so a caller or a test can tell a file
// read whole because it was replaced from one read whole by mistake.

/** How long after its last change a file's marks are trusted: past any filesystem's clock tick. */
export const RACY_MS = 2_000

/** Why a file was read whole rather than kept or read on: it never was, or it is not what was read. */
export type Reread = 'first' | 'replaced' | 'shortened' | 'rewritten' | 'recent'

interface Marks {
  dev: bigint
  ino: bigint
  size: bigint
  mtimeNs: bigint
  ctimeNs: bigint
  /** When it was read, in ms: the marks stand only once this is `RACY_MS` past the mtime. */
  readAt: number
}

function marksOf(stats: BigIntStats, readAt: number): Marks {
  return {
    dev: stats.dev,
    ino: stats.ino,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    readAt,
  }
}

/** Whether a file whose stat is `now` is still what was read when it was `kept`. */
function unchanged(kept: Marks, now: BigIntStats): boolean {
  return (
    kept.dev === now.dev &&
    kept.ino === now.ino &&
    kept.size === now.size &&
    kept.mtimeNs === now.mtimeNs &&
    kept.ctimeNs === now.ctimeNs &&
    kept.readAt - Number(now.mtimeNs / 1_000_000n) >= RACY_MS
  )
}

/**
 * A file's marks written down, for a process that starts later to know the
 * file again by without reading it (`marksStand`). Numbers too big for JSON
 * are strings.
 */
export interface WrittenMarks {
  dev: string
  ino: string
  size: string
  mtimeNs: string
  ctimeNs: string
  readAt: number
}

/** What a stat said of a file at `readAt`, as it can be written down. */
export function writtenMarks(stats: BigIntStats, readAt: number): WrittenMarks {
  return {
    dev: String(stats.dev),
    ino: String(stats.ino),
    size: String(stats.size),
    mtimeNs: String(stats.mtimeNs),
    ctimeNs: String(stats.ctimeNs),
    readAt,
  }
}

/** Written marks as they were read back, or null for anything else. */
export function asWrittenMarks(value: unknown): WrittenMarks | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const whole = (one: unknown): one is string => typeof one === 'string' && /^\d+$/.test(one)
  if (!whole(raw.dev) || !whole(raw.ino) || !whole(raw.size)) return null
  if (!whole(raw.mtimeNs) || !whole(raw.ctimeNs)) return null
  if (typeof raw.readAt !== 'number' || !Number.isFinite(raw.readAt)) return null
  const { dev, ino, size, mtimeNs, ctimeNs, readAt } = raw
  return { dev, ino, size, mtimeNs, ctimeNs, readAt }
}

/**
 * Whether a file whose stat is `now` is still the one the marks were written
 * of: the same rule as a kept read's, racy window included.
 */
export function marksStand(written: WrittenMarks, now: BigIntStats): boolean {
  return unchanged(
    {
      dev: BigInt(written.dev),
      ino: BigInt(written.ino),
      size: BigInt(written.size),
      mtimeNs: BigInt(written.mtimeNs),
      ctimeNs: BigInt(written.ctimeNs),
      readAt: written.readAt,
    },
    now,
  )
}

/** How many files one keeper holds: past it the one read longest ago is let go. */
const MOST = 4_096

function remember<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > MOST) map.delete(map.keys().next().value as string)
}

const absent = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT'

/** What a stat says, or null where there is no file. Anything else is thrown. */
async function statOf(path: string): Promise<BigIntStats | null> {
  try {
    return await stat(path, { bigint: true })
  } catch (err) {
    if (absent(err)) return null
    throw err
  }
}

async function opened(path: string): Promise<FileHandle | null> {
  try {
    return await open(path, 'r')
  } catch (err) {
    if (absent(err)) return null
    throw err
  }
}

/**
 * One file, parsed whole, kept until its marks change. `read` answers null
 * where there is no file and throws what reading it threw; the value is the
 * parser's, handed out as the same object each time — so a caller that changes
 * what it was given clones it first (`copy`).
 */
export class KeptFile<T> {
  private readonly kept = new Map<string, { marks: Marks; value: T }>()
  private readonly parse: (text: string) => T
  private readonly copy: (value: T) => T
  private readonly clock: () => number

  constructor(
    parse: (text: string) => T,
    copy: (value: T) => T = (value) => value,
    clock: () => number = Date.now,
  ) {
    this.parse = parse
    this.copy = copy
    this.clock = clock
  }

  async read(path: string): Promise<{ value: T; whole: Reread | null } | null> {
    const kept = this.kept.get(path)
    if (kept) {
      const now = await statOf(path)
      if (now === null) {
        this.kept.delete(path)
        return null
      }
      if (unchanged(kept.marks, now)) return { value: this.copy(kept.value), whole: null }
    }
    const handle = await opened(path)
    if (handle === null) {
      this.kept.delete(path)
      return null
    }
    try {
      const readAt = this.clock()
      const stats = await handle.stat({ bigint: true })
      const value = this.parse(await handle.readFile('utf8'))
      remember(this.kept, path, { marks: marksOf(stats, readAt), value })
      return { value: this.copy(value), whole: kept ? whyWhole(kept.marks, stats) : 'first' }
    } finally {
      await handle.close()
    }
  }

  /** Let go of everything kept. */
  forget(): void {
    this.kept.clear()
  }
}

function whyWhole(kept: Marks, now: BigIntStats): Reread {
  if (kept.dev !== now.dev || kept.ino !== now.ino) return 'replaced'
  if (now.size < kept.size) return 'shortened'
  if (now.size === kept.size && now.mtimeNs === kept.mtimeNs && now.ctimeNs === kept.ctimeNs) {
    return 'recent'
  }
  return 'rewritten'
}

interface KeptLinesOf<T> {
  marks: Marks
  /** Where the last whole line read ended. */
  offset: number
  /** The bytes before `offset`, which say whether the file is still the one read. */
  tail: string
  /** Each line that was not blank, parsed; null where the parser could not. */
  items: (T | null)[]
}

/**
 * A file of lines, each parsed by itself, kept until its marks change and read
 * on from the last whole line where it only grew. `read` answers each line
 * that is not blank, in order, parsed — null where the parser said it could
 * not — or null where there is no file, and throws what reading it threw.
 *
 * A last line with no newline yet is parsed and answered, as reading the whole
 * text and splitting it would, but never kept: it is read again until it ends.
 */
export class KeptLines<T> {
  private readonly kept = new Map<string, KeptLinesOf<T>>()
  private readonly parse: (line: string) => T | null
  private readonly clock: () => number

  constructor(parse: (line: string) => T | null, clock: () => number = Date.now) {
    this.parse = parse
    this.clock = clock
  }

  async read(path: string): Promise<{ items: (T | null)[]; whole: Reread | null } | null> {
    const kept = this.kept.get(path)
    if (kept) {
      const now = await statOf(path)
      if (now === null) {
        this.kept.delete(path)
        return null
      }
      if (unchanged(kept.marks, now) && Number(now.size) === kept.offset) {
        return { items: kept.items.slice(), whole: null }
      }
    }
    const handle = await opened(path)
    if (handle === null) {
      this.kept.delete(path)
      return null
    }
    try {
      const readAt = this.clock()
      const stats = await handle.stat({ bigint: true })
      const size = Number(stats.size)
      let whole: Reread | null = kept ? whyWhole(kept.marks, stats) : 'first'
      let from = 0
      let items: (T | null)[] = []
      // Read on only where it grew: the same size with other marks, or the same
      // marks too soon after a change, may be other bytes anywhere in it.
      if (
        kept &&
        whole === 'rewritten' &&
        stats.size > kept.marks.size &&
        (await tailOf(handle, kept.offset)) === kept.tail
      ) {
        whole = null
        from = kept.offset
        items = kept.items.slice()
      }
      const offset = await linesFrom(handle, from, size, (text) => {
        if (text.trim() !== '') items.push(this.parse(text))
      })
      remember(this.kept, path, {
        marks: marksOf(stats, readAt),
        offset,
        tail: await tailOf(handle, offset),
        items: items.slice(),
      })
      if (offset < size) {
        const rest = Buffer.alloc(size - offset)
        await handle.read(rest, 0, rest.length, offset)
        const text = rest.toString('utf8')
        if (text.trim() !== '') items.push(this.parse(text))
      }
      return { items, whole }
    } finally {
      await handle.close()
    }
  }

  /** Let go of everything kept. */
  forget(): void {
    this.kept.clear()
  }
}
