import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { forgetRecord as forgetLines } from '@tade/harnesses-acp/record'
import { SESSION } from './signals.ts'

// Where a durable agent's conversation is, and what Tade reads of it.
//
// Two files per task, both under Tade's run folder and never inside a project:
//
// - the Pi Durable store (`<key>.sqlite`), which is the conversation itself — every entry, every
//   running step — written by the lane and by nothing else;
// - the record (`<key>.jsonl`), what the lane heard, written in the ACP lane's record format so
//   that `history`, `work`, `callAnswer` and `spent` are the ACP harness's readers, tested already.
//
// An agent's work — what a phone and the Desk page back through and follow — is read out of the
// store itself (`store-read.ts`), beside the host that writes it. The record is what is left for
// `history`, `callAnswer` and `spent`, until they read the store too and it can go.

export {
  answerOf,
  append,
  historyOf,
  type RecordLine,
  recordedIn,
  recordedInSync,
  spendOf,
} from '@tade/harnesses-acp/record'

/** The harness's name, as tasks, routes and the journal say it. */
export const DURABLE = 'durable'

/** What the record says the conversation is: one session, the store's own. */
export const SESSION_LINE = { type: 'session', agent: DURABLE, sessionId: SESSION } as const

/** The conversation a task's agent talks in, as this harness names it. */
export function conversationKey(task: string): string {
  return `durable-${createHash('sha1').update(task).digest('hex').slice(0, 16)}`
}

export function recordPath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.jsonl`)
}

export function storePath(runDir: string, task: string): string {
  return join(runDir, DURABLE, `${conversationKey(task)}.sqlite`)
}

/** Every file of a task's conversation: the store with SQLite's own beside it, and the record. */
export function conversationFiles(runDir: string, task: string): string[] {
  const store = storePath(runDir, task)
  return [store, `${store}-wal`, `${store}-shm`, recordPath(runDir, task)]
}

/** Take a task's conversation away with its task: Tade wrote all of it, so it is Tade's to take. */
export async function forgetConversation(runDir: string, task: string): Promise<boolean> {
  const had = await forgetLines(recordPath(runDir, task))
  const store = storePath(runDir, task)
  await Promise.all(
    [store, `${store}-wal`, `${store}-shm`].map((path) => rm(path, { force: true })),
  )
  return had
}
