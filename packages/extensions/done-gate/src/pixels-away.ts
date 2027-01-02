import { Worker } from 'node:worker_threads'
import { keptThread } from '@tade/core/kept-code'

// Pictures compared on a thread of their own (`pixels.ts`): one desktop
// picture is half a second of arithmetic, and this runs in the window.

/** Each a picture before and the same one after, by path. */
export type Pairs = readonly (readonly [string, string])[]

/** How long comparing may take, all of them. */
const MOST_MS = 3 * 60_000

const THREAD = new URL('./pixels-thread.ts', import.meta.url)

/** How much of each looks different (`shareApart`), in the order given. Throws where it could not be told. */
export function sharesApart(pairs: Pairs, ms = MOST_MS): Promise<number[]> {
  if (pairs.length === 0) return Promise.resolve([])
  return new Promise((resolve, reject) => {
    const worker = new Worker(THREAD, {
      name: 'tade pictures',
      workerData: pairs,
      ...keptThread(),
    })
    // Never a reason for the process to stay: what waits on it is.
    worker.unref()
    const done = (then: () => void) => {
      clearTimeout(timer)
      void worker.terminate()
      then()
    }
    const timer = setTimeout(
      () => done(() => reject(new Error(`comparing the pictures took longer than ${ms / 1_000}s`))),
      ms,
    )
    worker.once('message', (shares: number[]) => done(() => resolve(shares)))
    worker.once('error', (err: Error) =>
      done(() => reject(new Error(`comparing the pictures failed: ${err.message}`))),
    )
    // After an answer this settles nothing: the promise has settled already.
    worker.once('exit', (code) =>
      done(() =>
        reject(new Error(`comparing the pictures ended with nothing said (exit ${code})`)),
      ),
    )
  })
}
