import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core/events'
import { taskDir } from '@tade/core/home'

// What a Tade Server lets go of by its clock (design §6.3 *Retention*, §8.5):
// the words. An agent's transcript and conversation, and a task's thread,
// are kept for `transcripts.keep_days` (90 unless said) after the task is
// finished — `task_done`, the journal's word for finished, never a turn that
// ended — and then deleted, with a `retention_swept` line saying how many.
//
// The journal is kept whole: it holds names, counts and ids, never a
// transcript, so its lines about what was deleted stay and every total with
// them. On a server, a person's own folder (notes, their orchestrator's
// conversation, documents) is kept as long as they are, and goes only by
// erasure. A laptop's tade/1 reply copy is the exception: its newest 256
// replies compact with the local journal's pointers (`workbench/laptop-replies.ts`).

/** What of a finished task holds words, and goes when its time is up. */
export const TRANSCRIPTS = ['sessions', 'thread.jsonl', 'conversation.jsonl'] as const

const DAY_MS = 24 * 60 * 60_000

/**
 * The tasks whose time is up: finished (`task_done`) at least `keepDays`
 * before `now`, by the newest such line of each. Pure.
 */
export function finishedBefore(
  done: readonly Pick<TadeEvent, 'task' | 'ts'>[],
  now: number,
  keepDays: number,
): string[] {
  const newest = new Map<string, number>()
  for (const one of done) {
    if (!one.task) continue
    const at = Date.parse(one.ts)
    if (Number.isFinite(at) && at > (newest.get(one.task) ?? -1)) newest.set(one.task, at)
  }
  const cutoff = now - keepDays * DAY_MS
  return [...newest].filter(([, at]) => at <= cutoff).map(([task]) => task)
}

/** Each task's transcripts deleted; how many tasks had any, and how many files or folders went. */
export async function sweepTranscripts(
  home: string,
  tasks: readonly string[],
): Promise<{ tasks: number; files: number }> {
  let swept = 0
  let files = 0
  for (const task of tasks) {
    let dir: string
    try {
      dir = taskDir(home, task)
    } catch {
      // An id no folder could have: nothing of it is on the disk.
      continue
    }
    let any = false
    for (const name of TRANSCRIPTS) {
      const path = join(dir, name)
      const there = await stat(path).then(
        () => true,
        (cause: NodeJS.ErrnoException) => {
          if (cause.code === 'ENOENT') return false
          throw cause
        },
      )
      if (!there) continue
      await rm(path, { recursive: true, force: true })
      files++
      any = true
    }
    if (any) swept++
  }
  return { tasks: swept, files }
}
