import { readFileSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { shareApart } from './pixels.ts'
import type { Pairs } from './pixels-away.ts'

// The thread pictures are compared on (`pixels-away.ts`). Said back, and gone.

parentPort?.postMessage(
  (workerData as Pairs).map(([before, after]) =>
    shareApart(readFileSync(before), readFileSync(after)),
  ),
)
