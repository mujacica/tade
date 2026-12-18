import { createHash } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

// Where a durable agent's conversation is.
//
// One file per task, under Tade's run folder and never inside a project: the Pi Durable store
// (`<key>.sqlite`, with SQLite's own `-wal` and `-shm` beside it), which is the conversation
// itself — every entry, every running step — written by the agent host and by nothing else.
// Everything Tade reads of it is read there, beside that writer (`store-read.ts`,
// `store-history.ts`): no copy is kept.
//
// An older Tade kept one, `<key>.jsonl`, written in the ACP lane's record format. Nothing reads it
// now; it goes with its task like the rest (`forgetConversation`).

/** The harness's name, as tasks, routes and the journal say it. */
export const DURABLE = 'durable'

/** The conversation a task's agent talks in, as this harness names it. */
export function conversationKey(task: string): string {
  return `durable-${createHash('sha1').update(task).digest('hex').slice(0, 16)}`
}

export function storePath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.sqlite`)
}

/** Where an older Tade kept its copy: read by nothing, and taken with the task. */
export function recordPath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.jsonl`)
}

/** Every file of a task's conversation: the store with SQLite's own beside it, and an old copy. */
export function conversationFiles(runDir: string, task: string): string[] {
  const store = storePath(runDir, task)
  return [store, `${store}-wal`, `${store}-shm`, recordPath(runDir, task)]
}

/**
 * Take a task's conversation away with its task: Tade wrote all of it, so it is Tade's to take.
 * Whether there was one: its store.
 */
export async function forgetConversation(runDir: string, task: string): Promise<boolean> {
  const store = storePath(runDir, task)
  const had = await stat(store).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return false
      throw err
    },
  )
  await Promise.all(conversationFiles(runDir, task).map((path) => rm(path, { force: true })))
  return had
}
