import type { EventInput } from '@tade/core/event-input'
import {
  DEFAULT_URGENCY,
  type EventFilter,
  type TadeEvent,
  typeNames,
  URGENCY_RANK,
} from '@tade/core/events'
import { isSample } from '@tade/core/journal'
import {
  type IndexRow,
  type JournalIndex,
  OWN,
  type RangeQuery,
  type Where,
} from '@tade/journal-index-core'
import {
  type Recovered,
  SegmentFiles,
  SegmentGone,
  type SegmentReader,
  StaleRead,
} from './files.ts'
import { fitted } from './fit.ts'
import { type Backlog, Follower, type FollowOptions, type Held, Ring } from './follow.ts'
import { eventOf, lineOf, rowOf, type SegmentEntry } from './segments.ts'

// A server's journal: append-only JSONL in sealed segments, written by one
// process with group commit, and found again through an index that holds a
// line's position and never the line (design §6.3, *Journal performance*).
//
// **One writer.** Everything on the master calls `append`; other processes
// hand their lines to it (`@tade/server`'s socket) and nodes write journals of
// their own, held here as feeds (`held.ts`). `seq` is handed out synchronously,
// so the order never depends on I/O.
//
// **Group commit.** Lines wait at most 2 ms, or until 512 are waiting, and go
// to the disk together with one `fdatasync`: measured on ipax, 735 lines a
// second with a sync for each and 120,000 like this. A `trace` line is answered
// once it is written and every other once it is durable, so **an act is
// answered only after its line is on the disk**. Its index rows go in right
// after, then the live side hears it: whatever a follower is handed, a read
// can find.
//
// **The index trails the files by at most one batch**, and catches up from its
// last `seq` when the journal opens. One that disagrees with the files is
// rebuilt from them, and one that is gone costs one rebuild: it is derived.

/** Lines waiting before a batch goes at once, and how long the first may wait. */
export const BATCH = { events: 512, ms: 2 }

/** How many of the newest lines the live side keeps, for followers close behind. */
export const RING = 65_536

/** Index rows held back while the index would not take them, before the rest wait for the next open. */
const UNINDEXED_MOST = 100_000

/** What a closed journal answers an append with, named so nobody mistakes it for a full disk. */
export class JournalClosedError extends Error {
  readonly event: string
  constructor(dir: string, event: string) {
    super(`the journal at ${dir} is closed: ${event} was not written`)
    this.name = 'JournalClosedError'
    this.event = event
  }
}

export interface JournalOptions {
  /** The folder its segments are in. */
  dir: string
  /** Opened by the caller through the registry (`openIndex`), and closed by it after this. */
  index: JournalIndex
  /** Which journal this is to the index: `OWN` for a home's own. */
  origin?: string
  /** The files of another origin this index covers, for reading a node's copy through this journal. */
  held?: (origin: string) => SegmentReader | null
  /** Segments are sealed past this; 256 MB unless a test says less. */
  maxSegmentBytes?: number
  batch?: { events?: number; ms?: number }
  /**
   * The most bytes a line may be, as the JSON string it travels as: one longer
   * is cut to fit as it is written (`fitted`). A node's, whose lines are given
   * one batch to a frame; a server's has none.
   */
  maxLineBytes?: number
  ring?: number
  clock?: () => number
  /**
   * Where the journal says, in words, what went wrong beside the writing that
   * it could not write down itself: the index refusing rows. Standard error
   * unless said.
   */
  trouble?: (message: string) => void
}

/** What one redaction did to each segment it wrote otherwise, and to the chain. */
export interface Redacted {
  segments: { segment: number; edited: number; before: string; after: string }[]
  /** The chain after the last line, before and after; null where no line changed. */
  chain: { before: string; after: string } | null
}

/** What compacting one sealed segment did, as its record says. */
export interface Compacted {
  segment: number
  dropped: Record<string, number>
  kept: number
  before: { bytes: number; sha256: string }
  after: { bytes: number; sha256: string }
}

interface Waiting {
  event: TadeEvent
  line: string
  resolve: (event: TadeEvent) => void
  reject: (cause: unknown) => void
}

/** A `Where` for what an `EventFilter` asks, inside one origin. */
export function whereOf(filter: EventFilter, origin: string = OWN): Where {
  return {
    origin,
    ...(filter.task !== undefined ? { task: filter.task } : {}),
    ...(filter.lane !== undefined ? { lane: filter.lane } : {}),
    // Every name a type was ever written under, as the local index asks.
    ...(filter.types && filter.types.length > 0 ? { types: typeNames(filter.types) } : {}),
    ...(filter.minUrgency ? { maxRank: URGENCY_RANK[filter.minUrgency] } : {}),
    ...(filter.for !== undefined ? { for: filter.for } : {}),
  }
}

export class Journal {
  readonly dir: string
  readonly origin: string
  readonly index: JournalIndex
  readonly files: SegmentFiles
  /** What opening it found that was said in it as a warning. */
  readonly recovered: Recovered
  /** How the index was brought into line at the open: rebuilt, caught up by some rows, or already there. */
  indexAtOpen: { rebuilt: boolean; caughtUp: number } = { rebuilt: false, caughtUp: 0 }
  private readonly held: (origin: string) => SegmentReader | null
  private readonly batchEvents: number
  private readonly batchMs: number
  private readonly maxLineBytes: number | undefined
  private readonly clock: () => number
  private readonly trouble: (message: string) => void
  private readonly ring: Ring
  private readonly followers = new Set<Follower>()
  private handed: number
  /** The last `seq` the live side has heard. */
  private published: number
  private waiting: Waiting[] = []
  private timer: NodeJS.Timeout | null = null
  private flushing: Promise<void> | null = null
  private unindexed: IndexRow[] = []
  private indexTrouble: string | null = null
  private compacting: Promise<unknown> | null = null
  private shut = false

  private constructor(opts: JournalOptions, files: SegmentFiles, recovered: Recovered) {
    this.dir = opts.dir
    this.origin = opts.origin ?? OWN
    this.index = opts.index
    this.files = files
    this.recovered = recovered
    this.held = opts.held ?? (() => null)
    this.batchEvents = Math.max(1, opts.batch?.events ?? BATCH.events)
    this.batchMs = Math.max(0, opts.batch?.ms ?? BATCH.ms)
    this.maxLineBytes = opts.maxLineBytes
    this.clock = opts.clock ?? Date.now
    this.trouble = opts.trouble ?? ((message) => process.stderr.write(`${message}\n`))
    this.handed = files.seq
    this.published = files.seq
    this.ring = new Ring(opts.ring ?? RING, files.seq)
  }

  /**
   * Open a journal: its files recovered, its index brought into line, and what
   * either found said in it as a warning. The caller holds what makes this the
   * one writer.
   */
  static async open(opts: JournalOptions): Promise<Journal> {
    const { files, recovered } = await SegmentFiles.open(opts.dir, {
      ...(opts.maxSegmentBytes !== undefined ? { maxBytes: opts.maxSegmentBytes } : {}),
      ...(opts.clock ? { clock: opts.clock } : {}),
    })
    const journal = new Journal(opts, files, recovered)
    try {
      journal.indexAtOpen = await journal.catchUpIndex()
    } catch (cause) {
      await files.close().catch((also: unknown) => {
        throw new AggregateError(
          [cause, also],
          `${String(cause)}; and its files would not close: ${String(also)}`,
        )
      })
      throw cause
    }
    const said: string[] = []
    if (recovered.tornBytes > 0)
      said.push(
        `the last line of ${opts.dir} was cut short by a crash and never answered for, so its ${recovered.tornBytes} bytes were taken off`,
      )
    if (recovered.corrupt > 0)
      said.push(
        `${recovered.corrupt} line(s) in ${opts.dir} are not events, and were left where they are`,
      )
    if (recovered.remade)
      said.push(`${recovered.remade}, so it was made again from the segments in ${opts.dir}`)
    if (recovered.missing.length > 0)
      said.push(`segment(s) ${recovered.missing.join(', ')} of ${opts.dir} are not on the disk`)
    if (journal.indexAtOpen.rebuilt)
      said.push(
        `the index of ${opts.dir} did not agree with it, so it was built again from the segments`,
      )
    for (const message of said) await journal.append({ type: 'warning', detail: { message } })
    return journal
  }

  /** The highest `seq` handed out. */
  get seq(): number {
    return this.handed
  }

  /** The chain after the last line on the disk. */
  get chain(): string {
    return this.files.chain
  }

  /** The segments, newest last. */
  get segments(): readonly SegmentEntry[] {
    return this.files.manifest.segments
  }

  /** Trace lines followers dropped because they were behind, summed. */
  get dropped(): number {
    let n = 0
    for (const one of this.followers) n += one.dropped
    return n
  }

  private async catchUpIndex(): Promise<{ rebuilt: boolean; caughtUp: number }> {
    const indexed = await this.index.last(this.origin)
    let agrees = indexed <= this.files.seq
    if (agrees && indexed > 0) {
      const [top] = await this.index.range({
        where: { origin: this.origin },
        order: 'desc',
        limit: 1,
      })
      try {
        const event = top ? eventOf(this.files.readAt(top)) : null
        agrees = event !== null && event.seq === top!.seq && event.type === top!.type
      } catch (cause) {
        // The segment its newest row points into is gone: the index is of another journal.
        if (!(cause instanceof SegmentGone)) throw cause
        agrees = false
      }
    }
    const origin = this.origin
    const files = this.files
    async function* rows(after: number): AsyncGenerator<IndexRow> {
      for await (const one of files.scan(after)) yield rowOf(one.event, origin, one.at)
    }
    if (!agrees || (indexed === 0 && this.files.seq > 0)) {
      await this.index.rebuild({ origin }, rows(0))
      return { rebuilt: !agrees, caughtUp: 0 }
    }
    let caughtUp = 0
    let batch: IndexRow[] = []
    for await (const one of rows(indexed)) {
      batch.push(one)
      if (batch.length >= 10_000) {
        await this.index.append(batch)
        caughtUp += batch.length
        batch = []
      }
    }
    if (batch.length > 0) await this.index.append(batch)
    return { rebuilt: false, caughtUp: caughtUp + batch.length }
  }

  /**
   * Write one line. Answered once it is on the disk — a `trace` line once it is
   * written — with the event as written. Refused by name once closed.
   */
  append(input: EventInput): Promise<TadeEvent> {
    if (this.shut) return Promise.reject(new JournalClosedError(this.dir, input.type))
    const made: TadeEvent = {
      seq: ++this.handed,
      ts: new Date(this.clock()).toISOString(),
      type: input.type,
      urgency: input.urgency ?? DEFAULT_URGENCY[input.type],
      task: input.task ?? null,
      lane: input.lane ?? null,
      run: input.run ?? null,
      ...(input.actor ? { actor: input.actor } : {}),
      ...(input.for ? { for: input.for } : {}),
      ...(input.project ? { project: input.project } : {}),
      detail: input.detail ?? {},
    }
    const event = this.maxLineBytes === undefined ? made : fitted(made, this.maxLineBytes)
    const line = lineOf(event)
    return new Promise<TadeEvent>((resolve, reject) => {
      this.waiting.push({ event, line, resolve, reject })
      this.kick()
    })
  }

  /**
   * Carry lines another journal wrote into this one, in their order: a local
   * Tade's, as `tade server migrate` brings its home over (design §10.5). Each
   * keeps when it happened and everything it said, and is given this
   * journal's next number, because `seq` is this journal's own and a cursor
   * into it must never meet another journal's. Every fold that reads by day
   * — spend, statistics — goes on across the move without a gap, and a month
   * that comes round again begins a segment of its own (`sealsBefore`).
   * Answered once every one of them is on the disk; one whose `ts` is not a
   * time is refused before anything is written.
   */
  carry(events: readonly TadeEvent[]): Promise<TadeEvent[]> {
    if (this.shut) return Promise.reject(new JournalClosedError(this.dir, 'carried lines'))
    const bad = events.find((one) => Number.isNaN(Date.parse(one.ts)))
    if (bad)
      return Promise.reject(
        new Error(`a ${bad.type} line carried into ${this.dir} has no time it happened at`),
      )
    return Promise.all(
      events.map((one) => {
        const made: TadeEvent = {
          seq: ++this.handed,
          ts: new Date(Date.parse(one.ts)).toISOString(),
          type: one.type,
          urgency: one.urgency ?? DEFAULT_URGENCY[one.type],
          task: one.task ?? null,
          lane: one.lane ?? null,
          run: one.run ?? null,
          ...(one.actor ? { actor: one.actor } : {}),
          ...(one.for ? { for: one.for } : {}),
          ...(one.project ? { project: one.project } : {}),
          detail: one.detail ?? {},
        }
        const event = this.maxLineBytes === undefined ? made : fitted(made, this.maxLineBytes)
        const line = lineOf(event)
        return new Promise<TadeEvent>((resolve, reject) => {
          this.waiting.push({ event, line, resolve, reject })
          this.kick()
        })
      }),
    )
  }

  private kick(): void {
    if (this.flushing) return
    if (this.waiting.length >= this.batchEvents || this.shut) {
      this.startFlush()
      return
    }
    this.timer ??= setTimeout(() => {
      this.timer = null
      this.startFlush()
    }, this.batchMs)
  }

  private startFlush(): void {
    if (this.flushing || this.waiting.length === 0) return
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.flushing = this.flush().finally(() => {
      this.flushing = null
      // What arrived while that batch was going has waited long enough: it goes now.
      if (this.waiting.length > 0) this.startFlush()
    })
  }

  private async flush(): Promise<void> {
    // One month a batch, so a segment holds one month's lines.
    const month = this.waiting[0]!.event.ts.slice(0, 7)
    let take = 0
    const most = this.batchEvents * 8
    while (
      take < this.waiting.length &&
      take < most &&
      this.waiting[take]!.event.ts.slice(0, 7) === month
    )
      take++
    const batch = this.waiting.splice(0, take)
    let at: Awaited<ReturnType<SegmentFiles['append']>>
    try {
      at = await this.files.append(
        batch.map((one) => ({ line: one.line, seq: one.event.seq, chained: !isSample(one.event) })),
        month,
      )
    } catch (cause) {
      for (const one of batch) one.reject(cause)
      return
    }
    for (const one of batch) if (one.event.urgency === 'trace') one.resolve(one.event)
    let unsynced: unknown = null
    try {
      await this.files.sync()
    } catch (cause) {
      unsynced = cause
    }
    const rows = batch.map((one, i) => rowOf(one.event, this.origin, at[i]!))
    await this.indexRows(rows)
    for (const [i, one] of batch.entries()) {
      const held: Held = { event: one.event, line: one.line, row: rows[i]! }
      this.ring.push(held)
      for (const follower of this.followers) follower.offer(held)
    }
    this.published = batch.at(-1)!.event.seq
    for (const one of batch) {
      if (one.event.urgency === 'trace') continue
      if (unsynced === null) one.resolve(one.event)
      else one.reject(unsynced)
    }
  }

  /**
   * Hand the index a batch's rows, with any it would not take before. One that
   * keeps refusing is said once and caught up at the next open; the journal
   * goes on being written either way, because it is the truth.
   */
  private async indexRows(rows: IndexRow[]): Promise<void> {
    const all = this.unindexed.length > 0 ? [...this.unindexed, ...rows] : rows
    try {
      await this.index.append(all)
      this.unindexed = []
      this.indexTrouble = null
    } catch (cause) {
      const dropping = all.length > UNINDEXED_MOST
      this.unindexed = dropping ? [] : all
      if (this.indexTrouble === null) {
        this.indexTrouble = cause instanceof Error ? cause.message : String(cause)
        this.trouble(
          `the journal's index would not take its rows (${this.indexTrouble}): the lines are written, and reads through the index miss them until it does`,
        )
      }
      if (dropping) {
        this.trouble(
          `the journal's index has refused ${all.length} rows; they are no longer held for it, and are found again from the files when the journal next opens`,
        )
      }
    }
  }

  /** Why the index is behind the files, where it is: said by whoever reports on the journal. */
  get indexBehind(): string | null {
    return this.indexTrouble
  }

  private lineAt(row: IndexRow): { event: TadeEvent; line: string } {
    const files = row.origin === this.origin ? this.files : this.held(row.origin)
    if (!files) throw new Error(`no journal is held here for ${row.origin}`)
    const line = files.readAt(row)
    const event = eventOf(line)
    if (event === null || event.seq !== row.seq) throw new StaleRead(row, row.seq)
    return { event, line }
  }

  /**
   * Rows read back as their lines. A segment being compacted may move a line
   * between the index answering and the read; such a read waits for the
   * compaction and asks the index again.
   */
  private async readRows(query: RangeQuery): Promise<Held[]> {
    for (let attempt = 0; ; attempt++) {
      const rows = await this.index.range(query)
      try {
        return rows.map((row) => ({ ...this.lineAt(row), row }))
      } catch (cause) {
        if (!(cause instanceof StaleRead) || attempt >= 2) throw cause
        await this.compacting
        this.files.closeReaders()
      }
    }
  }

  /** One page of events, in `seq` order, as the index finds them. */
  async range(query: RangeQuery): Promise<TadeEvent[]> {
    return (await this.rangeHeld(query)).map((one) => one.event)
  }

  /** One page as `range` reads it, each event with its line exactly as the journal holds it, and its row. */
  rangeHeld(query: RangeQuery): Promise<Held[]> {
    return this.readRows({ ...query, where: { origin: this.origin, ...query.where } })
  }

  /**
   * What local Tade's `EventLog.read` answers, over this journal: everything the
   * filter matches oldest first, or the newest `limit` of it, oldest first.
   */
  async read(filter: EventFilter = {}): Promise<TadeEvent[]> {
    const where = whereOf(filter, this.origin)
    if (filter.limit) {
      const newest = await this.range({
        where,
        order: 'desc',
        limit: filter.limit,
        ...(filter.since !== undefined ? { after: filter.since } : {}),
      })
      return newest.reverse()
    }
    const out: TadeEvent[] = []
    for await (const page of this.pages(filter)) out.push(...page)
    return out
  }

  /** What `read` answers, a page at a time, oldest first, whatever the filter's `limit` says. */
  async *pages(filter: EventFilter = {}, size = 500): AsyncGenerator<TadeEvent[]> {
    const where = whereOf(filter, this.origin)
    let after = filter.since ?? 0
    for (;;) {
      const page = await this.range({ where, order: 'asc', after, limit: size })
      if (page.length > 0) yield page
      if (page.length < size) return
      after = page.at(-1)!.seq
    }
  }

  private readonly backlog: Backlog = {
    after: async (cursor, where, limit) => {
      if ((where.origin ?? OWN) === this.origin) {
        const near = this.ring.after(cursor, where, limit)
        if (near) return near
      }
      return this.readRows({ where, order: 'asc', after: cursor, limit })
    },
  }

  /**
   * Follow the journal from a cursor: everything after it that matches, then
   * every line as it is written, each once and in order. Close the follower to
   * stop.
   */
  follow(opts: FollowOptions): Follower {
    const where = { origin: this.origin, ...opts.where }
    const follower = new Follower({ ...opts, where }, this.backlog)
    this.followers.add(follower)
    void follower.done.then(() => this.followers.delete(follower))
    return follower
  }

  /**
   * What local Tade's `EventLog.subscribe` does: every line written from now on
   * that the filter matches. Returns the way to stop.
   */
  subscribe(listener: (event: TadeEvent) => void, filter: EventFilter = {}): () => void {
    const follower = this.follow({
      after: Math.max(this.published, filter.since ?? 0),
      where: whereOf(filter, this.origin),
      deliver: (event) => {
        try {
          listener(event)
        } catch {
          // A broken listener must never stall the journal.
        }
      },
    })
    return () => follower.close()
  }

  /** Lines of another origin just held (`held.ts`): heard by whoever follows that origin. */
  heardElsewhere(lines: readonly Held[]): void {
    for (const one of lines) for (const follower of this.followers) follower.offer(one)
  }

  /**
   * Drop the samples from one sealed segment, and nothing else: rewritten
   * beside itself and renamed over, its rows rebuilt, and the rewrite written
   * down with the sha256 before and after and what went, by type. Null where
   * there was nothing to drop. The chain does not move, because samples are not
   * in it.
   */
  async compact(n: number): Promise<Compacted | null> {
    const entry = this.files.manifest.segments.find((one) => one.n === n)
    if (!entry) throw new Error(`the journal at ${this.dir} has no segment ${n}`)
    const work = (async () => {
      const out = await this.files.rewrite(n, (event) => !isSample(event))
      if (out && entry.first !== null && entry.last !== null) {
        await this.index.rebuild(
          { origin: this.origin, seg: n, first: entry.first, last: entry.last },
          out.kept.map((one) => rowOf(one.event, this.origin, one.at)),
        )
      }
      await this.files.compacted(n)
      return out
    })()
    this.compacting = work.catch(() => {})
    const out = await work
    if (!out) return null
    const done: Compacted = {
      segment: n,
      dropped: out.dropped,
      kept: out.kept.length,
      before: out.before,
      after: out.after,
    }
    await this.append({
      type: 'journal_compacted',
      detail: {
        segment: n,
        dropped: Object.values(out.dropped).reduce((sum, k) => sum + k, 0),
        by_type: out.dropped,
        kept: out.kept.length,
        was_mb: Number((out.before.bytes / 1_048_576).toFixed(1)),
        now_mb: Number((out.after.bytes / 1_048_576).toFixed(1)),
        before_sha256: out.before.sha256,
        after_sha256: out.after.sha256,
        what: 'the samples of one sealed segment, and nothing else; seq is never renumbered',
      },
    })
    return done
  }

  /**
   * Write lines otherwise in every segment — erasure's blanking of one
   * person's words (design §6.3), the one rewrite besides compaction, and
   * never a setting. Every line already handed in is written first and the
   * open segment sealed, so nothing is edited under the writer; each segment
   * `edit` changed is written beside itself and renamed over, its rows
   * rebuilt; the chain is walked again from the first, and what the live
   * side holds is edited too. `seq` never moves. The caller writes down that
   * it happened, with what this answers, and begins a new epoch.
   */
  async redact(edit: (event: TadeEvent) => TadeEvent | null): Promise<Redacted> {
    await this.compacting
    await this.sealNow()
    const work = (async (): Promise<Redacted> => {
      const segments: Redacted['segments'] = []
      let first: number | null = null
      for (const entry of [...this.files.manifest.segments]) {
        if (entry.sealed === null) continue
        const out = await this.files.rewrite(entry.n, () => true, edit)
        if (!out || out.edited === 0) continue
        first ??= entry.n
        if (entry.first !== null && entry.last !== null)
          await this.index.rebuild(
            { origin: this.origin, seg: entry.n, first: entry.first, last: entry.last },
            out.kept.map((one) => rowOf(one.event, this.origin, one.at)),
          )
        segments.push({
          segment: entry.n,
          edited: out.edited,
          before: out.before.sha256,
          after: out.after.sha256,
        })
      }
      this.ring.edit(edit, lineOf)
      return { segments, chain: first === null ? null : await this.files.rechain(first) }
    })()
    this.compacting = work.catch(() => {})
    return work
  }

  /** Every line handed in written, then the open segment sealed, with nothing flushing beside it. */
  private async sealNow(): Promise<void> {
    for (;;) {
      this.startFlush()
      while (this.flushing) await this.flushing
      if (this.waiting.length === 0) break
    }
    const sealing = (async () => {
      if (this.files.open.lines > 0) await this.files.seal()
    })()
    this.flushing = sealing.finally(() => {
      this.flushing = null
      if (this.waiting.length > 0) this.startFlush()
    })
    await this.flushing
  }

  /** Compact every sealed segment compaction has not looked at yet. */
  async compactSealed(): Promise<Compacted[]> {
    const done: Compacted[] = []
    for (const entry of this.files.manifest.segments) {
      if (entry.sealed === null || entry.compacted !== null) continue
      const one = await this.compact(entry.n)
      if (one) done.push(one)
    }
    return done
  }

  /**
   * Stop: every line already handed to `append` is written and answered first,
   * then followers stop and the files are let go of. The index is the caller's
   * to close.
   */
  async close(): Promise<void> {
    if (this.shut && this.waiting.length === 0 && !this.flushing) return
    this.shut = true
    while (this.flushing || this.waiting.length > 0) {
      this.startFlush()
      await this.flushing
    }
    await this.compacting
    for (const follower of this.followers) follower.close()
    this.followers.clear()
    await this.files.close()
  }
}

/**
 * A read beside the one writer: the index opened to read, and each line read
 * where it says. What a question asks a server's home without asking the
 * server (`tade server log`), as local Tade's questions read the journal
 * without opening the window.
 */
export async function readBeside(opts: {
  index: JournalIndex
  own: SegmentReader
  held?: (origin: string) => SegmentReader | null
  query: RangeQuery
}): Promise<TadeEvent[]> {
  const origin = opts.query.where?.origin ?? OWN
  const files = origin === OWN ? opts.own : (opts.held?.(origin) ?? null)
  if (!files) throw new Error(`no journal is held here for ${origin}`)
  for (let attempt = 0; ; attempt++) {
    const rows = await opts.index.range(opts.query)
    try {
      return rows.map((row) => {
        const event = eventOf(files.readAt(row))
        if (event === null || event.seq !== row.seq) throw new StaleRead(row, row.seq)
        return event
      })
    } catch (cause) {
      // The writer compacted a segment between the index answering and the read.
      if (!(cause instanceof StaleRead) || attempt >= 2) throw cause
      files.closeReaders()
    }
  }
}
