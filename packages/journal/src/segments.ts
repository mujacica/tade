import { type TadeEvent, URGENCY_RANK, type Urgency } from '@tade/core/events'
import { CHAIN_HASH } from '@tade/core/feeds'
import type { IndexRow, Position } from '@tade/journal-index-core'
import { z } from 'zod'

// A server's journal, cut into sealed segments: the rules, pure. The file work
// is `files.ts`, the one writer `journal.ts`.
//
// `journal/000001.jsonl`, `000002.jsonl`, …: the newest is appended to, and is
// sealed at 256 MB or when a line from a new month arrives, whichever comes
// first, so retention and export can work a month at a time and no file is
// ever huge. A sealed segment is immutable except for compaction, which drops
// samples and only samples (`SAMPLED_TYPES`), and erasure (team mode). `seq` is
// global and never renumbered: compaction leaves gaps, so a client's cursor
// stays valid across it.
//
// **The chain.** Every line that is not a sample is chained, `h = sha256(h ‖
// line)` (`chainNext`, the feeds' rule), so the journal is one tamper-evident
// order and a node's copy on the master can be checked line for line. Samples
// are left out of it, which is what lets compaction drop them without the chain
// moving. The manifest keeps the chain where each segment begins and ends, so
// nothing has to read the whole journal to know where it stands.

/** A segment is sealed once it would pass this many bytes. */
export const SEGMENT_MAX_BYTES = 256 * 1024 * 1024

/** What a segment file is called: six digits, so they sort as they were made. */
export function segmentName(n: number): string {
  return `${String(n).padStart(6, '0')}.jsonl`
}

/** The segment number in a file's name, or null for a file that is not a segment. */
export function segmentNumber(name: string): number | null {
  const found = /^(\d{6,})\.jsonl$/.exec(name)
  return found ? Number(found[1]) : null
}

/** The UTC month an instant is in, `YYYY-MM`: what a segment is sealed by. */
export function monthOf(ts: string | number): string {
  return new Date(ts).toISOString().slice(0, 7)
}

/** One segment, as the manifest holds it. */
export const SegmentEntry = z.strictObject({
  n: z.int().positive(),
  /** The month its lines were written in. */
  month: z.string().regex(/^\d{4}-\d{2}$/),
  opened: z.string(),
  /** When it was sealed; null for the one being written. */
  sealed: z.string().nullable(),
  /** The first and last `seq` it holds; null while it holds none. Kept after compaction. */
  first: z.int().nonnegative().nullable(),
  last: z.int().nonnegative().nullable(),
  /** Lines and bytes, as of its sealing or its last compaction; the open one's are measured. */
  lines: z.int().nonnegative(),
  bytes: z.int().nonnegative(),
  /** The chain before its first line, and after its last once sealed. */
  chainIn: z.string().regex(CHAIN_HASH),
  chainOut: z.string().regex(CHAIN_HASH).nullable(),
  /** When compaction last looked at it, so a sealed segment is not read again for nothing. */
  compacted: z.string().nullable().default(null),
})
export type SegmentEntry = z.infer<typeof SegmentEntry>

/** `segments.json`: every segment, in order, and the highest `seq` ever handed out. */
export const Manifest = z.strictObject({
  shape: z.literal(1),
  /**
   * The highest number handed out as of the last time this was written. The
   * newest lines may be samples compaction later dropped, so the numbering goes
   * on from the higher of this and what the files hold.
   */
  seq: z.int().nonnegative(),
  segments: z.array(SegmentEntry).min(1),
})
export type Manifest = z.infer<typeof Manifest>

/**
 * Whether the open segment is sealed before a batch is written: it holds
 * something, and the batch is from another month or would take it past the
 * ceiling. A batch is never split, so a segment may pass the ceiling by one
 * batch; one that holds nothing takes any batch, whatever its size or month.
 */
export function sealsBefore(
  open: Pick<SegmentEntry, 'month' | 'lines' | 'bytes'>,
  batch: { month: string; bytes: number },
  maxBytes: number = SEGMENT_MAX_BYTES,
): boolean {
  if (open.lines === 0) return false
  return batch.month !== open.month || open.bytes + batch.bytes > maxBytes
}

/** The segment a `seq` was written into, by the manifest's ranges; null where none holds it. */
export function segmentHolding(manifest: Manifest, seq: number): SegmentEntry | null {
  for (const entry of manifest.segments) {
    if (entry.first !== null && entry.last !== null && seq >= entry.first && seq <= entry.last)
      return entry
  }
  return null
}

/**
 * The project a task id is in: what comes before its first slash. A task id is
 * `<project>/<name>`; anything else is in no project of its own.
 */
export function projectOfTask(task: string | null): string | null {
  if (task === null) return null
  const slash = task.indexOf('/')
  return slash > 0 ? task.slice(0, slash) : null
}

/**
 * One event as a line, without its newline: the fields in the order local Tade
 * writes them, with `actor`, `for` and `project` only where they say something,
 * so a line nobody gave them reads exactly as it always did.
 */
export function lineOf(event: TadeEvent): string {
  const { seq, ts, type, urgency, task, lane, run, actor, for: whose, project, detail } = event
  return JSON.stringify({
    seq,
    ts,
    type,
    urgency,
    task,
    lane,
    run,
    ...(actor ? { actor } : {}),
    ...(whose ? { for: whose } : {}),
    ...(project ? { project } : {}),
    detail,
  })
}

/** The rank an urgency reads as, and the least urgent for one this does not know. */
export function rankOf(urgency: string): number {
  return URGENCY_RANK[urgency as Urgency] ?? URGENCY_RANK.trace
}

/** What the index holds of one line: its columns, and where it is. */
export function rowOf(event: TadeEvent, origin: string, at: Position): IndexRow {
  const ts = Date.parse(event.ts)
  return {
    origin,
    seq: event.seq,
    ts: Number.isNaN(ts) ? 0 : ts,
    type: event.type,
    rank: rankOf(event.urgency),
    actor: event.actor ?? null,
    for: event.for ?? null,
    project: event.project ?? projectOfTask(event.task ?? null),
    task: event.task ?? null,
    lane: event.lane ?? null,
    seg: at.seg,
    off: at.off,
    len: at.len,
  }
}

/**
 * A line read back, as an event, or null where it is not one: a journal line
 * is a JSON object with a whole-number `seq` and a `type`, and anything else is
 * a line somebody will be told about rather than one anything reads.
 */
export function eventOf(line: string): TadeEvent | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  const one = parsed as Partial<TadeEvent> | null
  if (typeof one !== 'object' || one === null) return null
  if (!Number.isInteger(one.seq) || typeof one.type !== 'string') return null
  return {
    ...one,
    ts: typeof one.ts === 'string' ? one.ts : '',
    urgency: one.urgency ?? 'routine',
    task: one.task ?? null,
    lane: one.lane ?? null,
    run: one.run ?? null,
    detail: one.detail ?? {},
  } as TadeEvent
}
