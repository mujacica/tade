import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { projectDir, taskDir } from './home.ts'
import { readTaskFileAt } from './task-file-read.ts'

// Which branch is a task's. `tade/<name>`, said by the name alone, unless it
// was made with no attribution (`noAttributionFor`): then its name says
// nothing, and its task file keeps it (`TaskFile.branch`).

/** What a branch Tade makes for a task begins with, where it may say so. */
export const TASK_BRANCH_PREFIX = 'tade/'

/** The branch a task works on, where it has one of its own. */
export async function branchOfTask(home: string, task: string): Promise<string> {
  const read = await readTaskFileAt(join(taskDir(home, task), 'task.yaml'))
  const kept = read.kind === 'ok' ? read.value.branch : undefined
  return kept ?? `${TASK_BRANCH_PREFIX}${task.slice(task.indexOf('/') + 1)}`
}

/** A project's branches whose names do not say whose they are, each with its task. */
export async function recordedBranches(
  home: string,
  project: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const tasks = join(projectDir(home, project), 'tasks')
  const folders = await readdir(tasks).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  for (const folder of folders) {
    const read = await readTaskFileAt(join(tasks, folder, 'task.yaml'))
    if (read.kind !== 'ok' || !read.value.branch) continue
    out.set(read.value.branch, read.value.id ?? `${project}/${folder}`)
  }
  return out
}
