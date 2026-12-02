import { createHash } from 'node:crypto'
import { appendFile, mkdir, open, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { linesFrom, tailOf } from '@tade/core/file-lines'
import type { ConversationFormat } from './conversation.ts'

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

  constructor(path: string, format: ConversationFormat) {
    this.path = path
    this.format = format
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

  private async lookNow(): Promise<void> {
    const found = await stat(this.path).catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!found) {
      this.reset()
      return
    }
    if (found.size < this.size || !(await this.tailHolds())) this.reset()
    if (found.size === this.size) return
    const handle = await open(this.path, 'r')
    try {
      // A last line without its newline is one still being written: read next time.
      this.size = await linesFrom(handle, this.size, found.size, (line, offset, length) =>
        this.take(line, offset, length),
      )
      this.tail = await tailOf(handle, this.size)
    } finally {
      await handle.close()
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

  private reset(): void {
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
  private mine: { record: ConversationRecord; format: ConversationFormat } | null = null
  private readonly copies = new Map<
    string,
    { record: ConversationRecord; format: ConversationFormat }
  >()

  /** This machine's own record: one, so another path (its account moved) lets go of the last. */
  own(path: string, format: ConversationFormat): ConversationRecord {
    if (this.mine?.record.path !== path || this.mine.format !== format) {
      this.mine = { record: new ConversationRecord(path, format), format }
    }
    return this.mine.record
  }

  /** The copy of another machine's record kept at `path`. */
  copy(path: string, format: ConversationFormat): ConversationRecord {
    const held = this.copies.get(path)
    if (held && held.format === format) return held.record
    const record = new ConversationRecord(path, format)
    this.copies.set(path, { record, format })
    return record
  }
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
