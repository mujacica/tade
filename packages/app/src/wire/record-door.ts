import { Worker } from 'node:worker_threads'
import { keptThread } from '@tade/core/kept-code'
import type { HistoryAsk, HistoryPage } from '@tade/harnesses-core'
import type { RecordAnswer, RecordJob } from './record.ts'

// The thread the orchestrator's record is searched on, as the window holds it.
//
// It is started by the first search and ended when nobody has searched for a
// while. It can never hold the window up: every ask has a deadline, and a thread
// that breaks or is stuck is ended and the ask fails.

/** What the window asks. `signal` ends an ask nobody is waiting for. */
export interface RecordDoor {
  ask(job: RecordJob, signal: AbortSignal): Promise<RecordAnswer>
}

/** The record read through that thread, as a window reads its own scrollback (`AppOptions.history`). */
export function historyThrough(
  door: RecordDoor,
): (ask: HistoryAsk, id?: string) => Promise<HistoryPage> {
  const whole = new AbortController().signal
  return (ask, id) =>
    door.ask(
      { kind: 'history', ask, ...(id === undefined ? {} : { id }) },
      whole,
    ) as Promise<HistoryPage>
}

/** Too many searches at once: worth asking again. */
export class RecordBusy extends Error {}

/** What goes to the thread, and what comes back. */
export type ToThread = { id: number; job: RecordJob; of?: unknown } | { id: number; stop: true }
export type FromThread = { id: number; answer: RecordAnswer } | { id: number; failed: string }

/** How many asks are taken at once. */
const MOST = 6
/** How long one ask may take. */
const ASK_MS = 15_000
/** How long the thread is kept with nothing to do. */
const IDLE_MS = 60_000
/** A record line that needs more than this ends the thread, never the window. */
const HEAP_MB = 512

interface Asked {
  resolve(answer: RecordAnswer): void
  reject(err: Error): void
}

export interface RecordThreadOptions {
  /** The program that answers (`serveRecord`). */
  entry: URL
  /** What it is started with. Plain data. */
  data: unknown
  /** Which record a job is read out of, as it is now: handed to the program with it. Plain data. */
  of?: (job: RecordJob) => unknown
  askMs?: number
  idleMs?: number
}

export function recordThread(opts: RecordThreadOptions): RecordDoor & { close(): void } {
  const askMs = opts.askMs ?? ASK_MS
  const waiting = new Map<number, Asked>()
  let worker: Worker | null = null
  let idle: ReturnType<typeof setTimeout> | undefined
  let count = 0

  const end = (why: string) => {
    const was = worker
    worker = null
    clearTimeout(idle)
    void was?.terminate()
    // Each takes itself off the list as it is answered.
    for (const one of [...waiting.values()]) one.reject(new Error(why))
  }
  const running = (): Worker => {
    clearTimeout(idle)
    if (worker !== null) return worker
    const made = new Worker(opts.entry, {
      name: 'tade record',
      workerData: opts.data,
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
      ...keptThread(),
    })
    made.unref()
    made.on('message', (said: FromThread) => {
      const one = waiting.get(said.id)
      if (one === undefined) return
      if ('answer' in said) one.resolve(said.answer)
      else one.reject(new Error(said.failed))
    })
    made.on('error', (err: Error) => {
      if (worker === made) end(err.message)
    })
    made.on('exit', (code) => {
      if (worker === made) end(`it ended with nothing said (exit ${code})`)
    })
    worker = made
    return made
  }

  return {
    ask(job, signal) {
      if (signal.aborted) return Promise.reject(new Error('nobody is waiting for it'))
      if (waiting.size >= MOST) return Promise.reject(new RecordBusy('too many searches at once'))
      count += 1
      const id = count
      const thread = running()
      return new Promise((resolve, reject) => {
        const over = (then: () => void) => {
          if (!waiting.delete(id)) return
          clearTimeout(timer)
          signal.removeEventListener('abort', gone)
          if (waiting.size === 0 && worker !== null) {
            idle = setTimeout(() => end('it was ended'), opts.idleMs ?? IDLE_MS)
            idle.unref()
          }
          then()
        }
        const gone = () => {
          over(() => reject(new Error('nobody is waiting for it')))
          worker?.postMessage({ id, stop: true } satisfies ToThread)
        }
        const timer = setTimeout(() => {
          over(() => reject(new Error(`it took longer than ${askMs / 1_000}s`)))
          end('another search was stuck')
        }, askMs)
        timer.unref()
        signal.addEventListener('abort', gone, { once: true })
        waiting.set(id, {
          resolve: (answer) => over(() => resolve(answer)),
          reject: (err) => over(() => reject(err)),
        })
        thread.postMessage({
          id,
          job,
          ...(opts.of ? { of: opts.of(job) } : {}),
        } satisfies ToThread)
      })
    },
    close: () => end('Tade is closing'),
  }
}
