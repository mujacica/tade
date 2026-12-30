import type { Todo } from '@tade/core'

// The to-do list as a page reads it (`GET /api/todos`): everything that was asked for on this
// machine, open first, in the words it was asked in and with how far each got. It is
// `@tade/core`'s fold (`todos.ts`), read by the window (`web-todos.ts`); a page draws the part
// that is one project's or one orchestrator's, and ticks one by the `todo` verb.

export interface TodoOut {
  task: string
  project: string
  asked: string
  at: string
  marks: string[]
  open: boolean
  confirmed: boolean
  /** What a tick must still find true (`todoRev`). */
  rev: string
}

export interface TodosOut {
  todos: TodoOut[]
  /** How many more there are, the oldest of what is no longer open. */
  left: number
  why: 'off' | null
}

/** How many one answer carries, and how much of what was asked. */
export const TODOS_MOST = 500
export const TODO_WORDS = 240

/** What the person looked at when they ticked: how far it had got, and whether it was ticked. */
export function todoRev(item: Pick<Todo, 'stage' | 'finished' | 'confirmed'>): string {
  const at = Date.parse(item.finished?.at ?? '') || 0
  return `t${item.stage}.${at.toString(36)}.${item.confirmed === null ? 0 : 1}`
}

/** The person's tick on one item, or taking it back. */
export interface TodoCall {
  was: string
  item: string
  confirmed: boolean
}
