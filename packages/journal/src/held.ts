import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  CHAIN_HASH,
  CHAIN_START,
  chainNext,
  EPOCH_ID,
  type Epoch,
  laterEpoch,
} from '@tade/core/feeds'
import { isSample } from '@tade/core/journal'
import { rename } from '@tade/core/rename'
import type { JournalIndex } from '@tade/journal-index-core'
import { z } from 'zod'
import { isErrno, SegmentFiles } from './files.ts'
import type { Held } from './follow.ts'
import type { Journal } from './journal.ts'
import { eventOf, monthOf, rowOf } from './segments.ts'

// Nodes are feeds (design §6.3). A node writes a journal of its own — its
// sandboxes, its lanes, its proxy's `usage` — and the master holds a read-only
// copy of it under `machines/<node>/`, written only by what the node gives it,
// with today's feed rules (`@tade/core`'s `feeds.ts`): one writer per feed, a
// cursor of `(node, epoch, seq)`, and the hash chain over every line that
// travels. The master's index covers the copy with the node as its origin, so
// "everything this task did on node-2" is one indexed read, and a follower of
// that origin hears each line as it is held.
//
// **What travels is everything but the samples**, which compaction drops at
// the node and which are not in its chain, so the node's compaction never
// moves the master's cursor. A node that loses the link keeps writing, and the
// master catches up by cursor when it is back.
//
// **Nothing is resolved by throwing anything away.** A node whose epoch moved
// on (it was restored) has the old copy set aside beside the new, and a batch
// whose chain does not follow from the copy is refused with the cursor the
// master holds, so the node sends again from there. A chain that disagrees at
// a number both hold is a fork: the copy is set aside and said, as a fork
// between machines is today (`feed_forked`).

/** What a node may be called: a name a folder can have and a person can read. */
export const NODE_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/

const Cursor = z.strictObject({
  seq: z.int().nonnegative(),
  h: z.string().regex(CHAIN_HASH),
})

/** One batch a node gives the master: its lines after a cursor, and the chain on both sides of them. */
export const Given = z.strictObject({
  node: z.string().regex(NODE_NAME),
  epoch: z.strictObject({ id: z.string().regex(EPOCH_ID), at: z.string().max(40) }),
  /** The cursor the lines follow, with the chain there as the node has it. */
  after: z.int().nonnegative(),
  h: z.string().regex(CHAIN_HASH),
  lines: z.array(z.string().max(1024 * 1024)).max(10_000),
  /** Where the lines end, with the chain there. */
  to: Cursor,
})
export type Given = z.infer<typeof Given>

/** How far the master holds one node's journal. */
export interface FeedHeld {
  node: string
  epoch: Epoch
  seq: number
  h: string
  /** Lines held. */
  n: number
}

const FeedFile = z.strictObject({
  node: z.string().regex(NODE_NAME),
  epoch: z.strictObject({ id: z.string().regex(EPOCH_ID), at: z.string() }),
  seq: z.int().nonnegative(),
  h: z.string().regex(CHAIN_HASH),
  n: z.int().nonnegative(),
})

/** What the master answers a batch with: taken, or refused with where it wants the node to send from. */
export type Taken =
  | { took: number; held: FeedHeld; setAside: string | null }
  | {
      refused: string
      /** Send again from here; null where the master holds nothing of this node's epoch yet. */
      want: FeedHeld | null
      /** The copy set aside because of this batch, where one was. */
      setAside: string | null
    }

export interface HeldFeedsOptions {
  /** `machines/` in the server's home. */
  root: string
  index: JournalIndex
  /** The master's journal, whose followers hear what is held. */
  journal?: Journal
  maxSegmentBytes?: number
  clock?: () => number
}

/** The nodes' journals the master holds, each in its own folder. */
export class HeldFeeds {
  private readonly root: string
  private readonly index: JournalIndex
  private journal: Journal | null
  private readonly maxBytes: number | undefined
  private readonly clock: () => number
  private readonly open = new Map<string, { files: SegmentFiles; held: FeedHeld }>()
  /** One batch at a time per node, so two arriving together cannot both follow the same cursor. */
  private readonly turns = new Map<string, Promise<unknown>>()

  constructor(opts: HeldFeedsOptions) {
    this.root = opts.root
    this.index = opts.index
    this.journal = opts.journal ?? null
    this.maxBytes = opts.maxSegmentBytes
    this.clock = opts.clock ?? Date.now
  }

  /** The master's journal, once it is open: its followers hear what is held. */
  heardBy(journal: Journal): void {
    this.journal = journal
  }

  private dirOf(node: string): string {
    return join(this.root, node)
  }

  /** Every node whose journal is held, and how far. */
  async list(): Promise<FeedHeld[]> {
    const names = await readdir(this.root).catch((cause: unknown) => {
      if (isErrno(cause, 'ENOENT')) return [] as string[]
      throw cause
    })
    const out: FeedHeld[] = []
    for (const name of names.sort()) {
      if (!NODE_NAME.test(name)) continue
      const held = await this.summary(name)
      if (held) out.push(held)
    }
    return out
  }

  /** How far one node's journal is held; null for one never heard from. */
  async summary(node: string): Promise<FeedHeld | null> {
    const open = this.open.get(node)
    if (open) return { ...open.held }
    const path = join(this.dirOf(node), 'feed.json')
    const text = await readFile(path, 'utf8').catch((cause: unknown) => {
      if (isErrno(cause, 'ENOENT')) return null
      throw cause
    })
    if (text === null) return null
    try {
      return FeedFile.parse(JSON.parse(text))
    } catch (cause) {
      // Never read as "never heard from": that would take the node's journal again from its first line over a copy that is there.
      throw new Error(
        `${path} does not say how far ${node}'s journal is held (${cause instanceof Error ? cause.message : String(cause)}); it was left as it is. Move ${this.dirOf(node)} aside to take that node's journal again from its start.`,
      )
    }
  }

  /** A held copy's files, for reading it through the master's index; null where none is held. */
  filesOf(node: string): SegmentFiles | null {
    return this.open.get(node)?.files ?? null
  }

  /** Open every held copy, so reads through the index find their files. */
  async openAll(): Promise<void> {
    for (const held of await this.list()) await this.opened(held.node, held)
  }

  private async opened(
    node: string,
    held: FeedHeld,
  ): Promise<{ files: SegmentFiles; held: FeedHeld }> {
    const found = this.open.get(node)
    if (found) return found
    const { files } = await SegmentFiles.open(join(this.dirOf(node), 'journal'), {
      ...(this.maxBytes !== undefined ? { maxBytes: this.maxBytes } : {}),
      clock: this.clock,
    })
    const one = { files, held }
    this.open.set(node, one)
    return one
  }

  private async writeHeld(held: FeedHeld): Promise<void> {
    const path = join(this.dirOf(held.node), 'feed.json')
    const tmp = `${path}.tmp`
    await writeFile(tmp, `${JSON.stringify(held)}\n`, { mode: 0o600 })
    await rename(tmp, path)
  }

  /** Set a copy aside beside where it was, and forget its rows: it is another history, kept and not read. */
  private async setAside(node: string, why: string): Promise<string> {
    const open = this.open.get(node)
    if (open) {
      await open.files.close()
      this.open.delete(node)
    }
    const stamp = new Date(this.clock()).toISOString().replace(/[:.]/g, '-')
    const aside = join(this.dirOf(node), `set-aside-${stamp}-${why}`)
    await mkdir(aside, { recursive: true, mode: 0o700 })
    for (const name of ['journal', 'feed.json']) {
      await rename(join(this.dirOf(node), name), join(aside, name)).catch((cause: unknown) => {
        // Nothing to set aside is nothing lost; anything else is.
        if (!isErrno(cause, 'ENOENT')) throw cause
      })
    }
    await this.index.rebuild({ origin: node }, [])
    return aside
  }

  /** Take one batch a node gave: checked against the copy, written, indexed, and heard. */
  take(given: Given): Promise<Taken> {
    const parsed = Given.safeParse(given)
    if (!parsed.success) {
      return Promise.resolve({
        refused: `that is not a batch of a node's journal: ${parsed.error.issues[0]?.message ?? 'unreadable'}`,
        want: null,
        setAside: null,
      })
    }
    const node = parsed.data.node
    const turn = (this.turns.get(node) ?? Promise.resolve()).then(() => this.takeNow(parsed.data))
    this.turns.set(
      node,
      turn.catch(() => {}),
    )
    return turn
  }

  private async takeNow(given: Given): Promise<Taken> {
    await mkdir(this.dirOf(given.node), { recursive: true, mode: 0o700 })
    let held = await this.summary(given.node)
    let setAside: string | null = null
    if (held && held.epoch.id !== given.epoch.id) {
      if (laterEpoch(given.epoch, held.epoch) < 0) {
        return {
          refused: `epoch ${given.epoch.id} is older than the one held (${held.epoch.id})`,
          want: held,
          setAside,
        }
      }
      // The node was restored: the old life is kept beside the new one.
      setAside = await this.setAside(given.node, `epoch-${held.epoch.id}`)
      held = null
    }
    if (held === null) {
      held = { node: given.node, epoch: given.epoch, seq: 0, h: CHAIN_START, n: 0 }
    }
    if (given.after !== held.seq) {
      return {
        refused: `the batch follows line ${given.after}, and the copy holds up to ${held.seq}`,
        want: held,
        setAside,
      }
    }
    if (given.h !== held.h) {
      // Both hold line `after`, and their chains there disagree: two histories.
      setAside = await this.setAside(given.node, 'fork')
      return {
        refused: `the chain at line ${given.after} is not the one held, so the copy was set aside as a fork`,
        want: null,
        setAside,
      }
    }
    // Check every line before anything is written.
    const lines: { line: string; event: NonNullable<ReturnType<typeof eventOf>> }[] = []
    let chain = held.h
    let last = held.seq
    for (const line of given.lines) {
      const event = eventOf(line)
      if (event === null)
        return { refused: 'a line in the batch is not an event', want: held, setAside }
      if (event.seq <= last)
        return { refused: `line ${event.seq} is out of order`, want: held, setAside }
      if (isSample(event))
        return {
          refused: `line ${event.seq} is a sample, which never travels`,
          want: held,
          setAside,
        }
      chain = chainNext(chain, line)
      last = event.seq
      lines.push({ line, event })
    }
    if (lines.length > 0 && (last !== given.to.seq || chain !== given.to.h)) {
      return {
        refused: 'the chain the batch says it ends at is not the one its lines make',
        want: held,
        setAside,
      }
    }
    if (lines.length === 0) return { took: 0, held, setAside }
    const { files } = await this.opened(given.node, held)
    // A batch spanning a month goes in by month, as the master's own does.
    const heard: Held[] = []
    let start = 0
    while (start < lines.length) {
      const month = monthOf(lines[start]!.event.ts || this.clock())
      let end = start
      while (end < lines.length && monthOf(lines[end]!.event.ts || this.clock()) === month) end++
      const part = lines.slice(start, end)
      const at = await files.append(
        part.map((one) => ({ line: one.line, seq: one.event.seq, chained: true })),
        month,
      )
      const rows = part.map((one, i) => rowOf(one.event, given.node, at[i]!))
      await files.sync()
      await this.index.append(rows)
      part.forEach((one, i) => {
        heard.push({ event: one.event, line: one.line, row: rows[i]! })
      })
      start = end
    }
    const next: FeedHeld = { ...held, seq: last, h: chain, n: held.n + lines.length }
    await files.writeManifest()
    await this.writeHeld(next)
    this.open.set(given.node, { files, held: next })
    this.journal?.heardElsewhere(heard)
    return { took: lines.length, held: next, setAside }
  }

  /** Forget a node's copy whole: its folder and its rows. For a node that was removed, said by whoever asked. */
  async forget(node: string): Promise<void> {
    if (!NODE_NAME.test(node)) throw new Error(`${node} is not a node's name`)
    const open = this.open.get(node)
    if (open) await open.files.close()
    this.open.delete(node)
    await this.index.rebuild({ origin: node }, [])
    await rm(this.dirOf(node), { recursive: true, force: true })
  }

  async close(): Promise<void> {
    for (const turn of this.turns.values()) await turn
    for (const one of this.open.values()) await one.files.close()
    this.open.clear()
  }
}

/** Where the chain stands at points a node has already served, so a poller does not read a segment again. */
const KNOWN_MOST = 64

/**
 * What a node gives the master: its lines after the master's cursor, read
 * through its own index, with the chain on both sides. A cursor whose chain is
 * not the node's is a fork, and is answered with that instead of lines.
 */
export class FeedServer {
  private readonly journal: Journal
  private readonly known = new Map<number, string>()

  constructor(journal: Journal) {
    this.journal = journal
  }

  private remember(seq: number, h: string): void {
    this.known.delete(seq)
    this.known.set(seq, h)
    while (this.known.size > KNOWN_MOST) this.known.delete(this.known.keys().next().value!)
  }

  /** The chain at a `seq`: after every line that travels up to and including it. */
  private async chainAt(seq: number): Promise<string> {
    if (seq === 0) return CHAIN_START
    if (seq === this.journal.files.seq) return this.journal.chain
    const known = this.known.get(seq)
    if (known) return known
    const h = await this.journal.files.chainBefore(seq + 1)
    this.remember(seq, h)
    return h
  }

  async give(opts: {
    node: string
    epoch: Epoch
    after: number
    h: string
    limit?: number
    /**
     * At most this many bytes of lines, each counted as the JSON string it
     * travels as, so a batch fits a frame (`tade/1`'s `MAX_FRAME`). The first
     * line goes whatever its size, so a batch is never empty for want of room;
     * whoever sends it says where one is too large to.
     */
    maxBytes?: number
  }): Promise<Given | { forked: string }> {
    const here = await this.chainAt(opts.after)
    if (here !== opts.h) {
      return {
        forked: `the chain at line ${opts.after} is not this node's: its journal is another history`,
      }
    }
    const limit = Math.min(opts.limit ?? 2_000, 10_000)
    const lines: string[] = []
    let chain = here
    let to = opts.after
    let after = opts.after
    let bytes = 0
    let full = false
    while (lines.length < limit && !full) {
      // The lines exactly as the journal holds them: the chain is over those bytes.
      const page = await this.journal.rangeHeld({ order: 'asc', after, limit: 1_000 })
      for (const one of page) {
        if (lines.length >= limit) break
        if (isSample(one.event)) {
          after = one.event.seq
          continue
        }
        if (opts.maxBytes !== undefined) {
          const size = Buffer.byteLength(JSON.stringify(one.line))
          if (lines.length > 0 && bytes + size > opts.maxBytes) {
            full = true
            break
          }
          bytes += size
        }
        after = one.event.seq
        lines.push(one.line)
        chain = chainNext(chain, one.line)
        to = one.event.seq
      }
      if (page.length < 1_000) break
    }
    if (lines.length > 0) this.remember(to, chain)
    return {
      node: opts.node,
      epoch: opts.epoch,
      after: opts.after,
      h: opts.h,
      lines,
      to: { seq: to, h: chain },
    }
  }
}
