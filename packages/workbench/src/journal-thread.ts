import { parentPort, workerData } from 'node:worker_threads'
import type { TadeEvent } from '@tade/core'
import { EventIndex } from './event-index.ts'
import { readMatching } from './events.ts'
import type { AwayJob, AwayPiece } from './journal-away.ts'
import { todosOf } from './todos-fold.ts'

// The thread a journal read runs on (`journal-away.ts`): out of the index on
// its own read-only connection where there is one, else through the file.
// Said back a piece at a time, and gone.

/** How many rows a piece carries: a few milliseconds to take on the calling thread. */
const LINES = 2_000
const TODOS = 250

const job = workerData as AwayJob
const events: TadeEvent[] =
  job.index === null
    ? await readMatching(job.path, job.filter)
    : EventIndex.queryReadonly(job.index, job.filter)
const folded = job.todos ? todosOf(events, job.todos) : null
const rows: readonly unknown[] = folded?.items ?? events
const size = folded ? TODOS : LINES
let at = 0
const next = (): void => {
  const piece: AwayPiece = { rows: rows.slice(at, at + size), more: at + size < rows.length }
  at += size
  if (!piece.more && folded) piece.until = folded.until
  parentPort?.postMessage(piece)
}
parentPort?.on('message', next)
next()
