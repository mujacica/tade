import { readTaskFile } from '../src/tasks.ts'
import type { Workbench } from '../src/workbench.ts'

/**
 * Whether each task made from now on was already parked when it came to be:
 * its task file read as the line saying it was made is written, which is after
 * the file exists and before anything parks it a moment later.
 *
 * Work that is parked a moment after it is made was ready in between, and a
 * queue pass that landed there found it ready to start — which, for a request
 * from outside, asked its source again and told the orchestrator it was held.
 * Reading the file once everything returned cannot see that moment; this can.
 */
export function parkedWhenMade(client: Workbench, home: string): Map<string, boolean> {
  const seen = new Map<string, boolean>()
  const append = client.log.append.bind(client.log)
  client.log.append = async (event) => {
    if (event.type === 'task_created' && event.task) {
      seen.set(event.task, (await readTaskFile(home, event.task))?.parked === true)
    }
    return append(event)
  }
  return seen
}
