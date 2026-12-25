import type { TadeEvent } from '@tade/core'

// What the work was asked for, out of the journal, and nothing the agent said.
//
// The gate grades a finished task against the person's own words, so this is
// the part that keeps it independent of the agent that did the work (design
// §2.7): the words the task was made with (`task_created`'s `intent_spoken`,
// verbatim, as the journal keeps it) and what the person typed to that agent
// in its own lane afterwards (`person_answered`). Never the agent's
// `task_done` summary, its commit messages or anything else it wrote: those
// are the account of the work, and an account graded against itself passes.
//
// Pure: lines in, the ask out.

/** Where a task's work is, and what it was asked, as its own journal lines say. */
export interface TaskAsk {
  task: string
  /** The words it was made with, verbatim; empty where no line said. */
  intent: string
  /** What the person typed to it later, verbatim, oldest first. */
  later: readonly string[]
  /** Where its agent worked, as `task_created` wrote it. */
  worktree: string | null
  /** The commit it began from. */
  base: string | null
  /** `checkout` where it shared the project's checkout. */
  workspace: 'checkout' | 'worktree' | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The ask of one task, out of its journal lines. */
export function askOf(task: string, events: readonly TadeEvent[]): TaskAsk {
  const ask: {
    intent: string
    later: string[]
    worktree: string | null
    base: string | null
    workspace: TaskAsk['workspace']
  } = { intent: '', later: [], worktree: null, base: null, workspace: null }
  for (const event of events) {
    if (event.task !== task) continue
    if (event.type === 'task_created') {
      // The first is the ask; a task is never made twice under one name.
      if (ask.intent === '') ask.intent = text(event.detail.intent_spoken)
      ask.worktree = text(event.detail.worktree) || ask.worktree
      ask.base = text(event.detail.base) || ask.base
      const workspace = event.detail.workspace
      if (workspace === 'checkout' || workspace === 'worktree') ask.workspace = workspace
    } else if (event.type === 'person_answered') {
      const words = text(event.detail.words)
      if (words.trim() !== '') ask.later.push(words)
    }
  }
  return { task, ...ask }
}

/** The ask as it is handed to the checker: the person's words, each verbatim, and nothing else. */
export function askWords(ask: TaskAsk): string {
  if (ask.later.length === 0) return ask.intent
  return [ask.intent, ...ask.later.map((words) => `Later, to the same agent: ${words}`)].join(
    '\n\n',
  )
}
