import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isThere } from '@tade/core'
import { LOST_MS } from './record.ts'

// One look at one commit at a time, whoever starts it.
//
// A look decides to run well before it is written down as running: it asks git
// and the journal first, and two that began seconds apart both found nothing
// going. `tade/background-jobs-open` was checked twice that way, 4 seconds
// apart on one commit, and came back as two reds (1 Jan 2027). So the commit
// itself is taken first, in a file only one can make, which holds between two
// windows as it does between two looks in one.
//
// It says who is looking and never what was found: a commit whose run is over
// is free again, so work sent back is looked at again.

/** A commit taken, or the task whose run has it: empty where that is not written yet. */
export type Claim = { release: () => Promise<void> } | { by: string }

/** The commits this process has taken, for which task: its own pid in a file not among them was left by a reload. */
const mine = new Map<string, string>()

const pathOf = (home: string, key: string): string =>
  join(home, 'done-gate', 'looking', key.replace(/[^\w.-]/g, '_'))

/** Take a commit to look at, for a task. */
export async function claim(home: string, key: string, task: string): Promise<Claim> {
  const path = pathOf(home, key)
  const here = mine.get(path)
  if (here !== undefined) return { by: here }
  mine.set(path, task)
  let by = ''
  try {
    await mkdir(join(home, 'done-gate', 'looking'), { recursive: true })
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const file = await open(path, 'wx', 0o600)
        await file.write(`${process.pid} ${task}\n`)
        await file.close()
        return {
          release: async () => {
            await rm(path, { force: true })
            mine.delete(path)
          },
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        const holder = await takenBy(path)
        if (holder !== null) {
          by = holder
          break
        }
        // Whoever took it is gone: a window that closed under its run.
        await rm(path, { force: true })
      }
    }
  } catch (err) {
    mine.delete(path)
    throw err
  }
  mine.delete(path)
  return { by }
}

/** The task whose run still has it, in a process that is there and for no longer than a run may take; null for nobody's. */
async function takenBy(path: string): Promise<string | null> {
  try {
    const at = (await stat(path)).mtimeMs
    if (Date.now() - at > LOST_MS) return null
    const [said, task = ''] = (await readFile(path, 'utf8')).trim().split(' ')
    const pid = Number(said)
    // Made and not written yet: somebody is taking it now.
    if (!said || !Number.isInteger(pid)) return ''
    return pid !== process.pid && isThere(pid) ? task : null
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}
