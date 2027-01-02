import { createReadStream } from 'node:fs'
import { type FileHandle, mkdir, open, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import {
  DEFAULT_URGENCY,
  type EventFilter,
  type EventInput,
  matchesFilter,
  type TadeEvent,
  URGENCY_RANK,
  type Urgency,
} from '@tade/core/events'
import type { JournalPolicy } from '@tade/core/journal'
import { machineLabel } from '@tade/core/machine-name'
import { narrow } from '@tade/core/private'
import { JOURNAL_UNCOMPACTED_SAID } from '@tade/core/standing'
import type { Todo } from '@tade/core/todos'
import { whoseLine } from './acting-as.ts'
import { type Compaction, compactJournal } from './compact.ts'
import { EventIndex } from './event-index.ts'
import { readAway, type TodosJob, todosAway } from './journal-away.ts'
import { compactLaptopReplies, LAPTOP_REPLIES_KEEP } from './laptop-replies.ts'
import { SettingStamps } from './setting-stamps.ts'
import { TodosHeld } from './todos-held.ts'

// events.jsonl is the truth: append-only, one JSON object per line. The SQLite
// index is derived and rebuilt whenever it disagrees with the file — and a
// compaction is not a disagreement: the rows for the lines it dropped are
// taken out, by number, and the index is checked against the file afterwards.

/**
 * What a closed journal answers an append with.
 *
 * The window has ended and the file with it, so there is nowhere left to
 * write and nowhere to say so either — the journal is where saying so would
 * go. Named, so that whoever is handed it can tell this apart from a disk
 * that filled up, which is a thing to act on.
 */
export class EventLogClosedError extends Error {
  readonly path: string
  /** The kind of event that had nowhere to go. */
  readonly event: string

  constructor(path: string, event: string) {
    super(`the journal at ${path} is closed: ${event} was not written`)
    this.name = 'EventLogClosedError'
    this.path = path
    this.event = event
  }
}

/** Events at least this urgent are fsync'd before `append` resolves. */
const FSYNC_AT: Urgency = 'notable'

export interface EventLogOptions {
  path: string
  /** Index database path. `null` disables the index (scan-only reads). */
  indexPath?: string | null
  /** Queue depth per subscriber before dropping starts. */
  subscriberQueue?: number
  /**
   * What the journal keeps. Absent, nothing is ever dropped — which is the
   * right answer for a test's journal and for anything opening this file
   * without a config to read the numbers from.
   */
  journal?: JournalPolicy
  /** What this machine calls itself on the stamp of a setting changed here (`setting-stamps.ts`). */
  machine?: string
}

export type EventListener = (e: TadeEvent) => void

/**
 * The journal as everything that holds a home reads and writes it: the seam
 * between local Tade's `events.jsonl` (`EventLog`) and a server's segmented
 * journal (`@tade/journal`'s `Journal`, design §6.3), which both satisfy.
 *
 * **Every fold reads through this, never the file**, so `runtimeFrom`,
 * `spendFrom` and `statsFrom` answer the same over either — held by
 * `packages/server/test/journal-seam.test.ts`, which replays one journal into
 * both. Opening it, compacting it and what it is stored in are each one's own.
 */
export interface EventStore {
  append(input: EventInput): Promise<TadeEvent>
  /** What the filter matches, oldest first; with a `limit`, the newest that many, oldest first. */
  read(filter?: EventFilter): Promise<TadeEvent[]>
  /** What `read` answers without blocking the calling thread, where the store can do that. */
  readAway?(filter?: EventFilter): Promise<TadeEvent[]>
  /**
   * The to-dos (`todosFrom`) past these gates, folded off the calling thread and kept until a
   * line changes them, where the store can do that. Shared: only ever read.
   */
  todosAway?(gated?: TodosJob['gated'], now?: number): Promise<readonly Todo[]>
  /** What `read` answers, a page at a time, oldest first. */
  pages(filter?: EventFilter, size?: number): AsyncGenerator<TadeEvent[]>
  /** Every line written from now on that the filter matches; returns the way to stop. */
  subscribe(fn: EventListener, filter?: EventFilter): () => void
  close(): Promise<void>
}

interface Subscriber {
  fn: EventListener
  filter: EventFilter
  queue: TadeEvent[]
  draining: boolean
  dropped: number
}

/** How many lines one turn of the event loop reads for `EventLog.read`. */
export const READ_PAGE = 200

/** Taken as the module loads, so a test that holds the clock does not hold a read. */
const nextTurn = setImmediate

export class EventLog implements EventStore {
  private readonly fh: FileHandle
  private readonly subs = new Set<Subscriber>()
  private readonly todos = new TodosHeld((job) =>
    todosAway({ path: this.path, index: this.indexAt }, job),
  )
  private readonly queueLimit: number
  private writes: Promise<unknown> = Promise.resolve()
  /** Closed: the window is over, and the file behind this is no longer open. */
  private shut = false
  private seq: number
  readonly path: string
  readonly index: EventIndex | null
  /** Where the index is, while there is one: what a read on another thread opens. */
  private readonly indexAt: string | null
  /** The clock every `config_changed` line is stamped by, caught up with the journal at open. */
  private stamps: SettingStamps
  /**
   * Lines opening this journal folded into others (`FOLDED_TYPES`): more than
   * none is a journal whose history another machine's copy no longer matches,
   * which is a new epoch for it (`workbench.ts`).
   */
  folded = 0

  private constructor(
    path: string,
    fh: FileHandle,
    seq: number,
    index: EventIndex | null,
    indexAt: string | null,
    queueLimit: number,
  ) {
    this.path = path
    this.fh = fh
    this.seq = seq
    this.index = index
    this.indexAt = index === null ? null : indexAt
    this.queueLimit = queueLimit
    this.stamps = new SettingStamps(machineLabel())
  }

  static async open(opts: EventLogOptions): Promise<EventLog> {
    await mkdir(dirname(opts.path), { recursive: true })
    const indexPath = opts.indexPath === undefined ? `${opts.path}.db` : opts.indexPath
    // Before the file is opened for appending and before the index is looked
    // at, because both are answers about a file this may be about to rewrite.
    // The caller holds the home lock, which is what makes one writer true.
    // A compaction that went wrong must not be what stops the window opening,
    // and must not be silent either: the journal is where the trouble goes,
    // and the journal is about to exist. Each warning names the pass that
    // failed, so a later pass changing the file does not make it misleading.
    const troubles: string[] = []
    let compacted: Compaction | null = null
    if (opts.journal) {
      const ordinary = await compactJournal(opts.path, opts.journal).catch((cause: unknown) => {
        troubles.push(
          `${JOURNAL_UNCOMPACTED_SAID}samples in ${opts.path}, which are unchanged: ${String(cause)}`,
        )
        return null
      })
      // The laptop's reply words and their pointers are one retention unit.
      // Read the pointers after the ordinary pass, whose compaction may have
      // removed lines; the two results update the index together.
      const replies = await compactLaptopReplies(opts.path).catch((cause: unknown) => {
        troubles.push(
          `could not compact the laptop replies beside ${opts.path}, which are unchanged: ${String(cause)}`,
        )
        return null
      })
      compacted = compactedTogether(ordinary, replies)
    }
    // The journal holds what the person said and every note, so it is the
    // owner's alone, as config.yaml is: created 0600, and one an older Tade
    // made 0644 is narrowed on every open. A narrowing that fails is said,
    // never what stops the window opening.
    const fh = await open(opts.path, 'a', 0o600)
    let unnarrowed: string | null = null
    await narrow(opts.path).catch((cause: unknown) => {
      unnarrowed = `could not make ${opts.path} readable by its owner alone: ${String(cause)}`
    })
    const tail = await scanTail(opts.path)
    const { lastSeq, corrupt } = tail
    // A number already handed out is never handed out again. Compaction may
    // have dropped the line the file ended with — the one case where the tail
    // reaches lower than the file once did — so the counter starts at the
    // higher of what survived and what was measured before anything went.
    // Nothing was kept to hold the number and no line was rewritten to invent
    // one: the gap this leaves in the numbering is the honest record that
    // something droppable was dropped.
    const from = Math.max(lastSeq, compacted?.seqHigh ?? 0)

    let index = indexPath === null ? null : EventIndex.open(indexPath)
    if (index && indexPath && !index.givesBack()) {
      // Made before the index gave back what compaction frees, so it never
      // will: emptying it in place would keep the file at its largest, so it
      // goes, and the rebuild below makes one that does.
      index.close()
      await forgetIndex(indexPath)
      index = EventIndex.open(indexPath)
    }
    let unindexed: string | null = null
    if (index && indexPath) {
      try {
        if (!agrees(index, compacted, tail)) await index.rebuild(parsed(opts.path))
        index.giveBack()
      } catch {
        // An index that could not be brought into line is thrown away with its
        // write-ahead log — a database file beside a log that is not its own is
        // not a smaller database — and built once from nothing. One that will
        // not build either is no index: reads scan the file, which is slower
        // and right, where an empty index would answer that nothing happened.
        index.close()
        await forgetIndex(indexPath)
        index = EventIndex.open(indexPath)
        try {
          await index?.rebuild(parsed(opts.path))
        } catch (cause) {
          index?.close()
          index = null
          unindexed = `could not build the index of ${opts.path}, so every read scans the file: ${String(cause)}`
        }
      }
    }
    // The index is a copy of the journal, so it is narrowed as the journal is,
    // with its write-ahead log and shared memory: SQLite makes those two with
    // the database's own mode, so narrowing all three keeps them narrow.
    if (index && indexPath && unnarrowed === null) unnarrowed = await narrowIndex(indexPath)
    const log = new EventLog(opts.path, fh, from, index, indexPath, opts.subscriberQueue ?? 1_000)
    log.folded = compacted?.folded ?? 0
    // Before anything is appended, so the first setting changed after an open
    // is stamped later than every one the journal already holds. A journal
    // that could not be read for them still stamps by the wall clock, and says
    // why, rather than refusing to open.
    const machine = opts.machine ?? machineLabel()
    let unstamped: string | null = null
    try {
      log.stamps = SettingStamps.from(await log.read({ types: ['config_changed'] }), machine)
    } catch (cause) {
      log.stamps = new SettingStamps(machine)
      unstamped = `could not read the settings already changed in ${opts.path}, so a setting changed now is stamped by this machine’s clock alone: ${String(cause)}`
    }
    if (corrupt > 0) {
      await log.append({
        type: 'warning',
        detail: { message: `${corrupt} unparseable line(s) in ${opts.path}` },
      })
    }
    for (const trouble of troubles) {
      await log.append({ type: 'warning', detail: { message: trouble } })
    }
    if (unindexed) await log.append({ type: 'warning', detail: { message: unindexed } })
    if (unnarrowed) await log.append({ type: 'warning', detail: { message: unnarrowed } })
    if (unstamped) await log.append({ type: 'warning', detail: { message: unstamped } })
    if (compacted) await log.recordCompaction(compacted)
    return log
  }

  /**
   * Say what compaction did, in the journal it did it to.
   *
   * Only when something was actually dropped or written again: a look that
   * found nothing to do is not news, and a line per window open saying so is
   * the journal growing to record that it is not growing. What is still too big is a
   * warning either way, because that one is a thing to act on.
   */
  private async recordCompaction(done: Compaction): Promise<void> {
    const replies = done.laptopReplies !== undefined
    const quieted = done.quieted > 0
    if (done.dropped > 0 || done.restated.length > 0 || done.folded > 0 || quieted || replies) {
      await this.append({
        type: 'journal_compacted',
        detail: {
          dropped: done.dropped,
          restated: done.restated.length,
          folded: done.folded,
          ...(quieted ? { quieted: done.quieted } : {}),
          kept: done.read - done.dropped - done.folded - done.quieted,
          was_mb: Number((done.bytesBefore / 1_048_576).toFixed(1)),
          now_mb: Number((done.bytesAfter / 1_048_576).toFixed(1)),
          // The highest number the file held before any of it went, so the
          // record of the compaction is also what the next open reads the
          // numbering on from if this window never gets to append again.
          seq_high: done.seqHigh,
          ...(replies ? { laptop_replies: done.laptopReplies } : {}),
          what:
            'the oldest sampled lane output and panel opens, to fit the ceiling;' +
            " a watch's look whose cursor had not moved is written with sinceSame in its place;" +
            ' and usage and empty schedule lines from before the newest day, alike but for their' +
            ' counts, are one line with the counts added' +
            (quieted
              ? "; and a watch's look that said what the one before it said is carried in the next look's quiet"
              : '') +
            (replies
              ? `; and the laptop's orchestrator reply copy and its said_back pointers, the newest ${LAPTOP_REPLIES_KEEP} kept`
              : ''),
        },
      }).catch(() => {})
    }
    for (const warning of [done.stillOver, done.warning]) {
      if (warning === undefined || warning === null) continue
      await this.append({ type: 'warning', detail: { message: warning } }).catch(() => {})
    }
  }

  async append(input: EventInput): Promise<TadeEvent> {
    // A closed log is closed, said here rather than found at the file
    // descriptor. Anything begun before `close` is already in `writes`, which
    // `close` drains, so the only append that can reach a shut file is one
    // that started after — and that came back as `EBADF`, an unhandled
    // rejection raised by the operating system in the middle of a teardown,
    // with nothing in it to say which event was lost. Refused by name, and
    // before `seq`, so a refusal leaves no gap in the numbering either.
    if (this.shut) throw new EventLogClosedError(this.path, input.type)
    const urgency = input.urgency ?? DEFAULT_URGENCY[input.type]
    const now = Date.now()
    // seq is assigned synchronously, so ordering never depends on I/O timing —
    // and a setting's stamp with it, so stamps are in the order of the lines.
    const event: TadeEvent = {
      seq: ++this.seq,
      ts: new Date(now).toISOString(),
      type: input.type,
      urgency,
      task: input.task ?? null,
      lane: input.lane ?? null,
      run: input.run ?? null,
      detail:
        input.type === 'config_changed'
          ? this.stamps.stamp(input.detail ?? {}, now)
          : whoseLine(input.detail ?? {}),
    }
    const durable = URGENCY_RANK[urgency] <= URGENCY_RANK[FSYNC_AT]
    const write = this.writes.then(async () => {
      await this.fh.write(`${JSON.stringify(event)}\n`)
      if (durable) await this.fh.sync()
      this.index?.insert(event)
    })
    this.writes = write.catch(() => {})
    await write
    this.publish(event)
    return event
  }

  /**
   * Subscribe to live events. Each subscriber has a bounded queue: under
   * pressure the least urgent events are dropped first, and `blocking` events
   * are never dropped.
   */
  subscribe(fn: EventListener, filter: EventFilter = {}): () => void {
    const sub: Subscriber = { fn, filter, queue: [], draining: false, dropped: 0 }
    this.subs.add(sub)
    return () => this.subs.delete(sub)
  }

  /** Events dropped so far, summed over live subscribers. Test/telemetry hook. */
  get dropped(): number {
    let n = 0
    for (const s of this.subs) n += s.dropped
    return n
  }

  async read(filter: EventFilter = {}): Promise<TadeEvent[]> {
    if (!this.index) return readMatching(this.path, filter)
    const read = filter.limit
      ? this.readNewest(this.index, filter, filter.limit)
      : this.readPaged(this.index, filter)
    this.reads.add(read)
    try {
      return await read
    } finally {
      this.reads.delete(read)
    }
  }

  /** Reads part way through, which `close` lets finish before the index goes. */
  private readonly reads = new Set<Promise<TadeEvent[]>>()

  /**
   * Everything the filter matches as of now, `READ_PAGE` lines a turn of the
   * event loop. SQLite answers on the thread the window draws and takes keys
   * on, and a whole history asked for at once held it for seconds: 140,789
   * lines were 1,610 ms on 2 Jan. What is appended meanwhile is not in it, as
   * it never was.
   */
  private async readPaged(index: EventIndex, filter: EventFilter): Promise<TadeEvent[]> {
    const before = Math.min(filter.before ?? Number.POSITIVE_INFINITY, index.maxSeq() + 1)
    const all: TadeEvent[] = []
    let since = filter.since
    for (;;) {
      await this.turn()
      const page = index.page({ ...filter, before, since }, READ_PAGE)
      for (const event of page) all.push(event)
      const last = page.at(-1)
      if (last === undefined || page.length < READ_PAGE) return all
      since = last.seq
    }
  }

  /** The newest `limit` the filter matches, oldest first, a page a turn as `readPaged` is. */
  private async readNewest(
    index: EventIndex,
    filter: EventFilter,
    limit: number,
  ): Promise<TadeEvent[]> {
    if (limit <= READ_PAGE) return index.query(filter)
    const pages: TadeEvent[][] = []
    let before = Math.min(filter.before ?? Number.POSITIVE_INFINITY, index.maxSeq() + 1)
    for (let left = limit; left > 0; ) {
      await this.turn()
      const size = Math.min(left, READ_PAGE)
      const page = index.page({ ...filter, before }, size, true)
      pages.push(page)
      const first = page[0]
      if (first === undefined || page.length < size) break
      before = first.seq
      left -= page.length
    }
    return pages.reverse().flat()
  }

  /** The page read last, until the turn it was read in is over. Null with none this turn. */
  private taken: Promise<void> | null = null

  /**
   * Whose page is next. One page a turn whoever asks, first come first served:
   * a window opening has half a dozen histories read at once, and a page each
   * in one turn was 60 ms of it. At once where nobody else has read this turn.
   */
  private async turn(): Promise<void> {
    const ahead = this.taken
    let over = () => {}
    const mine = new Promise<void>((resolve) => {
      over = resolve
    })
    this.taken = mine
    if (ahead) await ahead
    nextTurn(() => {
      if (this.taken === mine) this.taken = null
      over()
    })
  }

  /** What `read` answers, with the synchronous index query on a thread of its own. */
  readAway(filter: EventFilter = {}): Promise<TadeEvent[]> {
    return readAway({ path: this.path, index: this.indexAt }, filter)
  }

  todosAway(gated: TodosJob['gated'] = [], now = Date.now()): Promise<readonly Todo[]> {
    return this.todos.read(gated, now)
  }

  /**
   * What `read` answers, oldest first, at most `size` events at a time and
   * whatever the filter's `limit` says: for a history too long to hold whole,
   * folded a page at a time by a reader that keeps less than it reads. Paged
   * by `seq` in the index, and in one pass over the file without one.
   */
  async *pages(filter: EventFilter = {}, size = 500): AsyncGenerator<TadeEvent[]> {
    const index = this.index
    if (index) {
      let since = filter.since
      for (;;) {
        await this.turn()
        const page = index.page({ ...filter, since }, size)
        if (page.length > 0) yield page
        const last = page.at(-1)
        if (last === undefined || page.length < size) return
        since = last.seq
      }
    }
    let page: TadeEvent[] = []
    for await (const e of iterate(this.path)) {
      if (e === null || !matchesFilter(e, filter)) continue
      page.push(e)
      if (page.length < size) continue
      yield page
      page = []
    }
    if (page.length > 0) yield page
  }

  async close(): Promise<void> {
    // Before the drain, not after: an append that arrives while the queue is
    // being emptied must be refused rather than joining the queue behind the
    // close, which is the race this whole flag is about.
    this.shut = true
    // The descriptor goes back whatever the drain does. A write that rejects
    // used to take the rest of this with it: `close()` threw, the handle was
    // never closed, and every teardown says `.close().catch(() => {})` —
    // because a failing close must not fail the thing that was closing — so
    // the only evidence was swallowed. Node 26 then collects the orphan and
    // throws `A FileHandle object was closed during garbage collection` out
    // of whatever happened to be running, which named `events.jsonl` and
    // blamed thirty-eight tests in fifteen files, none of them this one.
    try {
      await this.writes
      await Promise.allSettled([...this.reads])
    } finally {
      this.subs.clear()
      this.index?.close()
      await this.fh.close().catch(() => {})
    }
  }

  private publish(event: TadeEvent): void {
    this.todos.heard(event)
    for (const sub of this.subs) {
      if (!matchesFilter(event, sub.filter)) continue
      if (sub.queue.length >= this.queueLimit) {
        const room = evictLeastUrgent(sub.queue, event)
        if (room === 'rejected') {
          sub.dropped++
          continue
        }
        if (room === 'evicted') sub.dropped++
      }
      sub.queue.push(event)
      if (!sub.draining) drain(sub)
    }
  }
}

export type EvictionResult = 'evicted' | 'overflow' | 'rejected'

/**
 * Make room in a full subscriber queue by dropping the least urgent event
 * (trace first). A `blocking` event is never dropped: if the whole queue is
 * blocking, it is allowed to grow instead.
 */
export function evictLeastUrgent(queue: TadeEvent[], incoming: TadeEvent): EvictionResult {
  for (const urgency of ['trace', 'routine', 'notable'] as const) {
    if (URGENCY_RANK[urgency] <= URGENCY_RANK[incoming.urgency]) break
    const i = queue.findLastIndex((e) => e.urgency === urgency)
    if (i >= 0) {
      queue.splice(i, 1)
      return 'evicted'
    }
  }
  return incoming.urgency === 'blocking' ? 'overflow' : 'rejected'
}

function drain(sub: Subscriber): void {
  sub.draining = true
  queueMicrotask(() => {
    while (sub.queue.length > 0) {
      const e = sub.queue.shift()!
      try {
        sub.fn(e)
      } catch {
        // A broken subscriber must never stall the log.
      }
    }
    sub.draining = false
  })
}

/**
 * Read the tail to find the last sequence number without loading the file.
 *
 * `journal_compacted` carries the high-water mark the compaction that wrote
 * it had measured, and it is read here as well as the numbers themselves —
 * because a compaction that had room for no sample at all dropped the line
 * the file ended with, and a crash between that rename and the line below
 * would otherwise leave the tail as the only answer and the tail too low.
 * `compactJournal`'s own return closes the ordinary case; this closes that
 * window, and costs a field read on one line per window open.
 */
async function scanTail(path: string): Promise<Tail> {
  let lastSeq = 0
  let corrupt = 0
  let parsed = 0
  for await (const e of iterate(path)) {
    if (e === null) {
      corrupt++
      continue
    }
    parsed++
    if (e.seq > lastSeq) lastSeq = e.seq
    if (e.type !== 'journal_compacted') continue
    const high = e.detail.seq_high
    if (typeof high === 'number' && Number.isFinite(high) && high > lastSeq) lastSeq = high
  }
  return { lastSeq, corrupt, parsed }
}

/** What reading the journal through on open found. */
interface Tail {
  lastSeq: number
  /** Lines that would not parse, which no index holds. */
  corrupt: number
  /** Lines that did, which is how many rows an index of this file holds. */
  parsed: number
}

/** The ordinary and reply passes over one opening, as one index and record result. */
function compactedTogether(
  ordinary: Compaction | null,
  replies: Compaction | null,
): Compaction | null {
  if (ordinary === null) return replies
  if (replies === null) return ordinary
  const warning = [ordinary.warning, replies.warning].filter(Boolean).join('; ')
  return {
    // The ordinary pass read the original file; the reply pass read what it
    // left. The original count and both drops say what the opening kept.
    read: ordinary.read,
    dropped: ordinary.dropped + replies.dropped,
    laptopReplies: replies.laptopReplies,
    ...(warning === '' ? {} : { warning }),
    restated: [...ordinary.restated, ...replies.restated],
    folded: ordinary.folded + replies.folded,
    merged: [...ordinary.merged, ...replies.merged],
    quieted: ordinary.quieted + replies.quieted,
    gone: [...ordinary.gone, ...replies.gone],
    bytesBefore: ordinary.bytesBefore,
    bytesAfter: replies.bytesAfter,
    // The ordinary pass is the one that measures the ceiling.
    stillOver: ordinary.stillOver,
    seqHigh: Math.max(ordinary.seqHigh, replies.seqHigh),
  }
}

/**
 * Whether the index describes the file as it is, after anything a compaction
 * took out of the file has been taken out of the index too.
 *
 * Ordinarily by the highest number alone: the index is written after the file,
 * line by line, so a crash leaves it behind and a hand edit leaves it ahead,
 * and either moves `maxSeq` off the tail. A compaction is the one change that
 * takes lines out from the middle, so there the rows go by number — 2,377 of
 * them is a few milliseconds, where deleting the database and building it
 * again was seven seconds of a window open before it drew anything — and the
 * count is checked as well as the top, because a delete that missed is an
 * index answering about lines that are not in the truth, which is the one
 * thing derived state may never do. Taking rows out does not shrink the
 * file by itself; `giveBack` after it does.
 */
function agrees(index: EventIndex, compacted: Compaction | null, tail: Tail): boolean {
  const gone = compacted?.gone ?? []
  // A line that carries what was folded into it is written again like a look is.
  const restated = [...(compacted?.restated ?? []), ...(compacted?.merged ?? [])]
  if (gone.length === 0 && restated.length === 0) return index.maxSeq() === tail.lastSeq
  index.forget(gone)
  // A look written again is its row written again, taken out by number and
  // word first like any other: one that took the place of another line's
  // row under the same number leaves the count short, and the index is built.
  index.forget(restated.map(({ seq, type }) => ({ seq, type })))
  index.insertMany(restated)
  return index.maxSeq() === tail.lastSeq && index.count() === tail.parsed
}

/** Make the index and its write-ahead files their owner's alone; what could not be, said. */
async function narrowIndex(indexPath: string): Promise<string | null> {
  const failed = await Promise.all(
    ['', '-wal', '-shm'].map((suffix) =>
      narrow(`${indexPath}${suffix}`).then(
        () => null,
        (cause: NodeJS.ErrnoException) => (cause.code === 'ENOENT' ? null : String(cause)),
      ),
    ),
  )
  const said = failed.filter((one) => one !== null)
  return said.length === 0
    ? null
    : `could not make the index of ${indexPath} readable by its owner alone: ${said.join('; ')}`
}

/** Delete the index and its write-ahead files, which is always safe: it is derived. */
async function forgetIndex(indexPath: string): Promise<void> {
  await Promise.all(
    ['', '-wal', '-shm'].map((suffix) =>
      rm(`${indexPath}${suffix}`, { force: true }).catch(() => {}),
    ),
  )
}

/**
 * Read the journal without taking the workbench.
 *
 * For anyone who only wants to know what happened — `tade brief`, `tade
 * logs`, a script — and must not have to wait on, or disturb, an open window
 * to find out. Unparseable lines are skipped, never thrown over.
 *
 * **What it holds is what it answers, never the file**: each line is matched
 * as it is read and one that does not match is let go there, and a `limit`
 * keeps only the newest it could still answer with. It used to read the
 * whole journal into one array and filter that — on 26 Nov the Mac's was
 * 762 MB, a review watch asked it for the few thousand `watch_found` lines
 * among a million, and the window died in `JSON.parse` with its heap full.
 */
export async function readJournal(
  home: string,
  filter: EventFilter = {},
  /** Which of the lines that match are wanted, asked before `limit` counts them. */
  wanted?: (event: TadeEvent) => boolean,
): Promise<TadeEvent[]> {
  return readMatching(join(home, 'events.jsonl'), filter, wanted)
}

/** The lines of a journal that match, read through once and holding only those. */
export async function readMatching(
  path: string,
  filter: EventFilter,
  wanted?: (event: TadeEvent) => boolean,
): Promise<TadeEvent[]> {
  const limit = filter.limit && filter.limit > 0 ? filter.limit : 0
  let out: TadeEvent[] = []
  for await (const e of iterate(path)) {
    if (e === null || !matchesFilter(e, filter) || wanted?.(e) === false) continue
    out.push(e)
    // Cut back to the newest `limit` once it holds twice that, so the cost of
    // cutting is shared out over the lines rather than paid on every one.
    if (limit && out.length >= limit * 2) out = out.slice(-limit)
  }
  return limit ? out.slice(-limit) : out
}

/**
 * How much of the journal one read asks the file for: Node takes a read's
 * length only as a 32-bit integer and asserts — a core dump, not a throw —
 * on anything longer, and a journal opened from the start is read whole. On
 * 26 Nov ipax's passed 2^31 bytes and its service died at every start.
 */
export const JOURNAL_CHUNK = 64 * 1024 * 1024

/** The file a journal read reads, so a test can hand one of any size (`readJournalSince`). */
export interface JournalFile {
  stat(): Promise<{ size: number }>
  read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ bytesRead: number }>
  close(): Promise<void>
}

/** What a read got to, so the next one can start there. */
export interface JournalRead {
  events: TadeEvent[]
  /** Where this read actually started, which is 0 when it started over. */
  readFrom: number
  /**
   * Bytes consumed, which is always a line boundary: a torn last line is left
   * for the read that finds its newline.
   */
  readTo: number
}

/**
 * Read the part of the journal nobody has read yet.
 *
 * The journal only ever grows, so a second read of it is the part that is
 * new — and anything asking on a beat is asking the same question of the same
 * bytes over and over. A status bar item that folded the whole file every ten
 * seconds cost 204 ms and 313 MB of garbage to find 101 events among 232,000,
 * and got slower every hour the window stayed open; read from where it left
 * off it costs a `stat` and a fifth of a millisecond.
 *
 * `from` is what the last read's `readTo` said. A file shorter than that was
 * rotated or truncated rather than appended to, so it is read again from the
 * start — and `readFrom` says so, rather than leaving the caller to infer it
 * from an offset that went backwards. Append what comes back where `readFrom`
 * is where you were; take it in place of what you had where it is not.
 *
 * `limit` is not honoured here: the last N of a delta is not the last N of a
 * journal, and a caller keeping its own events already knows how many it wants.
 *
 * Nothing here throws, for the reason nothing else that reads the journal does:
 * this is read on the window's beat by things that must degrade to a partial
 * answer rather than take a frame down. A read that could not happen is no new
 * events and the offset it was given, which is the one answer that cannot
 * silently lose what the caller already had — a journal that has gone is read
 * from the start when it comes back, by the rule above.
 */
export async function readJournalSince(
  home: string,
  filter: Omit<EventFilter, 'limit'> = {},
  from = 0,
  /** The file and how much of it one read asks for: a test's own, of any size. */
  io: { open?: (path: string) => Promise<JournalFile>; chunk?: number } = {},
): Promise<JournalRead> {
  const nothing = { events: [], readFrom: from, readTo: from }
  const path = join(home, 'events.jsonl')
  const chunk = Math.max(1, Math.min(io.chunk ?? JOURNAL_CHUNK, JOURNAL_CHUNK))
  let handle: JournalFile | FileHandle
  try {
    handle = await (io.open ?? ((at: string) => open(at, 'r')))(path)
  } catch {
    // No journal yet is an empty journal, not a failure.
    return nothing
  }
  try {
    const { size } = await handle.stat()
    // Shorter than what we read means it is not the file we read.
    const start = size < from ? 0 : from
    const events: TadeEvent[] = []
    // A chunk at a time, never more than one read may ask for: what a chunk
    // ends with past its last newline is carried into the next, and only
    // whole lines are consumed. A newline never appears inside a multi-byte
    // character, so cutting there is also safe to decode.
    let at = start
    let carried = Buffer.alloc(0)
    while (at < size) {
      const want = Math.min(chunk, size - at)
      const buf = Buffer.alloc(want)
      const { bytesRead } = await handle.read(buf, 0, want, at)
      // Shorter than the stat said means it shrank under us: what was read
      // stands, and the next read finds it shorter than `from` and starts over.
      if (bytesRead === 0) break
      at += bytesRead
      const piece =
        carried.length === 0
          ? buf.subarray(0, bytesRead)
          : Buffer.concat([carried, buf.subarray(0, bytesRead)])
      const end = piece.lastIndexOf(0x0a)
      if (end < 0) {
        carried = piece
        continue
      }
      for (const line of piece.toString('utf8', 0, end).split('\n')) {
        if (!line.trim()) continue
        try {
          const event = JSON.parse(line) as TadeEvent
          if (matchesFilter(event, filter)) events.push(event)
        } catch {
          // A line that will not parse is skipped, never thrown over.
        }
      }
      carried = Buffer.from(piece.subarray(end + 1))
    }
    return { events, readFrom: start, readTo: at - carried.length }
  } catch {
    return nothing
  } finally {
    await handle.close().catch(() => {})
  }
}

/**
 * Every parseable event of a journal, one at a time, for an index built from
 * it as it is read rather than from the whole file held in memory first.
 */
async function* parsed(path: string): AsyncGenerator<TadeEvent> {
  for await (const e of iterate(path)) if (e !== null) yield e
}

/** Yields every parseable event, and `null` for each unparseable line. */
async function* iterate(path: string): AsyncGenerator<TadeEvent | null> {
  let stream: ReturnType<typeof createReadStream>
  try {
    stream = createReadStream(path, { encoding: 'utf8' })
  } catch {
    return
  }
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (!line.trim()) continue
      try {
        yield JSON.parse(line) as TadeEvent
      } catch {
        // A torn last line after a crash is expected, not fatal.
        yield null
      }
    }
  } catch {
    return
  } finally {
    stream.destroy()
  }
}
