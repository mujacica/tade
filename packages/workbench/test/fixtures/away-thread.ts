import { parentPort, threadId, workerData } from 'node:worker_threads'
import type { AwayJob, AwayPiece } from '../../src/journal-away.ts'

// The worker boundary held by journal-away.test.ts: an answer marked with the
// thread it came from, or no answer at all when the read is meant to time out.

const job = workerData as AwayJob
if (job.filter.task === 'stuck') {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30_000)
} else {
  const rows = [
    {
      seq: 1,
      ts: '2026-09-11T09:00:00.000Z',
      type: 'output',
      urgency: 'trace',
      task: null,
      lane: null,
      run: null,
      detail: { threadId },
    },
  ]
  parentPort?.postMessage({ rows, more: false } satisfies AwayPiece)
}
