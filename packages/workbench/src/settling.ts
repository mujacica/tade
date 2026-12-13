import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { projectDir, type TadeEvent } from '@tade/core'
import type { EventStore } from './events.ts'
import { readTaskFile } from './tasks.ts'

// The `settled` done rule's half in the workbench: which tasks are waiting on
// their review to be merged or closed, and writing down that one was.
//
// The forge is asked by the review extension (`review.settled`), which holds
// the credential; what it heard is a `review_settled` line and nothing more.
// The rule is the window's (`ruleMet`), which writes `task_done` from it as it
// does for every rule, so nothing here finishes anything.

/** What a forge said became of a task's review. */
export interface SettledReview {
  state: 'merged' | 'closed'
  url: string
  number?: number
}

/**
 * The tasks in one project whose rule is `settled` and that have not finished:
 * the ones worth asking a forge about. None is the look spending nothing.
 */
export async function settlingIn(
  home: string,
  log: Pick<EventStore, 'read'>,
  project: string,
  /** Whose Tade asks, on a server with users: only its own tasks (`Workbench.scope`). */
  scope: { user: string; owner: boolean } | null = null,
): Promise<string[]> {
  // A project nothing was ever made in has no folder: no tasks, rather than a
  // failed look. Anything else is one, and throws.
  const folders = await readdir(join(projectDir(home, project), 'tasks')).catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return [] as string[]
      throw err
    },
  )
  const waiting: string[] = []
  for (const folder of folders.sort()) {
    const file = await readTaskFile(home, `${project}/${folder}`)
    if (file?.done !== 'settled') continue
    if (scope && (file.for === undefined ? !scope.owner : file.for !== scope.user)) continue
    waiting.push(file.id ?? `${project}/${folder}`)
  }
  if (waiting.length === 0) return []
  const finished = new Set(
    (await log.read({ types: ['task_done'] })).flatMap((event) => (event.task ? [event.task] : [])),
  )
  return waiting.filter((task) => !finished.has(task))
}

/**
 * Write down that a task's review settled — once: a look every ten minutes
 * finding the same closed review is not news, and a new line is only for a
 * review that settled differently, or again after its agent was started again.
 * Returns whether a line was written.
 */
export async function recordSettled(
  log: Pick<EventStore, 'read' | 'append'>,
  task: string,
  review: SettledReview,
): Promise<boolean> {
  const lines = await log.read({ task, types: ['run_started', 'review_settled'] })
  if (sameAsLast(lines, review)) return false
  await log.append({
    type: 'review_settled',
    task,
    detail: {
      state: review.state,
      url: review.url,
      ...(review.number !== undefined ? { number: review.number } : {}),
    },
  })
  return true
}

function sameAsLast(lines: readonly TadeEvent[], review: SettledReview): boolean {
  const last = lines.at(-1)
  return (
    last?.type === 'review_settled' &&
    last.detail.state === review.state &&
    last.detail.url === review.url
  )
}
