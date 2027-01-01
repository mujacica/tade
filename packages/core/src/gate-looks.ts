import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { type GateLook, isShotName, LOOKS_MOST, looksIn } from './gate-look.ts'
import { projectDir, taskFolder } from './home.ts'
import { rename } from './rename.ts'

// The file of `gate-look.ts`, read and written. One process writes a task's at
// a time (the window whose gate looks), whole and by rename, so a reader never
// has half of one.

/** The folder a task's looks are in, with one folder a run beside `looks.json` (`runFolder`). */
export function looksDir(home: string, task: string): string {
  return join(projectDir(home, task.split('/')[0] ?? ''), 'done-gate', taskFolder(task))
}

/** Where a task's looks are kept. */
export const looksFile = (home: string, task: string): string =>
  join(looksDir(home, task), 'looks.json')

/** Where one of a look's pictures is, or null for a name no look ever wrote. */
export function lookShotFile(home: string, task: string, run: string, file: string): string | null {
  if (!/^[\w-]{1,80}$/.test(run) || !isShotName(file)) return null
  return join(looksDir(home, task), run, 'shots', file)
}

/** Whether a process is there. One of somebody else's is: only "no such process" is gone. */
export function isThere(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The looks kept at a path, oldest first; none where there is no file. */
export async function readLooksAt(path: string): Promise<GateLook[]> {
  try {
    return looksIn(await readFile(path, 'utf8'), isThere)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

export const readLooks = (home: string, task: string): Promise<GateLook[]> =>
  readLooksAt(looksFile(home, task))

/** The writes under way, by file: a step is written after the one before it, never over it. */
const writing = new Map<string, Promise<void>>()

/**
 * Change what a task's looks say. `change` is given them as they are and hands
 * back what to keep; null leaves the file as it is. A look not ended is
 * written as this process's, which is what makes it `lost` once this is gone.
 */
export function changeLooks(
  home: string,
  task: string,
  change: (looks: GateLook[]) => readonly GateLook[] | null,
): Promise<void> {
  const path = looksFile(home, task)
  const before = writing.get(path) ?? Promise.resolve()
  const write = async () => {
    const next = change(await readLooksAt(path))
    if (next === null) return
    const looks = next.slice(-LOOKS_MOST).map(({ lost, ...one }) => ({
      ...one,
      ...(one.ended || lost ? {} : { pid: process.pid }),
    }))
    await mkdir(dirname(path), { recursive: true })
    const fresh = `${path}.${process.pid}.tmp`
    await writeFile(fresh, `${JSON.stringify({ looks })}\n`, { mode: 0o600 })
    await rename(fresh, path)
  }
  // After the one before it, written or not: one that failed was handed back to whoever asked for it.
  const mine = before.then(write, write)
  writing.set(path, mine)
  const over = () => {
    if (writing.get(path) === mine) writing.delete(path)
  }
  mine.then(over, over)
  return mine
}
