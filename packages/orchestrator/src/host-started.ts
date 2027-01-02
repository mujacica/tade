import { type PastLimit, pastLimitSays } from '@tade/core'
import type { LaneRecord } from '@tade/workbench'

/**
 * An agent started, as the orchestrator is told it: what became of it, and never the lane's `spec`.
 *
 * How it was launched is no use to a model, and names other projects' folders: the command is in
 * Tade's own checkout where it runs from source, and the search fence in its environment is a list
 * of every other project. On 29 Dec 2026 that had a company's orchestrator told that a start which
 * worked had failed, its whole answer held back (`answered`, `host-scope.ts`).
 */
export function startedAs(
  lane: Pick<LaneRecord, 'id' | 'task' | 'alive' | 'exitCode' | 'harness' | 'account'> & {
    over?: PastLimit
    passed?: string
    pictures?: string
  },
) {
  const { id, task, alive, exitCode, harness, account, over, passed, pictures } = lane
  return {
    id,
    task,
    alive,
    // How it ended, where it ended at once.
    ...(typeof exitCode === 'number' ? { exitCode } : {}),
    ...(harness ? { harness } : {}),
    ...(account ? { account } : {}),
    ...(passed ? { passed } : {}),
    // That it was not given the pictures attached, where it works in a box.
    ...(pictures ? { pictures } : {}),
    ...(over ? { said: pastLimitSays(task.split('/')[0] ?? '', over) } : {}),
  }
}
