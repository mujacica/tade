import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Finding } from './rules.ts'

// What was looked at, a line each, in Tade's home: so one handing over is looked
// at once, its agent is told of each thing once, and what was found can be asked.

export interface Checked {
  at: number
  task: string
  /** The journal line that handed it over, and the file. */
  seq: number
  path: string
  findings: Finding[]
  /** What was not looked at, and why. */
  unread: string[]
  /** The rules its agent was told of this time. */
  told: string[]
  /** Who was told, or why nobody was. */
  to: string
  /** Where its pictures are. */
  shots: string[]
}

export const recordPath = (home: string): string => join(home, 'design', 'checks.jsonl')

export async function readChecks(home: string): Promise<Checked[]> {
  let text: string
  try {
    text = await readFile(recordPath(home), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  return text.split('\n').flatMap((line) => {
    if (line === '') return []
    try {
      return [JSON.parse(line) as Checked]
    } catch (err) {
      // A torn line after a crash: that one is looked at again.
      if (err instanceof SyntaxError) return []
      throw err
    }
  })
}

export async function writeCheck(home: string, one: Checked): Promise<void> {
  await mkdir(dirname(recordPath(home)), { recursive: true })
  await appendFile(recordPath(home), `${JSON.stringify(one)}\n`)
}
