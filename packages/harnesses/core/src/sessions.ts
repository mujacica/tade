import type { TaskId } from '@tade/core'

// The conversations a harness keeps for a folder, as a person picking one up
// again sees them: when each was last written to and the first thing said in
// it. Every adapter reads its own record (`WorkerAdapter.sessions`), and lists
// at most the newest `SESSIONS_LISTED` of them.

/** A conversation a harness keeps, as `WorkerAdapter.sessions` lists one. */
export interface HarnessSession {
  /** The harness's own id for it: what `carrySession` is handed back. */
  id: string
  /** When it was last written to. */
  at: number
  /** The first thing said in it, on one line; empty where nothing was. */
  first: string
  /**
   * Which of the tasks it was asked about this is the conversation of, or
   * null for one no task of Tade's has. How a task's conversation is named is
   * the harness's own business (`conversationKey`), so it says.
   */
  task: TaskId | null
}

/** How many of a folder's conversations are listed: the ones a person would look for. */
export const SESSIONS_LISTED = 30

/**
 * The handler for a look at the disk that may find nothing there: a file or
 * folder that is not there answers `answer`, and anything else that went
 * wrong is thrown — a look that failed is not a look that found nothing.
 */
export function ifMissing<T>(answer: T): (problem: unknown) => T {
  return (problem) => {
    const code = (problem as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return answer
    throw problem
  }
}
