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

/** A task that opened a review, and the branch it is on: what a forge is asked about. */
export interface Reviewing {
  task: string
  branch: string
}

/** How long after a review was opened a forge is still asked what became of it. */
export const REVIEWING_MS = 30 * 24 * 60 * 60_000
/** How many reviews of one project are asked about at one look, the newest. */
export const REVIEWING_MOST = 30

/**
 * The tasks in one project that opened a review nobody has said settled yet, whatever finishes
 * them: a merge is a fact about the work (`todosFrom`), not only a rule's. A task that was since
 * removed is asked about too — its branch is the journal's, its file being gone. One in a shared
 * checkout is only where it named the branch: the checkout's is everybody's.
 */
export function reviewingFrom(
  events: readonly TadeEvent[],
  project: string,
  now: number,
): Reviewing[] {
  const branches = new Map<string, string>()
  const open = new Map<string, Reviewing & { at: number }>()
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  for (const event of events) {
    const { detail } = event
    if (event.type === 'tool_call') {
      if (detail.tool !== 'review_open') continue
      const input = (detail.input ?? {}) as Record<string, unknown>
      const task = event.task ?? text(input.task)
      const branch = text(input.branch) || branches.get(task)
      open.delete(task)
      if (task.startsWith(`${project}/`) && branch)
        open.set(task, { task, branch, at: Date.parse(event.ts) })
      continue
    }
    if (!event.task) continue
    if (event.type === 'review_settled') open.delete(event.task)
    else if (event.type === 'task_named' || detail.workspace !== 'checkout') {
      const branch = text(detail.branch)
      if (branch) branches.set(event.task, branch)
    }
  }
  return [...open.values()]
    .filter((one) => now - one.at < REVIEWING_MS)
    .slice(-REVIEWING_MOST)
    .map(({ task, branch }) => ({ task, branch }))
}

/** What `reviewingFrom` folds. */
export const REVIEWING_READS = [
  'task_created',
  'task_named',
  'tool_call',
  'review_settled',
] as const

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
