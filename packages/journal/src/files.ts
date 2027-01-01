import { createHash } from 'node:crypto'
import { closeSync, createReadStream, openSync, readSync } from 'node:fs'
import { type FileHandle, mkdir, open, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { CHAIN_START, chainNext } from '@tade/core/feeds'
import { isSample } from '@tade/core/journal'
import { rename } from '@tade/core/rename'
import type { Position } from '@tade/journal-index-core'
import {
  eventOf,
  lineOf,
  Manifest,
  SEGMENT_MAX_BYTES,
  type SegmentEntry,
  sealsBefore,
  segmentName,
  segmentNumber,
} from './segments.ts'

// The segments of one journal on the disk: the manifest, the open segment and
// its descriptor, reading a line where the index says it is, and rewriting a
// sealed one. It knows nothing of the index, the clock or who is listening —
// that is `journal.ts` — so a node's copy held on the master (`held.ts`) is
// kept by the same code as the master's own journal.
//
// **What an open finds.** The newest segment is read to its end: a line cut
// short by a crash was never answered for, since nothing is answered before its
// batch is on the disk, so it is cut off and counted; a whole line that is not
// an event is kept where it is and counted, never deleted. The sealed segments
// are taken at the manifest's word. With no manifest, every segment is read
// once to make one again.

export const MANIFEST = 'segments.json'

/** One line read from a segment, with where it is. */
export interface Scanned {
  event: TadeEvent
  line: string
  at: Position
}

/** What opening a journal's files found that somebody should be told. */
export interface Recovered {
  /** Bytes of a last line cut short by a crash, taken off the end. */
  tornBytes: number
  /** Whole lines that are not events, left where they are. */
  corrupt: number
  /** The manifest was missing or would not read, and was made again from the segments. */
  remade: string | null
  /** Segments the manifest names that are not on the disk. */
  missing: number[]
}

export interface SegmentFilesOptions {
  /** Sealed once it would pass this; 256 MB unless a test says less. */
  maxBytes?: number
  /** For the dates written into the manifest. */
  clock?: () => number
}

/** A segment number that is not one this journal has: named, so a read can tell it from a bad line. */
/** Whether an error is the system's, with this code: what a look decides on before it carries on. */
export function isErrno(cause: unknown, code: string): boolean {
  return (cause as NodeJS.ErrnoException | null)?.code === code
}

export class SegmentGone extends Error {
  constructor(dir: string, n: number) {
    super(`segment ${n} of the journal at ${dir} is not there`)
    this.name = 'SegmentGone'
  }
}

/** A position that did not hold the line the index said it would. */
export class StaleRead extends Error {
  constructor(at: Position, seq: number) {
    super(`segment ${at.seg} at ${at.off} did not hold line ${seq}`)
    this.name = 'StaleRead'
  }
}

async function writeAtomically(path: string, text: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`
  const fh = await open(tmp, 'w', 0o600)
  try {
    await fh.writeFile(text)
    await fh.datasync()
  } finally {
    await fh.close()
  }
  await rename(tmp, path)
}

/** Every line of a file with where it starts, and the bytes after the last newline. */
async function* linesOf(
  path: string,
): AsyncGenerator<{ line: string; off: number; len: number }, number> {
  let off = 0
  let rest = Buffer.alloc(0)
  for await (const chunk of createReadStream(path, {
    highWaterMark: 1 << 20,
  }) as AsyncIterable<Buffer>) {
    let buf = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk
    let start = 0
    for (;;) {
      const nl = buf.indexOf(10, start)
      if (nl < 0) break
      yield { line: buf.toString('utf8', start, nl), off: off + start, len: nl - start }
      start = nl + 1
    }
    off += start
    buf = buf.subarray(start)
    rest = Buffer.from(buf)
  }
  return rest.length
}

/**
 * Lines read where the index says they are, and nothing else: what reading a
 * journal beside its writer needs (`tade server log`), and what the writer's
 * own files read with.
 */
export class SegmentReader {
  readonly dir: string
  private readonly readers = new Map<number, number>()

  constructor(dir: string) {
    this.dir = dir
  }

  pathOf(n: number): string {
    return join(this.dir, segmentName(n))
  }

  /**
   * The line at a position, read where it lies. Synchronous on purpose: a read
   * is a hundred positioned reads from a warm page cache, and a turn of the
   * thread pool for each costs more than the reads.
   */
  readAt(at: Position): string {
    let fd = this.readers.get(at.seg)
    if (fd === undefined) {
      try {
        fd = openSync(this.pathOf(at.seg), 'r')
      } catch {
        throw new SegmentGone(this.dir, at.seg)
      }
      this.readers.set(at.seg, fd)
    }
    const buf = Buffer.allocUnsafe(at.len)
    const read = readSync(fd, buf, 0, at.len, at.off)
    return buf.toString('utf8', 0, read)
  }

  /** Let go of a segment's reader, after it was rewritten, so the next read opens the new file. */
  forgetReader(n: number): void {
    const fd = this.readers.get(n)
    if (fd === undefined) return
    this.readers.delete(n)
    try {
      closeSync(fd)
    } catch (cause) {
      // Already closed is nothing held; anything else is said.
      if (!isErrno(cause, 'EBADF')) throw cause
    }
  }

  /** Let go of every reader. */
  closeReaders(): void {
    for (const n of [...this.readers.keys()]) this.forgetReader(n)
  }
}

export class SegmentFiles extends SegmentReader {
  manifest: Manifest
  /** The highest `seq` in the files, or the manifest's if higher. */
  seq: number
  /** The chain after the last line written. */
  chain: string
  private readonly maxBytes: number
  private readonly clock: () => number
  private fh: FileHandle | null = null

  private constructor(dir: string, manifest: Manifest, opts: SegmentFilesOptions) {
    super(dir)
    this.manifest = manifest
    this.seq = manifest.seq
    this.chain = CHAIN_START
    this.maxBytes = opts.maxBytes ?? SEGMENT_MAX_BYTES
    this.clock = opts.clock ?? Date.now
  }

  /** The segment being written. */
  get open(): SegmentEntry {
    return this.manifest.segments.at(-1)!
  }

  /**
   * Open a journal's files for writing, made where there are none. The
   * caller holds whatever makes it the one writer.
   */
  static async open(
    dir: string,
    opts: SegmentFilesOptions = {},
  ): Promise<{ files: SegmentFiles; recovered: Recovered }> {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const clock = opts.clock ?? Date.now
    const recovered: Recovered = { tornBytes: 0, corrupt: 0, remade: null, missing: [] }
    const text = await readFile(join(dir, MANIFEST), 'utf8').catch((cause: unknown) => {
      if (isErrno(cause, 'ENOENT')) return null
      throw cause
    })
    let manifest: Manifest | null = null
    if (text !== null) {
      try {
        manifest = Manifest.parse(JSON.parse(text))
      } catch (cause) {
        recovered.remade = `the manifest would not read (${cause instanceof Error ? cause.message.split('\n')[0] : String(cause)})`
      }
    }
    const numbers = (await readdir(dir))
      .map(segmentNumber)
      .filter((n): n is number => n !== null)
      .sort((a, b) => a - b)
    if (manifest === null) {
      if (numbers.length > 0 && recovered.remade === null)
        recovered.remade = 'the manifest was missing'
      manifest = await remake(dir, numbers, clock)
    }
    const files = new SegmentFiles(dir, manifest, opts)
    for (const entry of manifest.segments) {
      if (entry.sealed !== null && !numbers.includes(entry.n)) recovered.missing.push(entry.n)
    }
    // A crash between sealing one and writing the next leaves every segment sealed.
    if (files.open.sealed !== null) files.manifest.segments.push(files.next(files.open.chainOut!))
    const measured = await files.measureOpen()
    recovered.tornBytes = measured.torn
    recovered.corrupt = measured.corrupt
    files.fh = await open(files.pathOf(files.open.n), 'a', 0o600)
    if (measured.torn > 0) await files.fh.truncate(files.open.bytes)
    await files.writeManifest()
    return { files, recovered }
  }

  /** A new open segment after the newest, beginning at a chain. */
  private next(chainIn: string): SegmentEntry {
    const at = new Date(this.clock()).toISOString()
    return {
      n: (this.manifest.segments.at(-1)?.n ?? 0) + 1,
      month: at.slice(0, 7),
      opened: at,
      sealed: null,
      first: null,
      last: null,
      lines: 0,
      bytes: 0,
      chainIn,
      chainOut: null,
      compacted: null,
    }
  }

  /** Read the open segment to its end: its lines, bytes, seq range and chain. */
  private async measureOpen(): Promise<{ torn: number; corrupt: number }> {
    const entry = this.open
    let chain = entry.chainIn
    let corrupt = 0
    let lines = 0
    let bytes = 0
    entry.first = null
    entry.last = null
    const path = this.pathOf(entry.n)
    const size = await stat(path).then(
      (s) => s.size,
      (cause: unknown) => {
        if (isErrno(cause, 'ENOENT')) return 0
        throw cause
      },
    )
    if (size > 0) {
      const walk = linesOf(path)
      for (;;) {
        const next = await walk.next()
        if (next.done) break
        const { line, off, len } = next.value
        bytes = off + len + 1
        const event = eventOf(line)
        if (event === null) {
          corrupt++
          continue
        }
        lines++
        entry.first ??= event.seq
        entry.last = event.seq
        if (event.seq > this.seq) this.seq = event.seq
        if (!isSample(event)) chain = chainNext(chain, line)
      }
    }
    entry.lines = lines
    entry.bytes = bytes
    this.chain = chain
    for (const one of this.manifest.segments)
      if (one.last !== null && one.last > this.seq) this.seq = one.last
    return { torn: size - bytes, corrupt }
  }

  async writeManifest(): Promise<void> {
    this.manifest.seq = Math.max(this.manifest.seq, this.seq)
    await writeAtomically(join(this.dir, MANIFEST), `${JSON.stringify(this.manifest, null, 1)}\n`)
  }

  /**
   * Write one batch of lines, sealing the open segment first where the rule
   * says so. Each line is given with its `seq` and whether it is chained, and
   * where it went is handed back. Nothing is on the disk for certain until
   * `sync`. A write that fails is taken back off the end, so no torn line is
   * left for the next batch to follow.
   */
  async append(
    batch: readonly { line: string; seq: number; chained: boolean }[],
    month: string,
  ): Promise<Position[]> {
    if (!this.fh) throw new Error(`the journal at ${this.dir} is closed`)
    const buffers = batch.map((one) => Buffer.from(`${one.line}\n`, 'utf8'))
    const size = buffers.reduce((sum, one) => sum + one.length, 0)
    if (sealsBefore(this.open, { month, bytes: size }, this.maxBytes)) await this.seal()
    const entry = this.open
    if (entry.lines === 0) entry.month = month
    const before = entry.bytes
    try {
      await this.fh.writev(buffers)
    } catch (cause) {
      await this.fh.truncate(before).catch((also: unknown) => {
        throw new AggregateError(
          [cause, also],
          `${String(cause)}; and the part written could not be cut off again (${String(also)}): it is, as a torn tail, when the journal next opens`,
        )
      })
      throw cause
    }
    const at: Position[] = []
    let off = before
    for (const [i, one] of batch.entries()) {
      const len = buffers[i]!.length - 1
      at.push({ seg: entry.n, off, len })
      off += len + 1
      entry.first ??= one.seq
      entry.last = one.seq
      if (one.seq > this.seq) this.seq = one.seq
      if (one.chained) this.chain = chainNext(this.chain, one.line)
    }
    entry.lines += batch.length
    entry.bytes = off
    return at
  }

  /** Make what was written durable. */
  async sync(): Promise<void> {
    await this.fh?.datasync()
  }

  /** Seal the open segment and begin the next: both written down before anything goes in it. */
  async seal(): Promise<void> {
    const entry = this.open
    await this.fh?.datasync()
    await this.fh?.close()
    this.fh = null
    entry.sealed = new Date(this.clock()).toISOString()
    entry.chainOut = this.chain
    this.manifest.segments.push(this.next(this.chain))
    await this.writeManifest()
    this.fh = await open(this.pathOf(this.open.n), 'a', 0o600)
  }

  /**
   * Every line after a `seq`, in order, with where it is: the sealed segments
   * wholly at or before it are skipped by the manifest's word. What catching
   * an index up, and rebuilding one, read.
   */
  async *scan(after = 0): AsyncGenerator<Scanned> {
    for (const entry of this.manifest.segments) {
      if (entry.last !== null && entry.last <= after && entry.sealed !== null) continue
      if (entry.first === null && entry.sealed !== null) continue
      const path = this.pathOf(entry.n)
      const exists = await stat(path).then(
        () => true,
        (cause: unknown) => {
          if (isErrno(cause, 'ENOENT')) return false
          throw cause
        },
      )
      if (!exists) continue
      const limit = entry.sealed === null ? entry.bytes : Number.POSITIVE_INFINITY
      for await (const { line, off, len } of linesOf(path)) {
        if (off >= limit) break
        const event = eventOf(line)
        if (event === null || event.seq <= after) continue
        yield { event, line, at: { seg: entry.n, off, len } }
      }
    }
  }

  /** The chain just before a `seq`: from where its segment began, along the lines before it. */
  async chainBefore(seq: number): Promise<string> {
    let entry: SegmentEntry | undefined
    for (const one of this.manifest.segments) {
      if (one.first !== null && one.first <= seq) entry = one
    }
    if (entry === undefined) return CHAIN_START
    if (entry.sealed !== null && entry.last !== null && entry.last < seq) return entry.chainOut!
    let chain = entry.chainIn
    for await (const { line } of linesOf(this.pathOf(entry.n))) {
      const event = eventOf(line)
      if (event === null) continue
      if (event.seq >= seq) break
      if (!isSample(event)) chain = chainNext(chain, line)
    }
    return chain
  }

  /**
   * Write a sealed segment again with only the lines `keep` says, and hand back
   * where each kept line now is. Written beside it, made durable, then renamed
   * over it, so a crash leaves one whole file or the other. The sha256 of both
   * goes into the record of the rewrite.
   */
  async rewrite(
    n: number,
    keep: (event: TadeEvent) => boolean,
    /**
     * A kept line written otherwise — erasure's blanking of one person's
     * words, and nothing else — or null to leave it as it is. Only a sealed
     * segment, and never its `seq`.
     */
    edit?: (event: TadeEvent) => TadeEvent | null,
  ): Promise<{
    kept: Scanned[]
    dropped: Record<string, number>
    /** How many kept lines `edit` wrote otherwise. */
    edited: number
    before: { bytes: number; sha256: string }
    after: { bytes: number; sha256: string }
  } | null> {
    const entry = this.manifest.segments.find((one) => one.n === n)
    if (!entry || entry.sealed === null)
      throw new Error(`segment ${n} is not sealed, so it is not rewritten`)
    const path = this.pathOf(n)
    const whole = await readFile(path)
    const kept: Scanned[] = []
    const dropped: Record<string, number> = {}
    let edited = 0
    const parts: Buffer[] = []
    let start = 0
    let off = 0
    while (start < whole.length) {
      let nl = whole.indexOf(10, start)
      if (nl < 0) nl = whole.length
      const line = whole.toString('utf8', start, nl)
      const event = eventOf(line)
      if (event !== null && !keep(event)) {
        dropped[event.type] = (dropped[event.type] ?? 0) + 1
      } else {
        const changed = event !== null && edit ? edit(event) : null
        if (changed !== null && changed.seq !== event?.seq)
          throw new Error(`an edit of segment ${n} may not move a line's seq`)
        const text = changed === null ? line : lineOf(changed)
        const bytes = changed === null ? whole.subarray(start, nl) : Buffer.from(text, 'utf8')
        if (changed !== null) edited++
        parts.push(bytes, Buffer.from('\n'))
        const now = changed ?? event
        if (now !== null)
          kept.push({ event: now, line: text, at: { seg: n, off, len: bytes.length } })
        off += bytes.length + 1
      }
      start = nl + 1
    }
    const sha = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')
    const before = { bytes: whole.length, sha256: sha(whole) }
    if (Object.keys(dropped).length === 0 && edited === 0) return null
    const body = Buffer.concat(parts)
    const tmp = `${path}.rewrite`
    const fh = await open(tmp, 'w', 0o600)
    try {
      await fh.writeFile(body)
      await fh.datasync()
    } finally {
      await fh.close()
    }
    await rename(tmp, path)
    this.forgetReader(n)
    entry.lines = kept.length
    entry.bytes = body.length
    return { kept, dropped, edited, before, after: { bytes: body.length, sha256: sha(body) } }
  }

  /**
   * The chain walked again from segment `from` on, after an edit changed a
   * chained line there: each segment's `chainIn` and `chainOut`, and the
   * chain the open segment carries on from, read off the lines as they are
   * now. Samples are not in it, so compaction never needs this; erasure does.
   */
  async rechain(from: number): Promise<{ before: string; after: string }> {
    const before = this.chain
    let chain: string | null = null
    for (const entry of this.manifest.segments) {
      if (entry.n < from) continue
      chain ??= entry.chainIn
      entry.chainIn = chain
      const path = this.pathOf(entry.n)
      const limit = entry.sealed === null ? entry.bytes : Number.POSITIVE_INFINITY
      const exists = await stat(path).then(
        () => true,
        (cause: unknown) => {
          if (isErrno(cause, 'ENOENT')) return false
          throw cause
        },
      )
      if (exists)
        for await (const { line, off } of linesOf(path)) {
          if (off >= limit) break
          const event = eventOf(line)
          if (event !== null && !isSample(event)) chain = chainNext(chain, line)
        }
      if (entry.sealed !== null) entry.chainOut = chain
    }
    if (chain !== null) this.chain = chain
    await this.writeManifest()
    return { before, after: this.chain }
  }

  /**
   * Every segment's lines walked again and held to what the manifest says of
   * its chain: each sealed segment must end where it says (`chainOut`) and
   * the next begin there (`chainIn`). Reads only. The segments that disagree,
   * with why — a segment changed outside the journal's own rewrites, or gone.
   */
  async verifyChain(): Promise<{ segments: number; wrong: { segment: number; why: string }[] }> {
    const wrong: { segment: number; why: string }[] = []
    let previous: string | null = null
    for (const entry of this.manifest.segments) {
      if (previous !== null && entry.chainIn !== previous)
        wrong.push({ segment: entry.n, why: 'it does not begin where the segment before ended' })
      let chain: string = entry.chainIn
      const path = this.pathOf(entry.n)
      const limit = entry.sealed === null ? entry.bytes : Number.POSITIVE_INFINITY
      const there = await stat(path).then(
        () => true,
        (cause: unknown) => {
          if (isErrno(cause, 'ENOENT')) return false
          throw cause
        },
      )
      if (!there) {
        if (entry.lines > 0) wrong.push({ segment: entry.n, why: 'it is not on the disk' })
        previous = entry.chainOut ?? chain
        continue
      }
      for await (const { line, off } of linesOf(path)) {
        if (off >= limit) break
        const event = eventOf(line)
        if (event !== null && !isSample(event)) chain = chainNext(chain, line)
      }
      if (entry.sealed !== null && entry.chainOut !== chain)
        wrong.push({
          segment: entry.n,
          why: 'its lines do not walk to the chain it was sealed with',
        })
      if (entry.sealed === null && chain !== this.chain)
        wrong.push({ segment: entry.n, why: 'its lines do not walk to the chain being written' })
      previous = entry.sealed !== null ? entry.chainOut : chain
    }
    return { segments: this.manifest.segments.length, wrong }
  }

  /** Write down that compaction looked at a sealed segment. */
  async compacted(n: number): Promise<void> {
    const entry = this.manifest.segments.find((one) => one.n === n)
    if (!entry) return
    entry.compacted = new Date(this.clock()).toISOString()
    await this.writeManifest()
  }

  async close(): Promise<void> {
    this.closeReaders()
    const fh = this.fh
    this.fh = null
    if (fh) {
      try {
        await this.writeManifest()
      } finally {
        await fh.close()
      }
    }
  }
}

/** A manifest made again from the segments on the disk: every one read once, in order. */
async function remake(
  dir: string,
  numbers: readonly number[],
  clock: () => number,
): Promise<Manifest> {
  const at = new Date(clock()).toISOString()
  const segments: SegmentEntry[] = []
  let chain = CHAIN_START
  let seq = 0
  for (const [i, n] of numbers.entries()) {
    const entry: SegmentEntry = {
      n,
      month: at.slice(0, 7),
      opened: at,
      sealed: i < numbers.length - 1 ? at : null,
      first: null,
      last: null,
      lines: 0,
      bytes: 0,
      chainIn: chain,
      chainOut: null,
      compacted: null,
    }
    for await (const { line, off, len } of linesOf(join(dir, segmentName(n)))) {
      entry.bytes = off + len + 1
      const event = eventOf(line)
      if (event === null) continue
      if (entry.lines === 0) entry.month = String(event.ts).slice(0, 7) || entry.month
      entry.lines++
      entry.first ??= event.seq
      entry.last = event.seq
      if (event.seq > seq) seq = event.seq
      if (!isSample(event)) chain = chainNext(chain, line)
    }
    if (entry.sealed !== null) entry.chainOut = chain
    segments.push(entry)
  }
  if (segments.length === 0) {
    segments.push({
      n: 1,
      month: at.slice(0, 7),
      opened: at,
      sealed: null,
      first: null,
      last: null,
      lines: 0,
      bytes: 0,
      chainIn: CHAIN_START,
      chainOut: null,
      compacted: null,
    })
  }
  return { shape: 1, seq, segments }
}
