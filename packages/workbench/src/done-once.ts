import { finishedTasks } from '@tade/core'
import type { EventStore } from './events.ts'

// A task finishes once per time it is worked on. Its agent saying so and the
// orchestrator marking it can both arrive for the same finish — the
// orchestrator acting on an older look while the agent ends its turn — and a
// second `task_done` is a second time for everything that waits on it, with
// nothing to say which was meant. So whoever writes one asks the journal first.
//
// "Already finished" is the task's latest word being `task_done` (`finishedTasks`),
// not "some `task_done` ever": a task started again since, or sent back by its
// gate to an agent still running, has not finished this time yet, and one made again under the same name is new work.

/** Whether the journal already says this task is finished, as of its latest word. */
export async function finishedAlready(
  log: Pick<EventStore, 'read'>,
  task: string,
): Promise<boolean> {
  const lines = await log.read({
    task,
    types: ['task_done', 'run_started', 'gate_settled', 'task_created', 'task_removed'],
  })
  return finishedTasks(lines).has(task)
}
