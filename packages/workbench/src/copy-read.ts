import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// What was read of a copy of another machine's journal (`machines/<id>/
// events.jsonl`), kept in Tade's home past a restart, so a start reads what the
// copy grew by rather than all of it (`FeedFile`, `CopyLines`).
//
// A hub's copy of a busy laptop's journal was 361 MB and 977,000 lines on
// 4 December, and every start read it whole twice: once for the exchange's
// chain over it (2.7 s, a sha256 a line) and once for the lines the briefing
// and the queue's waits ask about (`REREADS.md`, item 3). What is kept is what
// each reader holds — for the chain, a mark every few dozen lines of where its
// reading stood, 56 bytes (`MARK_LINES`); for the lines of the kinds a reader
// keeps, the place and length of each, 12 — **appended as the copy grows**,
// never written whole again while it is the same file, because the copy grows
// every few seconds. Measured on a reflinked copy of that one: the chain
// 3.2 s → 0.3 s (when it kept a record a line, a 51 MB read), the briefing's
// lines 1.9 s → 0.4 s.
//
// **It is only ever a claim to check, never trusted for itself**: a copy that
// is another file (its device and inode), shorter than what was kept, or whose
// lines at the places kept are not what was kept of them, is read whole, and
// what was kept begins again. What follows its last mark is read again every
// start, and some stretches picked across it, so a line changed in place
// further back is found only where it is in one of those picked; Tade only
// ever appends to a copy. Backups
// leave the folder out (`LEFT_OUT`).
//
// A machine's own journal is read the same way for its chain (`Feeds.own`),
// since the laptop's own was that same 361 MB. Its chain covers only the lines
// that travel, so what is kept is for the names that travel now: a Tade that
// sends other kinds reads it whole once. Compaction puts the journal in place
// anew, which is read whole without a word — it is not a doubt about anything.

/** What a kept read starts with: another start is read whole. */
const MAGIC = 'TADECOPY'
/** Its shape: another is read whole and begun again. */
const VERSION = 1
/** The header: magic, version, record size, the copy's device and inode, and what is kept of it. */
const HEAD = 8 + 4 + 4 + 8 + 8 + 32

/** Why what was kept is not of the file there now. */
const ANEW = 'it is not the file that was read before: it was put in place anew'

/** Where a home keeps what was read of the copies of other machines' journals, and of its own (`own.chain`). */
export function copiesReadDir(home: string): string {
  return join(home, 'copies-read')
}

/** Why what was kept is not taken up: `doubted` where something was kept and did not hold. */
export interface NotKept {
  why: string
  doubted: boolean
}

/**
 * Fixed-size records about one file, appended as it is read: kept for that
 * file alone (its device and inode) and for one way of reading it (`what`),
 * so a reader that keeps other kinds of lines never takes up another's.
 */
export class KeptRecords {
  readonly path: string
  private readonly size: number
  private readonly what: Buffer
  private readonly warn: ((text: string) => void) | undefined
  /** The file the records on disk are of, and how many there are; null where none are trusted. */
  private of: { dev: number; ino: number; count: number } | null = null
  private troubled = false
  private queue: Promise<void> = Promise.resolve()
  /** How many times the reader began again: a write begun before that does not count. */
  private life = 0
  /** Whether the file is put in place anew in the ordinary course, as compaction does to the journal: then that is not said. */
  private readonly renewed: boolean

  constructor(
    path: string,
    size: number,
    what: string,
    warn?: (text: string) => void,
    opts: { renewed?: boolean } = {},
  ) {
    this.path = path
    this.size = size
    this.what = createHash('sha256').update(what).digest()
    this.warn = warn
    this.renewed = opts.renewed ?? false
  }

  /** The records kept of this file, whole ones only, or why there are none to take up. */
  async load(file: Stats): Promise<Buffer | NotKept> {
    const bytes = await readFile(this.path).catch((err: NodeJS.ErrnoException) => {
      // Not there, or no folder to be in: nothing was kept, which is no trouble of its own.
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
      return err
    })
    if (bytes === null) return { why: 'nothing was kept of reading it before', doubted: false }
    if (bytes instanceof Error) {
      return {
        why: `what was kept of reading it could not be read: ${bytes.message}`,
        doubted: true,
      }
    }
    const why = this.headWrong(bytes, file)
    if (why !== null) return { why, doubted: !(this.renewed && why === ANEW) }
    // A record cut short is a write that did not finish: what follows it would not line up.
    if ((bytes.length - HEAD) % this.size !== 0) {
      return { why: 'what was kept of reading it was not written whole', doubted: true }
    }
    const records = bytes.subarray(HEAD)
    this.of = { dev: file.dev, ino: file.ino, count: records.length / this.size }
    return records
  }

  private headWrong(bytes: Buffer, file: Stats): string | null {
    if (bytes.length < HEAD || bytes.toString('latin1', 0, 8) !== MAGIC) {
      return 'what was kept of reading it is not a kept read'
    }
    if (bytes.readUInt32LE(8) !== VERSION || bytes.readUInt32LE(12) !== this.size) {
      return 'what was kept of reading it was kept by another version of Tade'
    }
    if (bytes.readDoubleLE(16) !== file.dev || bytes.readDoubleLE(24) !== file.ino) {
      return ANEW
    }
    if (!bytes.subarray(32, HEAD).equals(this.what)) {
      return 'what was kept of reading it was kept for other lines'
    }
    return null
  }

  /**
   * What the reader holds now, kept: the records after those already kept for
   * this file appended, and all of them written again where those are not
   * this file's or are more than it holds. `count` is how many it holds when
   * this runs, and `encode` writes its record `n` at `at`. One at a time, and
   * never throws: what could not be kept is let go of and said once, and the
   * next start reads the copy whole.
   */
  keep(
    file: { dev: number; ino: number },
    count: () => number,
    encode: (n: number, out: Buffer, at: number) => void,
  ): Promise<void> {
    const run = this.queue.then(() => this.keepNow(file, count(), encode))
    this.queue = run
    return run
  }

  /** What was taken up did not hold, and why, said once: the copy is read whole and kept anew. */
  doubt(why: string): void {
    this.again()
    this.warn?.(why)
  }

  /** The reader began again from the start of the file: what is kept is written whole next time. */
  again(): void {
    this.life++
    this.of = null
  }

  private async keepNow(
    file: { dev: number; ino: number },
    to: number,
    encode: (n: number, out: Buffer, at: number) => void,
  ): Promise<void> {
    const life = this.life
    const of = this.of
    const appending = of !== null && of.dev === file.dev && of.ino === file.ino && of.count <= to
    const first = appending ? of.count : 0
    if (appending && first === to) return
    const out = Buffer.alloc((appending ? 0 : HEAD) + (to - first) * this.size)
    let at = 0
    if (!appending) {
      at = out.write(MAGIC, 0, 'latin1')
      at = out.writeUInt32LE(VERSION, at)
      at = out.writeUInt32LE(this.size, at)
      at = out.writeDoubleLE(file.dev, at)
      at = out.writeDoubleLE(file.ino, at)
      at += this.what.copy(out, at)
    }
    for (let n = first; n < to; n++, at += this.size) encode(n, out, at)
    // Not trusted while it is written: a write that fails part way leaves nothing to append to.
    this.of = null
    const writing = `${this.path}.${process.pid}.writing`
    try {
      await mkdir(join(this.path, '..'), { recursive: true })
      if (appending) await appendFile(this.path, out)
      else {
        await writeFile(writing, out, { mode: 0o600 })
        await rename(writing, this.path)
      }
      if (life === this.life) this.of = { dev: file.dev, ino: file.ino, count: to }
    } catch (err) {
      // What is there may be part of a write: let go of it, and of a whole one half made.
      const left = await Promise.all([
        rm(this.path, { force: true }),
        rm(writing, { force: true }),
      ]).then(
        () => '',
        (gone: unknown) => `; what was kept before could not be removed either: ${String(gone)}`,
      )
      if (this.troubled) return
      this.troubled = true
      this.warn?.(
        `what was read of ${this.path} could not be kept, so the next start reads it whole: ${err instanceof Error ? err.message : String(err)}${left}`,
      )
    }
  }
}
