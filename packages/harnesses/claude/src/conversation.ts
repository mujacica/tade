import { join } from 'node:path'
import { folderFor } from './sessions.ts'
import { sessionIdFor, transcriptFor } from './transcript.ts'

// Where Claude Code keeps a task's conversation (`ConversationRecord`), so
// Tade can measure it (`recordBytes`). Claude Code reads and writes it; Tade
// only names it.

/**
 * Where a task's record is here: wherever Claude Code filed it, or — where it
 * has none yet — the folder it files `cwd`'s conversations in, which is where
 * the next `--resume` launched in `cwd` looks.
 */
export async function recordFor(task: string, cwd: string, configDir: string): Promise<string> {
  return (
    (await transcriptFor(task, configDir)) ??
    join(await folderFor(cwd, configDir), `${sessionIdFor(task)}.jsonl`)
  )
}
