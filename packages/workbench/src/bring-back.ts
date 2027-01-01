import { existsSync } from 'node:fs'
import { TASK_BRANCH_PREFIX, TODO_READS, todosFrom } from '@tade/core'
import { git, resolveBase } from '@tade/status'
import type { EventStore } from './events.ts'
import { besides, copiesOf, provePatch, putBack, startOf } from './kept.ts'
import { updateTaskFile } from './task-file-write.ts'
import { NameUsed, type TaskWorktree, taskFilePath } from './tasks.ts'
import type { CreateTaskRequest } from './workbench.ts'

// Bringing back what a removal kept (`kept.ts`): a new task in a worktree of
// its own, on the commits that were kept, with the files as they were left and
// not committed. A task's name is never used twice, so it is a new one, for the
// same to-do. No agent starts, and the copy stays until main has the work.

export interface BroughtBack {
  /** The new task. */
  task: string
  /** What was done, in a sentence or two. */
  said: string
}

export async function bringBack(
  deps: {
    home: string
    log: Pick<EventStore, 'read' | 'append'>
    create(req: CreateTaskRequest): Promise<TaskWorktree>
  },
  req: { task: string; by: string },
): Promise<BroughtBack> {
  const [copy, ...older] = await copiesOf(deps.home, req.task)
  if (!copy) throw new Error(`nothing of ${req.task} is kept: main has all of its work`)
  if (!existsSync(copy.root)) throw new Error(`its project is not at ${copy.root} any more`)
  // All that can be wrong with the copy, before anything is made for it.
  await provePatch(copy)
  const { from, beside } = await startOf(copy)
  const events = await deps.log.read({ types: [...TODO_READS] })
  const was = events.findLast((one) => one.type === 'task_created' && one.task === req.task)
  const item = todosFrom(events).find((one) =>
    [...one.work, ...one.followUps].some((work) => work.task === req.task),
  )
  const said = was?.detail.intent_spoken
  const [project = '', ...rest] = req.task.split('/')
  const made = await freshTask(deps.create, rest.join('-'), copy.root, {
    project,
    root: copy.root,
    intent: typeof said === 'string' && said.trim() ? said : `Carry on ${req.task}`,
    context: `This is the work of ${req.task}, which was removed: its commits are on this branch, and what it had not committed is in the worktree.`,
    base: from,
    workspace: 'worktree',
    by: 'you',
    // One an agent started is on no list of the person's until now.
    ...(item && item.kind !== 'agents' ? { todo: item.id } : {}),
  })
  try {
    await putBack(copy, made.worktree)
    // Where its work began, not where it was left: what it has is its own commits.
    const base = (await resolveBase(copy.root))?.ref
    const began = base ? await git(copy.root, ['merge-base', base, from]) : null
    if (began?.ok)
      await updateTaskFile(taskFilePath(deps.home, made.id), (file) => {
        file.base = began.stdout.trim()
      })
    const more: string[] = []
    if (beside) {
      const branch = `${made.branch || `${TASK_BRANCH_PREFIX}${made.id.split('/')[1]}`}-branch`
      const put = await git(copy.root, ['branch', branch, beside])
      if (!put.ok) throw new Error(`git could not make ${branch}: ${put.stderr.trim()}`)
      more.push(`Its old branch was somewhere else, and is ${branch}.`)
    }
    if ((await besides(copy)).length > 0)
      more.push(`What it had staged, or in a checkout of its own, is as patches in ${copy.path}.`)
    // From a removal git stopped halfway through: it may have what the newer one does not.
    if (older.length > 0)
      more.push(`An earlier copy is in ${older.map((one) => one.path).join(', ')}.`)
    await deps.log.append({
      type: 'kept_work',
      task: req.task,
      detail: { state: 'brought back', as: made.id, by: req.by },
    })
    return { task: made.id, said: [`Back as ${made.id}.`, ...more].join(' ') }
  } catch (err) {
    throw new Error(
      `${made.id} was made for it, but not all of its work could be put there: ${err instanceof Error ? err.message : String(err)}. The copy is still in ${copy.path}`,
    )
  }
}

/** The first of `<name>-back`, `<name>-back-2`… no task and no branch has had. */
async function freshTask(
  create: (req: CreateTaskRequest) => Promise<TaskWorktree>,
  name: string,
  root: string,
  req: Omit<CreateTaskRequest, 'slug'>,
): Promise<TaskWorktree> {
  for (let n = 1; ; n++) {
    const slug = `${name}-back${n === 1 ? '' : `-${n}`}`
    const ref = `refs/heads/${TASK_BRANCH_PREFIX}${slug}`
    if ((await git(root, ['rev-parse', '--verify', '--quiet', ref])).ok) continue
    try {
      return await create({ ...req, slug })
    } catch (err) {
      if (!(err instanceof NameUsed)) throw err
    }
  }
}
