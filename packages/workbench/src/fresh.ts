import { freshBrief } from '@tade/core'
import type { HistoryItem } from '@tade/harnesses-core'
import { git } from '@tade/status'

// "Start fresh": a task's agent started again in a new conversation, on the same task, branch and
// work, for a saved conversation that cannot be resumed (`stuck.ts` in core).
//
// The old conversation is never deleted: its harness sets it aside whole (`setAside`), where it
// can still be read. The new one is told what the old one cannot give it — why it is fresh, what
// the task is for in the person's words, what is committed on its branch past its base, and the
// last words the old one can still give — and pointed at its context file and branch for the rest
// (`freshBrief`). Nothing here decides whether to: a person asks, or the window's own rule does, once
// (`app/src/wire/stuck.ts`).

/** How long a fresh start waits to read the old conversation's last words before going without. */
export const FRESH_READ_MS = 5_000

/** `promise`'s answer, or a throw once `ms` has gone by first. */
export function withinMs<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms}ms`)), ms)
    timer.unref?.()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err: unknown) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

/** How many of its branch's commits a fresh start is told of. */
export const FRESH_COMMITS = 20

/** What its branch has past its base, `git log --oneline`, newest first; none where git could not say. */
export async function commitsPast(cwd: string, base: string | undefined): Promise<string[]> {
  if (!base) return []
  const log = await git(cwd, [
    'log',
    '--no-color',
    '--format=%h %s',
    '-n',
    String(FRESH_COMMITS),
    `${base}..HEAD`,
  ])
  if (!log.ok) return []
  return log.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

/** A fresh start's first words, out of what can still be read of the task. */
export async function freshWords(facts: {
  intent: string
  why: string
  cwd: string
  base: string | undefined
  /** The old conversation's newest items, for its last words; none where it could not be read. */
  items: readonly HistoryItem[]
}): Promise<string> {
  return freshBrief({
    intent: facts.intent,
    why: facts.why,
    commits: await commitsPast(facts.cwd, facts.base),
    summary: lastSaidIn(facts.items),
  })
}

/** The old conversation's last reply, newest first among `items` (oldest first): its last words. */
export function lastSaidIn(items: readonly HistoryItem[]): string | null {
  for (let at = items.length - 1; at >= 0; at--) {
    const one = items[at]
    if (one?.kind === 'reply' && one.text.trim()) return one.text.trim()
  }
  return null
}
