import type { MessagePort } from 'node:worker_threads'
import { type ReadRecord, runRecordJob } from './record.ts'
import type { FromThread, ToThread } from './record-door.ts'

/**
 * The thread's own end: every job it is sent, answered or said to have failed. `reads` is the
 * record a job names (`RecordThreadOptions.of`).
 */
export function serveRecord(port: MessagePort, reads: (of: unknown) => ReadRecord): void {
  const stopped = new Set<number>()
  const going = new Set<number>()
  const say = (said: FromThread) => port.postMessage(said)
  port.on('message', (said: ToThread) => {
    if ('stop' in said) {
      if (going.has(said.id)) stopped.add(said.id)
      return
    }
    const { id, job, of } = said
    going.add(id)
    runRecordJob(job, reads(of), () => stopped.has(id))
      .then(
        (answer) => say({ id, answer }),
        (err: unknown) => say({ id, failed: err instanceof Error ? err.message : String(err) }),
      )
      .finally(() => {
        going.delete(id)
        stopped.delete(id)
      })
  })
}
