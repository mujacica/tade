import { Worker } from 'node:worker_threads'
import type { EventFilter, TadeEvent } from '@tade/core'

// A journal read on a thread of its own. The index is a synchronous database,
// so awaiting EventLog.read does not keep the window's thread free: the query
// has already run before its promise exists. A read that must not hold the
// window goes through here instead. A thread costs about 150ms to start, none
// of it on the calling thread, and is ended as soon as it has answered.

/** What the thread is handed: where to look, and what for. */
export interface AwayJob {
  path: string
  /** The index beside it, or null where there is none and the file is read through. */
  index: string | null
  filter: EventFilter
}

/** How long a read may take before its thread is ended and the read fails. */
export const AWAY_MS = 30_000

const THREAD = new URL('./journal-thread.ts', import.meta.url)

/**
 * What `filter` matches, read on a thread of its own. Throws where the thread
 * died, ended without a word or took past its deadline, naming which: a read
 * that could not happen is never answered as one that found nothing.
 */
export function readAway(
  where: { path: string; index: string | null },
  filter: EventFilter,
  opts: { entry?: URL; ms?: number } = {},
): Promise<TadeEvent[]> {
  const job: AwayJob = { ...where, filter }
  const ms = opts.ms ?? AWAY_MS
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (then: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      then()
    }
    const worker = new Worker(opts.entry ?? THREAD, { name: 'tade journal', workerData: job })
    // Never a reason for the process to stay: the request waiting on it is.
    worker.unref()
    const timer = setTimeout(
      () => done(() => reject(new Error(`reading the journal took longer than ${ms / 1_000}s`))),
      ms,
    )
    worker.once('message', (events: TadeEvent[]) => done(() => resolve(events)))
    worker.once('error', (error: Error) =>
      done(() => reject(new Error(`reading the journal failed: ${error.message}`))),
    )
    worker.once('exit', (code) =>
      done(() => reject(new Error(`reading the journal ended with nothing said (exit ${code})`))),
    )
  })
}
