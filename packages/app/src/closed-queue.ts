import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { PROJECTS_DIR } from '@tade/core'
import { readTaskFileAt } from '@tade/core/task-file-read'

// Queued work in projects that are not open here.
//
// `Live` folds the queue out of the projects status looked at, which are the
// open ones, so work queued in a project that was closed since is in no list
// at all — the page showed it nowhere, and the person had no way to know 133
// tasks were waiting for a project to be opened. This counts them, out of the
// task files under Tade's own home, by the queue's own rule (`start`, and no
// agent ever started), so the closed project's row can say how many wait.

/** How often the closed projects' task files are read, at the most: they change when somebody queues into one. */
export const CLOSED_QUEUE_MS = 60_000

/**
 * How many queued tasks wait in each project that is not open, by project.
 *
 * A project whose folder could not be listed is **left out**, never counted as
 * nought — a look that could not look is not a look that found nothing — and
 * why is handed to `warn`. A task file that is not one is skipped, as the
 * status beat skips it.
 */
export async function closedQueued(
  home: string,
  open: ReadonlySet<string>,
  started: ReadonlySet<string>,
  warn: (why: string) => void,
): Promise<Map<string, number>> {
  const root = join(home, PROJECTS_DIR)
  const out = new Map<string, number>()
  let folders: string[]
  try {
    folders = await readdir(root)
  } catch (problem) {
    if ((problem as NodeJS.ErrnoException).code !== 'ENOENT') warn(listed(root, problem))
    return out
  }
  for (const folder of folders) {
    const tasks = join(root, folder, 'tasks')
    let names: string[]
    try {
      names = await readdir(tasks)
    } catch (problem) {
      // A project with no tasks folder has nothing queued; any other failure is said.
      if ((problem as NodeJS.ErrnoException).code !== 'ENOENT') warn(listed(tasks, problem))
      continue
    }
    for (const name of names) {
      const read = await readTaskFileAt(join(tasks, name, 'task.yaml'))
      if (read.kind !== 'ok') continue
      // A file that does not say whose it is (written before ids were kept) is
      // not guessed at from its folder, whose name loses the id's slashes.
      const { id, project, start } = read.value
      if (id === undefined || project === undefined || !start) continue
      if (open.has(project) || started.has(id)) continue
      out.set(project, (out.get(project) ?? 0) + 1)
    }
  }
  return out
}

const listed = (path: string, problem: unknown): string =>
  `the queued work of closed projects could not be read: ${path}: ${
    problem instanceof Error ? problem.message : String(problem)
  }`
