import { parentPort, workerData } from 'node:worker_threads'
import type { TadeEvent } from '@tade/core'
import { EventIndex } from './event-index.ts'
import { readMatching } from './events.ts'
import type { AwayJob } from './journal-away.ts'

// The thread a journal read runs on (`journal-away.ts`): out of the index on
// its own read-only connection where there is one, else through the file.
// Said back, and gone.

const job = workerData as AwayJob
const events: TadeEvent[] =
  job.index === null
    ? await readMatching(job.path, job.filter)
    : EventIndex.queryReadonly(job.index, job.filter)
parentPort?.postMessage(events)
