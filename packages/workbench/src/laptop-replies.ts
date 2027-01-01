import { open, rm, stat } from 'node:fs/promises'
import { dirname } from 'node:path'
import { LAPTOP_USER, laptopRepliesFile } from '@tade/core/home'
import { rename } from '@tade/core/rename'
import { type Compaction, lines, parsed } from './compact.ts'
import type { IndexedRow } from './event-index.ts'

// A laptop's orchestrator replies are a second copy of words its harness
// holds, written so a tade/1 stream can read them by the n in said_back. The
// copy is bounded with the journal that points at it, not by a clock of its
// own: a line no remaining pointer names can never be asked for, and the
// newest LAPTOP_REPLIES_KEEP pointed-at lines are all the copy keeps.
//
// The two files are rewritten together at journal opening, while the home
// lock excludes every other writer. The journal goes first: a crash between
// the renames leaves old words beside fewer pointers, never a pointer to words
// that are gone. The next open takes the extra words out.

/** The most replies the laptop's copy keeps across a compaction. */
export const LAPTOP_REPLIES_KEEP = 256

const CONVERSATION = `orchestrator:${LAPTOP_USER}`

interface Pointer {
  seq: number
  n: number
}

interface ReplyLine {
  raw: string
  /** Null for a torn or unknown line, which no reader can serve and compaction drops. */
  n: number | null
}

/** Compact the laptop's reply copy and its said_back pointers, or null when both already agree. */
export async function compactLaptopReplies(journalPath: string): Promise<Compaction | null> {
  const before = await stat(journalPath).catch(orMissing(null))
  if (!before?.isFile()) return null
  const path = laptopRepliesFile(dirname(journalPath))
  const messages = await readReplies(path)
  // No copy means there is nothing of ours to bound. Pointers already without
  // words are a different corruption, and this pass does not hide it by
  // deleting more of the journal.
  if (messages === null) return null

  const pointers: Pointer[] = []
  let read = 0
  let seqHigh = 0
  for await (const raw of lines(journalPath)) {
    read++
    const event = parsed(raw)
    if (event && typeof event.seq === 'number' && event.seq > seqHigh) seqHigh = event.seq
    if (event?.type !== 'said_back' || event.detail.conversation !== CONVERSATION) continue
    const n = event.detail.n
    if (typeof event.seq === 'number' && typeof n === 'number' && Number.isInteger(n)) {
      pointers.push({ seq: event.seq, n })
    }
  }

  // Only a line a remaining pointer names can still be served. Of those, the
  // newest N are kept; every other reply line, every torn line no reader can
  // parse, and every pointer to a line not kept go in the same pass, so the
  // stream never points into a hole and the file has a strict bound.
  const pointed = new Set(pointers.map((one) => one.n))
  const candidates = messages
    .filter((one): one is ReplyLine & { n: number } => one.n !== null && pointed.has(one.n))
    .sort((a, b) => a.n - b.n)
  const kept = new Set(candidates.slice(-LAPTOP_REPLIES_KEEP).map((one) => one.n))
  const droppedPointers = pointers.filter((one) => !kept.has(one.n))
  const droppedMessages = messages.filter((one) => one.n === null || !kept.has(one.n))
  if (droppedPointers.length === 0 && droppedMessages.length === 0) return null

  const gone: IndexedRow[] = droppedPointers.map((one) => ({ seq: one.seq, type: 'said_back' }))
  const droppedSeq = new Set(droppedPointers.map((one) => one.seq))
  const journalTmp = `${journalPath}.compacting`
  const repliesTmp = `${path}.compacting`
  const keptMessages = messages.filter((one) => one.n !== null && kept.has(one.n))
  const changesJournal = droppedPointers.length > 0
  let bytesAfter = before.size
  let journalRenamed = false
  try {
    // Both replacements are complete and fsync'd before either rename. If the
    // second rename fails after the first, the old reply file is a safe
    // superset of what the new journal points at, and the warning says so.
    if (changesJournal) bytesAfter = await rewriteJournal(journalPath, journalTmp, droppedSeq)
    await writeReplies(repliesTmp, keptMessages)
    if (changesJournal) {
      await rename(journalTmp, journalPath)
      journalRenamed = true
    }
    await rename(repliesTmp, path)
  } catch (cause) {
    // Cleanup gets the original error first if it also fails; neither failure
    // replaces the other on the way out. Wait for both removals even when one
    // fails, so no temp file is left running after the error is reported.
    const cleanup = await Promise.allSettled([
      rm(journalTmp, { force: true }),
      rm(repliesTmp, { force: true }),
    ])
      .then((results) =>
        results.flatMap((one) => (one.status === 'rejected' ? [one.reason as unknown] : [])),
      )
      .catch((also: unknown) => [also])
    if (!journalRenamed) {
      if (cleanup.length > 0) {
        throw new AggregateError([cause, ...cleanup], 'compaction and its cleanup both failed')
      }
      throw cause
    }
    return {
      read,
      dropped: droppedPointers.length,
      laptopReplies: droppedMessages.length,
      warning: `the laptop's orchestrator reply file was not compacted; its old words remain beside the new journal pointers: ${String(cause)}${cleanup.length === 0 ? '' : `; a temporary file also remained: ${cleanup.map(String).join('; ')}`}`,
      restated: [],
      folded: 0,
      merged: [],
      quieted: 0,
      gone,
      bytesBefore: before.size,
      bytesAfter,
      stillOver: null,
      seqHigh,
    }
  }

  return {
    read,
    dropped: droppedPointers.length,
    laptopReplies: droppedMessages.length,
    restated: [],
    folded: 0,
    merged: [],
    quieted: 0,
    gone,
    bytesBefore: before.size,
    bytesAfter,
    stillOver: null,
    seqHigh,
  }
}

/** The reply file's lines, or null where no copy exists. */
async function readReplies(path: string): Promise<ReplyLine[] | null> {
  const out: ReplyLine[] = []
  try {
    for await (const raw of lines(path)) out.push({ raw, n: replyNumber(raw) })
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw cause
  }
  return out
}

/** A reply line's own number; null for a line this pass will not interpret. */
function replyNumber(raw: string): number | null {
  const one = parsed(raw) as unknown as { n?: unknown; text?: unknown } | null
  if (one === null) return null
  return typeof one.n === 'number' &&
    Number.isInteger(one.n) &&
    one.n > 0 &&
    typeof one.text === 'string'
    ? one.n
    : null
}

/** `fallback` for a file that is not there; every other failure is thrown. */
function orMissing<T>(fallback: T): (cause: unknown) => T {
  return (cause) => {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw cause
  }
}

/** Write the journal without the pointers this pass took out. */
async function rewriteJournal(
  path: string,
  tmp: string,
  dropped: ReadonlySet<number>,
): Promise<number> {
  const fh = await open(tmp, 'w', 0o600)
  let written = 0
  try {
    let batch: string[] = []
    let pending = 0
    const flush = async () => {
      if (pending === 0) return
      const text = batch.join('')
      batch = []
      pending = 0
      await fh.write(text)
      written += Buffer.byteLength(text)
    }
    for await (const raw of lines(path)) {
      const event = parsed(raw)
      if (event && typeof event.seq === 'number' && dropped.has(event.seq)) continue
      batch.push(raw, '\n')
      pending += raw.length + 1
      if (pending >= 1_048_576) await flush()
    }
    await flush()
    await fh.sync()
  } finally {
    await fh.close()
  }
  return written
}

/** Write the reply lines kept, preserving their own n and their order. */
async function writeReplies(path: string, kept: readonly ReplyLine[]): Promise<void> {
  const fh = await open(path, 'w', 0o600)
  try {
    for (const one of kept) await fh.write(`${one.raw}\n`)
    await fh.sync()
  } finally {
    await fh.close()
  }
}
