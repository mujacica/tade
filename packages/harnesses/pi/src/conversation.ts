import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { ifMissing } from '@tade/harnesses-core'
import { sessionIdFor } from './adapter.ts'

// Where pi keeps a headless run's conversation (`ConversationRecord`): a
// session file in the run's `--session-dir`, named for the task, so Tade can
// measure it (`recordBytes`). pi reads and writes it; Tade only names it.

/**
 * Where a task's headless record is here: the newest pi keeps for it in
 * `dir` (`--session-dir`), or a new name in the shape pi gives one.
 */
export async function piRecordFor(task: string, dir: string): Promise<string> {
  const suffix = `_${sessionIdFor(task)}.jsonl`
  const found = (await readdir(dir).catch(ifMissing([] as string[])))
    .filter((name) => name.endsWith(suffix))
    .sort()
    .at(-1)
  if (found) return join(dir, found)
  return join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}${suffix}`)
}
