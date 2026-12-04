import { createHash } from 'node:crypto'
import type { Stats } from 'node:fs'
import { appendFile, type FileHandle, mkdir, open, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { linesFrom, tailOf } from '@tade/core/file-lines'
import type { ConversationFormat } from './conversation.ts'
import {
  CHECKED,
  forgetKept,
  type Kept,
  type KeptEntry,
  keptPath,
  readKept,
  writeKept,
} from './conversation-kept.ts'

// One conversation's record on disk, read the way replicating it needs: which
// entries it holds, and the n-th of them as a canonical line, without reading
// the whole of it again every time somebody asks.
//
// The orchestrator's record on a machine that has run it for a month is a few
// hundred megabytes, most of it the harness's own bookkeeping, and a look is
// taken before every turn. So this keeps, per entry, where its line starts and
// how long it is, its id, and the hash chain over the canonical lines up to it
// (`h_n = sha256(h_{n-1} ‖ line_n)`, as feeds have it) — and reads only what
// was appended since the last look. A record that shrank, or whose last bytes
// are not what they were, was rewritten under it, and is read again whole: the
// harness and the merge only ever append, so that is somebody else's doing and
// the honest answer is to start over rather than trust the numbers.
//
// The same reader serves a copy of another machine's record (`machines/<id>/
// conversation.jsonl`), whose lines are already canonical.
//
// **What was read is kept past a restart** (`conversation-kept.ts`), where a
// place to keep it is given: a start reads what was appended since, and the
// whole only where what was kept does not hold — said, with why
// (`opening`), because a start that reads 700 MB is one a turn waits for.
//
// **The entries stay on disk.** What is kept per entry is about 700 bytes of
// this process whatever the entry's length, so a conversation of 600 MB costs
// 80 MB here, and one entry is read back when it is asked for.

/** Where a chain starts, before any line. */
export const CONVERSATION_CHAIN_START = '0'.repeat(64)

/** The next link of the chain over canonical lines. */
export function conversationChain(h: string, line: string): string {
  return createHash('sha256').update(h).update('\n').update(line).digest('hex')
}

interface Held {
  offset: number
  length: number
  id: string
  /** The canonical line's digest: two records hold the same entry under an id where these agree. */
  digest: string
}

/** Where what was read of the records is kept past a restart, and by whom. */
export interface KeepRead {
  /** The folder (`conversationKeptDir`). */
  dir: string
  /** This machine's id: what another machine kept is not trusted here. */
  machine: string
  /** What could not be kept, once per record. */
  warn?: (text: string) => void
}

/** Why a record is read whole at a start, rather than from what was kept of it. */
export interface ReadWhole {
  why: string
  /** How long it is. */
  bytes: number
  /** Whether something was kept of it that did not hold, rather than nothing kept at all. */
  doubted: boolean
}

/** How often what was read is kept again while a record grows, at most, after its first. */
const KEEP_EVERY_MS = 60_000

/** How much more read than is kept has it kept again at once: about a second to read again. */
const KEEP_AFTER_BYTES = 16 * 1024 * 1024

/** How many entries picked across a kept read are read again to see it holds, beside its last ones. */
const SAMPLED = 16

/** An entry's place in a record, as pairing two records reads it. */
export interface HeldEntry {
  id: string
  digest: string
}

/**
 * A copy of a short string cut out of a line. V8 keeps the whole line alive
 * behind a slice of it, and a line here can be a megabyte.
 */
function own(text: string): string {
  return Buffer.from(text).toString()
}

export class ConversationRecord {
  readonly path: string
  private readonly format: ConversationFormat
  private held: Held[] = []
  private chain: string[] = [CONVERSATION_CHAIN_START]
  private known = new Map<string, number>()
  private named = new Map<string, string | null>()
  /** Where the first entry written at each moment (`ConversationLine.at`) is, by its place. */
  private written = new Map<string, number>()
  private size = 0
  private tail = ''
  private strange: string | null = null
  private life = 0
  private looking: Promise<unknown> = Promise.resolve()
  private readonly keep: KeepRead | null
  private opened: Promise<ReadWhole | null> | null = null
  /** How far what is kept on disk reaches, and when it was last written. */
  private keptSize = 0
  private keptAt = Number.NEGATIVE_INFINITY
  private keptTrouble = false

  constructor(path: string, format: ConversationFormat, keep?: KeepRead) {
    this.path = path
    this.format = format
    this.keep = keep ?? null
  }

  /** How many entries it holds. */
  get entries(): number {
    return this.held.length
  }

  /** Whether it holds an entry of this id. */
  has(id: string): boolean {
    return this.known.has(id)
  }

  /** Its entry at a place, counted from nought. */
  entryAt(place: number): HeldEntry | null {
    return this.held[place] ?? null
  }

  /** The digest of the entry it holds under an id, or null where it holds none. */
  digestOf(id: string): string | null {
    const place = this.known.get(id)
    return place === undefined ? null : (this.held[place]?.digest ?? null)
  }

  /** How many times it was begun again: what was counted over it before counts for nothing after. */
  get begun(): number {
    return this.life
  }

  /**
   * The files beside the record its entries name, each with where the first
   * entry to name it says it is here (null in a copy, whose lines say nowhere).
   */
  get beside(): ReadonlyMap<string, string | null> {
    return this.named
  }

  /** The chain over its first `n` canonical lines. */
  chainAt(n: number): string | null {
    return this.chain[n] ?? null
  }

  /**
   * The place of the first entry it holds written at `at`: a merge's copy of
   * an entry keeps when the original was written, so it finds the original.
   */
  placeOf(at: string): number | undefined {
    return at === '' ? undefined : this.written.get(at)
  }

  /** The first line of a shape its format does not know, in words; null while there is none. */
  get unknown(): string | null {
    return this.strange
  }

  /**
   * Read what was appended since the last look. A record that is not there
   * holds nothing; one that cannot be read throws. One look at a time, each
   * after the last, so each has seen everything written before it was asked.
   */
  look(): Promise<void> {
    const run = this.looking.then(() => this.lookNow())
    // How this look went is its own caller's; the next starts anyway.
    this.looking = Promise.allSettled([run])
    return run
  }

  /**
   * Taken up from what was kept of it, where that holds, before its first
   * look: why it will be read whole instead, or null where it will not be
   * (or nothing is kept, or there is nothing to read). Asked once; the first
   * look asks it too.
   */
  opening(): Promise<ReadWhole | null> {
    // A record that could not be looked at is its look's to throw, and the next look asks again.
    this.opened ??= this.takeUp().catch((err: unknown) => {
      this.opened = null
      throw err
    })
    return this.opened
  }

  private async lookNow(): Promise<void> {
    await this.opening()
    const found = await stat(this.path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!found) {
      await this.reset()
      return
    }
    if (found.size < this.size || !(await this.tailHolds())) await this.reset()
    if (found.size === this.size) return
    const from = this.size
    const handle = await open(this.path, 'r')
    try {
      // A last line without its newline is one still being written: read next time.
      this.size = await linesFrom(handle, this.size, found.size, (line, offset, length) =>
        this.take(line, offset, length),
      )
      this.tail = await tailOf(handle, this.size)
      // Read whole, or much of it, it is kept at once; growing, once a minute at most.
      const due =
        from === 0 ||
        this.size - this.keptSize >= KEEP_AFTER_BYTES ||
        Date.now() - this.keptAt >= KEEP_EVERY_MS
      if (this.keep && this.size > this.keptSize && due) await this.keepNow(handle, found)
    } finally {
      await handle.close()
    }
  }

  // ── What was read, kept past a restart ────────────────────────────────────

  private async takeUp(): Promise<ReadWhole | null> {
    const keep = this.keep
    if (!keep || this.size > 0) return null
    const found = await stat(this.path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!found || found.size === 0) return null
    const whole = (why: string, doubted = true): ReadWhole => ({
      why,
      bytes: found.size,
      doubted,
    })
    const kept = await readKept(keptPath(keep.dir, this.path)).catch(
      (err: unknown) => new Error(err instanceof Error ? err.message : String(err)),
    )
    if (kept === null) return whole('nothing was kept of reading it before', false)
    if (kept instanceof Error) {
      return whole(`what was kept of reading it before could not be read: ${kept.message}`)
    }
    if (kept.path !== this.path) return whole('what was kept of reading it was of another record')
    if (kept.machine !== keep.machine) {
      return whole('what was kept of reading it was written by another machine')
    }
    if (kept.dev !== found.dev || kept.ino !== found.ino) {
      return whole('it is not the file that was read before: it was put in place anew')
    }
    if (found.size < kept.size) return whole('it is shorter than when it was last read')
    const why = await this.holds(kept).catch(
      (err: unknown) => `it could not be read again where it was kept: ${String(err)}`,
    )
    if (why !== null) return whole(why)
    this.adopt(kept)
    return null
  }

  /**
   * Why what was kept of it no longer holds, or null where it does: its end
   * as it was, and the entries at its end and some picked across it read
   * again, made canonical again and linked into the chain as they were.
   */
  private async holds(kept: Kept): Promise<string | null> {
    const handle = await open(this.path, 'r')
    try {
      if ((await tailOf(handle, kept.size)) !== kept.tail) {
        return 'it was rewritten since it was last read'
      }
      if ((await checkOf(handle, kept.size)) !== kept.check) {
        return 'it was rewritten since it was last read'
      }
      const count = kept.entries.length
      const places = new Set<number>()
      for (let n = Math.max(0, count - SAMPLED); n < count; n++) places.add(n)
      for (let n = 0; n < SAMPLED && count > 0; n++) places.add(Math.floor(Math.random() * count))
      for (const place of places) {
        const one = kept.entries[place] as KeptEntry
        const before = place === 0 ? CONVERSATION_CHAIN_START : kept.entries[place - 1]?.chain
        const buffer = Buffer.alloc(one.length)
        const { bytesRead } = await handle.read(buffer, 0, one.length, one.offset)
        const read = this.format.read(buffer.toString('utf8', 0, bytesRead))
        if (
          read.kind !== 'entry' ||
          read.id !== one.id ||
          digestOf(read.text) !== one.digest ||
          conversationChain(before ?? '', read.text) !== one.chain
        ) {
          return 'what was kept of reading it does not agree with it any more'
        }
      }
      return null
    } finally {
      await handle.close()
    }
  }

  private adopt(kept: Kept): void {
    const held: Held[] = new Array(kept.entries.length)
    const chain: string[] = new Array(kept.entries.length + 1)
    chain[0] = CONVERSATION_CHAIN_START
    const known = new Map<string, number>()
    const written = new Map<string, number>()
    for (let n = 0; n < kept.entries.length; n++) {
      const { offset, length, id, digest, chain: link, at } = kept.entries[n] as KeptEntry
      held[n] = { offset, length, id, digest }
      chain[n + 1] = link
      known.set(id, n)
      if (at !== '') written.set(at, n)
    }
    this.held = held
    this.chain = chain
    this.known = known
    this.written = written
    this.named = new Map(kept.named)
    this.size = kept.size
    this.tail = kept.tail
    this.strange = kept.strange
    this.keptSize = kept.size
    this.keptAt = Date.now()
  }

  private async keepNow(handle: FileHandle, found: Stats): Promise<void> {
    const keep = this.keep
    if (!keep) return
    this.keptAt = Date.now()
    const first = new Map<number, string>()
    for (const [at, place] of this.written) first.set(place, at)
    const entries: KeptEntry[] = new Array(this.held.length)
    for (let n = 0; n < this.held.length; n++) {
      const { offset, length, id, digest } = this.held[n] as Held
      entries[n] = {
        offset,
        length,
        id,
        digest,
        chain: this.chain[n + 1] ?? '',
        at: first.get(n) ?? '',
      }
    }
    const size = this.size
    try {
      await writeKept(keptPath(keep.dir, this.path), {
        path: this.path,
        machine: keep.machine,
        dev: found.dev,
        ino: found.ino,
        size,
        tail: this.tail,
        check: await checkOf(handle, size),
        strange: this.strange,
        named: [...this.named],
        entries,
      })
      this.keptSize = size
    } catch (err) {
      if (this.keptTrouble) return
      this.keptTrouble = true
      keep.warn?.(
        `what was read of ${this.path} could not be kept, so the next start reads it whole: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  private take(line: string, offset: number, length: number): void {
    if (line.trim() === '') return
    const read = this.format.read(line)
    if (read.kind === 'kept') return
    if (read.kind === 'unknown') {
      this.strange ??= read.why
      return
    }
    // The same entry twice in one record is the harness's business; it is held once.
    if (this.known.has(read.id)) return
    const id = own(read.id)
    this.known.set(id, this.held.length)
    if (read.at !== '' && !this.written.has(read.at))
      this.written.set(own(read.at), this.held.length)
    this.held.push({ offset, length, id, digest: digestOf(read.text) })
    this.chain.push(conversationChain(this.chain.at(-1) ?? CONVERSATION_CHAIN_START, read.text))
    for (const one of read.beside ?? []) {
      if (!this.named.has(one.name))
        this.named.set(own(one.name), one.path === null ? null : own(one.path))
    }
  }

  private async reset(): Promise<void> {
    // What was kept of it is no longer so, and a start before it is kept again reads it whole.
    if (this.keep && this.keptSize > 0) {
      this.keptSize = 0
      await forgetKept(keptPath(this.keep.dir, this.path))
    }
    // Nothing held, nothing lost: a record not there yet is not begun again at every look.
    if (this.held.length > 0) this.life++
    this.held = []
    this.chain = [CONVERSATION_CHAIN_START]
    this.known = new Map()
    this.named = new Map()
    this.written = new Map()
    this.size = 0
    this.tail = ''
    this.strange = null
  }

  private async tailHolds(): Promise<boolean> {
    if (this.size === 0) return true
    const handle = await open(this.path, 'r')
    try {
      return (await tailOf(handle, this.size)) === this.tail
    } finally {
      await handle.close()
    }
  }

  /**
   * Its canonical lines from the `from`-th on, as many as fit in `bytes` — at
   * least one where there is one, however long, so a line longer than the
   * budget still goes.
   */
  async canonical(from: number, bytes = Number.POSITIVE_INFINITY): Promise<string[]> {
    const out: string[] = []
    if (from >= this.held.length) return out
    const handle = await open(this.path, 'r')
    try {
      let used = 0
      for (let n = from; n < this.held.length; n++) {
        const one = this.held[n] as Held
        if (out.length > 0 && used + one.length > bytes) break
        const buffer = Buffer.alloc(one.length)
        const { bytesRead } = await handle.read(buffer, 0, one.length, one.offset)
        if (bytesRead !== one.length)
          throw new Error(`${this.path} shrank under Tade as it read it`)
        const read = this.format.read(buffer.toString('utf8'))
        if (read.kind !== 'entry') throw new Error(`${this.path} changed under Tade as it read it`)
        out.push(read.text)
        used += one.length
      }
    } finally {
      await handle.close()
    }
    return out
  }

  /**
   * The canonical lines of the entries of these ids, in its order, as many as
   * fit in `bytes` — at least one where there is one — and which those were.
   * Reads those lines and no others.
   */
  async only(
    ids: Iterable<string>,
    bytes = Number.POSITIVE_INFINITY,
  ): Promise<{ ids: string[]; lines: string[] }> {
    const places: number[] = []
    for (const id of ids) {
      const place = this.known.get(id)
      if (place !== undefined) places.push(place)
    }
    places.sort((a, b) => a - b)
    const out: { ids: string[]; lines: string[] } = { ids: [], lines: [] }
    if (places.length === 0) return out
    const handle = await open(this.path, 'r')
    try {
      let used = 0
      for (const place of places) {
        const one = this.held[place] as Held
        if (out.lines.length > 0 && used + one.length > bytes) break
        const buffer = Buffer.alloc(one.length)
        const { bytesRead } = await handle.read(buffer, 0, one.length, one.offset)
        if (bytesRead !== one.length)
          throw new Error(`${this.path} shrank under Tade as it read it`)
        const read = this.format.read(buffer.toString('utf8'))
        if (read.kind !== 'entry') throw new Error(`${this.path} changed under Tade as it read it`)
        out.ids.push(one.id)
        out.lines.push(read.text)
        used += one.length
      }
    } finally {
      await handle.close()
    }
    return out
  }
}

/**
 * The records one process reads, kept past the orchestrator that reads them.
 * It is started again many times a day — its notes moved, its account did —
 * and each start used to read this machine's record and every copy again,
 * over a gigabyte, beside the last start's still held.
 */
export class ConversationRecords {
  private readonly keep: KeepRead | undefined
  private mine: { record: ConversationRecord; format: ConversationFormat } | null = null
  private readonly copies = new Map<
    string,
    { record: ConversationRecord; format: ConversationFormat }
  >()

  /** What is read is kept past a restart where `keep` says where (`conversation-kept.ts`). */
  constructor(keep?: KeepRead) {
    this.keep = keep
  }

  /** This machine's own record: one, so another path (its account moved) lets go of the last. */
  own(path: string, format: ConversationFormat): ConversationRecord {
    if (this.mine?.record.path !== path || this.mine.format !== format) {
      this.mine = { record: new ConversationRecord(path, format, this.keep), format }
    }
    return this.mine.record
  }

  /** The copy of another machine's record kept at `path`. */
  copy(path: string, format: ConversationFormat): ConversationRecord {
    const held = this.copies.get(path)
    if (held && held.format === format) return held.record
    const record = new ConversationRecord(path, format, this.keep)
    this.copies.set(path, { record, format })
    return record
  }
}

/** sha256 of the last `CHECKED` bytes before `size`, hex. */
async function checkOf(handle: FileHandle, size: number): Promise<string> {
  const from = Math.max(0, size - CHECKED)
  const buffer = Buffer.alloc(size - from)
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, from)
  return createHash('sha256').update(buffer.subarray(0, bytesRead)).digest('hex')
}

/** A canonical line's digest, short: two that differ are told apart, and no more is asked of it. */
function digestOf(text: string): string {
  return createHash('sha256').update(text).digest().toString('base64', 0, 16)
}

/** Lines appended to a record, made first where there is none. Each ends in a newline. */
export async function appendLines(path: string, lines: readonly string[]): Promise<void> {
  if (lines.length === 0) return
  await mkdir(dirname(path), { recursive: true })
  await appendFile(path, `${lines.join('\n')}\n`, { mode: 0o600 })
}

/** A record written whole, put in place at once so nothing reads half of it. */
export async function writeLines(path: string, lines: readonly string[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const writing = `${path}.writing`
  await writeFile(writing, lines.length > 0 ? `${lines.join('\n')}\n` : '', { mode: 0o600 })
  await rename(writing, path)
}
