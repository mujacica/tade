import type { TadeEvent } from '@tade/core/events'
import { type IndexRow, matchesWhere, type Where } from '@tade/journal-index-core'

// Following the journal from a cursor: how a stream is served without a gap or
// a repeat, whatever arrives while it catches up.
//
// **Subscribe, then read the backlog, then deduplicate by seq** (the pairing
// spike's finding, `p0-slack-and-pairing.md` §2.3 #4). A follower is listening
// before it reads anything, so a line written while it reads the backlog is in
// its queue as well as in the index, and is delivered once because nothing at
// or below the cursor is delivered again. The backlog comes from the ring of
// the newest lines while the cursor is inside it, and from the index otherwise.
//
// **A follower that falls behind is never a hole.** Its queue is bounded: when
// it fills, a `trace` line goes first, as on every subscriber in Tade; when
// there is no trace line left to drop, the queue is let go of whole and the
// follower goes back to the index from its cursor, which still has every line
// it let go of. So `blocking` lines are never dropped, and nothing but `trace`
// ever is.

/** What a follower is handed: the event, and the line exactly as the journal holds it. */
export type Deliver = (event: TadeEvent, line: string) => void | Promise<void>

/** One line as the live side holds it: the event, its line, and the row it is matched by. */
export interface Held {
  event: TadeEvent
  line: string
  row: IndexRow
}

/** The newest lines, in order: what a follower close behind is served from without the index. */
export class Ring {
  private readonly cap: number
  private items: Held[] = []
  private head = 0
  /** Every line after this `seq` is held. */
  floor: number

  constructor(cap: number, floor: number) {
    this.cap = Math.max(1, cap)
    this.floor = floor
  }

  push(one: Held): void {
    if (this.items.length - this.head >= this.cap) {
      const out = this.items[this.head]!
      this.floor = out.event.seq
      this.head++
      // Compacted now and then rather than shifted every time.
      if (this.head > this.cap) {
        this.items = this.items.slice(this.head)
        this.head = 0
      }
    }
    this.items.push(one)
  }

  /** Each held line `edit` writes otherwise, replaced: erasure's, so the live side serves no words it took. */
  edit(edit: (event: TadeEvent) => TadeEvent | null, lineOf: (event: TadeEvent) => string): void {
    for (let i = this.head; i < this.items.length; i++) {
      const one = this.items[i]!
      const changed = edit(one.event)
      if (changed !== null) this.items[i] = { ...one, event: changed, line: lineOf(changed) }
    }
  }

  /** The held lines after a cursor that match, oldest first, at most `limit`; null where the cursor is behind the ring. */
  after(cursor: number, where: Where, limit: number): Held[] | null {
    if (cursor < this.floor) return null
    const out: Held[] = []
    // Binary search for the first line past the cursor.
    let lo = this.head
    let hi = this.items.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.items[mid]!.event.seq <= cursor) lo = mid + 1
      else hi = mid
    }
    for (let i = lo; i < this.items.length && out.length < limit; i++) {
      const one = this.items[i]!
      if (matchesWhere(one.row, where)) out.push(one)
    }
    return out
  }

  /** How many lines are held. */
  get size(): number {
    return this.items.length - this.head
  }
}

/** Where a follower reads what it missed: the ring first, then the index. */
export interface Backlog {
  after(cursor: number, where: Where, limit: number): Promise<Held[]>
}

export interface FollowOptions {
  /** Deliver everything after this `seq`. */
  after: number
  where?: Where
  deliver: Deliver
  /** Lines waiting before a trace line is dropped or the follower goes back to the index. */
  queue?: number
  /** Lines read from the backlog at once. */
  page?: number
  /**
   * Told each time it has read everything it was behind on and goes live,
   * with its cursor: once after the backlog, and again after any catch-up.
   * How a stream says `caught` (`@tade/protocol`).
   */
  caught?: (cursor: number) => void
}

export class Follower {
  /** The last `seq` delivered. */
  cursor: number
  /** Trace lines dropped because this follower was behind. */
  dropped = 0
  /** Times it was behind with nothing droppable left and went back to the index. */
  caughtUpAgain = 0
  private readonly where: Where
  private readonly deliver: Deliver
  private readonly limit: number
  private readonly page: number
  private readonly backlog: Backlog
  private readonly onCaught: ((cursor: number) => void) | null
  private queue: Held[] = []
  private catching = true
  /** Lines were let go of since the page being read began, so that page is not the end of the backlog. */
  private lost = false
  private closed = false
  private wake: (() => void) | null = null
  /** Settles when the follower stops: closed, or its deliverer threw. */
  readonly done: Promise<void>
  /** What stopped it, where it was not a close. */
  failure: unknown = null

  constructor(opts: FollowOptions, backlog: Backlog) {
    this.cursor = opts.after
    this.where = opts.where ?? {}
    this.deliver = opts.deliver
    this.limit = Math.max(1, opts.queue ?? 1_000)
    this.page = Math.max(1, opts.page ?? 500)
    this.backlog = backlog
    this.onCaught = opts.caught ?? null
    this.done = this.pump()
  }

  /** Whether it is caught up and reading live lines. */
  get live(): boolean {
    return !this.catching
  }

  /** A line just written. Called for every one; this decides whether it is this follower's. */
  offer(one: Held): void {
    if (this.closed || !matchesWhere(one.row, this.where)) return
    if (this.queue.length >= this.limit) {
      const i = this.queue.findIndex((held) => held.event.urgency === 'trace')
      if (i >= 0) {
        this.queue.splice(i, 1)
        this.dropped++
      } else if (one.event.urgency === 'trace') {
        this.dropped++
        return
      } else {
        // Nothing droppable is waiting: let it all go and read it back from the index.
        this.queue = []
        this.lost = true
        if (!this.catching) this.caughtUpAgain++
        this.catching = true
      }
    }
    this.queue.push(one)
    this.poke()
  }

  close(): void {
    this.closed = true
    this.queue = []
    this.poke()
  }

  private poke(): void {
    const wake = this.wake
    this.wake = null
    wake?.()
  }

  private async send(one: Held): Promise<void> {
    if (one.event.seq <= this.cursor) return
    await this.deliver(one.event, one.line)
    this.cursor = one.event.seq
  }

  private async pump(): Promise<void> {
    try {
      while (!this.closed) {
        if (this.catching) {
          this.lost = false
          const page = await this.backlog.after(this.cursor, this.where, this.page)
          for (const one of page) {
            if (this.closed) return
            await this.send(one)
          }
          if (page.length < this.page && !this.lost) {
            this.catching = false
            this.onCaught?.(this.cursor)
          }
          continue
        }
        const next = this.queue.shift()
        if (next) {
          await this.send(next)
          continue
        }
        await new Promise<void>((resolve) => {
          this.wake = resolve
        })
      }
    } catch (cause) {
      this.failure = cause
      this.closed = true
    }
  }
}
