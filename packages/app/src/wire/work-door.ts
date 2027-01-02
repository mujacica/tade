import { Worker } from 'node:worker_threads'
import { keptThread } from '@tade/core/kept-code'
import type { WorkAnswer, WorkJob } from './work.ts'

// The thread agents' records are read on, as the window holds it.
//
// It is started by the first ask and ended when nobody has asked for a while.
// It can never hold the window up: every ask has a deadline, and a thread that
// breaks or is stuck is ended and what was asked of it fails. What it hands
// back is JSON, which crosses as one string and is passed on as it is.

/** What the window asks. `signal` ends an ask nobody is waiting for. */
export interface WorkDoor {
  ask(job: WorkJob, signal: AbortSignal): Promise<WorkAnswer>
}

/** Too much asked at once: worth asking again. */
export class WorkBusy extends Error {}

/** What goes to the thread, and what comes back. */
export type ToWork = { id: number; job: WorkJob } | { id: number; stop: true }
export type FromWork =
  { id: number; answer: WorkAnswer } | { id: number; failed: string } | { ready: true }

/** How many asks are taken at once: every stream there may be, and pages beside them. */
const MOST = 32
/** How long one ask may take once the thread is reading, over what it was told to wait for something new. */
const ASK_MS = 30_000
/**
 * How long a new thread may take to be ready. Apart from `ASK_MS` because
 * loading its modules is not reading: counted together, a slow machine's start
 * was a stuck reading, and a short deadline ended a thread before it read anything.
 */
const START_MS = 30_000
/** How long the thread is kept with nothing to do. */
const IDLE_MS = 60_000
/** A record that needs more than this ends the thread, never the window. */
const HEAP_MB = 512

interface Asked {
  resolve(answer: WorkAnswer): void
  reject(err: Error): void
  /** Starts its deadline: once the thread is ready to read it. */
  arm(): void
}

export interface WorkThreadOptions {
  /** The program that answers (`serveWork`). */
  entry: URL
  askMs?: number
  startMs?: number
  idleMs?: number
}

export function workThread(opts: WorkThreadOptions): WorkDoor & { close(): void } {
  const waiting = new Map<number, Asked>()
  let worker: Worker | null = null
  /** Whether `worker` said it is ready, and the deadline for it to. */
  let ready = false
  let starting: ReturnType<typeof setTimeout> | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  let count = 0

  const end = (why: string) => {
    const was = worker
    worker = null
    ready = false
    clearTimeout(idle)
    clearTimeout(starting)
    void was?.terminate()
    // Each takes itself off the list as it is answered.
    for (const one of [...waiting.values()]) one.reject(new Error(why))
  }
  const running = (): Worker => {
    clearTimeout(idle)
    if (worker !== null) return worker
    const made = new Worker(opts.entry, {
      name: 'tade agents’ work',
      resourceLimits: { maxOldGenerationSizeMb: HEAP_MB },
      ...keptThread(),
    })
    made.unref()
    made.on('message', (said: FromWork) => {
      if ('ready' in said) {
        if (worker !== made) return
        ready = true
        clearTimeout(starting)
        for (const one of [...waiting.values()]) one.arm()
        return
      }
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
    const startMs = opts.startMs ?? START_MS
    starting = setTimeout(() => {
      if (worker === made) end(`it took longer than ${startMs / 1_000}s to start`)
    }, startMs)
    starting.unref()
    return made
  }

  return {
    ask(job, signal) {
      if (signal.aborted) return Promise.reject(new Error('nobody is waiting for it'))
      if (waiting.size >= MOST)
        return Promise.reject(new WorkBusy('too much is being read at once'))
      count += 1
      const id = count
      const thread = running()
      const ms = (opts.askMs ?? ASK_MS) + (job.kind === 'follow' ? job.waitMs : 0)
      return new Promise((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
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
          worker?.postMessage({ id, stop: true } satisfies ToWork)
        }
        const arm = () => {
          if (timer !== undefined) return
          timer = setTimeout(() => {
            over(() => reject(new Error(`it took longer than ${ms / 1_000}s`)))
            end('another reading was stuck')
          }, ms)
          timer.unref()
        }
        signal.addEventListener('abort', gone, { once: true })
        waiting.set(id, {
          resolve: (answer) => over(() => resolve(answer)),
          reject: (err) => over(() => reject(err)),
          arm,
        })
        if (ready) arm()
        thread.postMessage({ id, job } satisfies ToWork)
      })
    },
    close: () => end('Tade is closing'),
  }
}
