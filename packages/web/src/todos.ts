import type { Todo, TodoPart, TodoStage, TodoWork } from '@tade/core'
import { itemRev } from './presses.ts'

// The to-do list as a page reads it (`GET /api/todos`): one row for each instruction on this
// machine, part by part, in the words it was said in and with how far its work got. It is
// `@tade/core`'s fold (`todos.ts`), read by the window (`web-todos.ts`); a page draws the part
// that is one project's or one orchestrator's, ticks one by the `todo` verb, and adds or moves
// one of the person's own by `todoadd` and `todochange`.
//
// The rows are short, since they are read again every few seconds. The one that is opened is
// asked for by its id (`?item=`), whole: its words, its message and each piece of its work.

export interface TodoOut {
  /** What a tick names (`Todo.id`): the first task made for it, or `todo:<id>` for one of theirs. */
  task: string
  /** Its first project, or empty for one about none. */
  project: string
  asked: string
  at: string
  marks: string[]
  open: boolean
  confirmed: boolean
  /** What a tick must still find true (`todoRev`). */
  rev: string
  kind: Todo['kind']
  part: TodoPart
  projects: string[]
  /** Whose list one about no project is on, where there are several orchestrators. */
  with: string | null
  /** Left until then (ms): out of the way before it, at the top after. */
  until: number | null
  /** What ticking it now asks first, where an agent is still at work on it. */
  asks: string | null
}

/** One piece of work, as the opened item draws it. */
export interface TodoWorkOut {
  task: string
  project: string
  stage: TodoStage
  /** What its agent said came of it; empty before it said anything. */
  summary: string
  tested: TodoWork['tested']
  reviewed: { state: string; url: string } | null
  /** The agent that started it, for work nobody asked for; null for the person's own. */
  from: string | null
  /** What removing it kept because main did not have it, in words; null where nothing waits to come back. */
  kept: string | null
}

/** One item whole. */
export interface TodoOne extends TodoOut {
  /** What was asked, all of it, where the row's is cut. */
  words: string
  /** Who asked, in a word (core's `todoAskedBy`). */
  by: string
  /** The message it was taken from; null where the journal has none. */
  said: { at: string; words: string } | null
  work: TodoWorkOut[]
  followUps: TodoWorkOut[]
  /** What a message about it carries, so the work it starts joins it (core's `todoNamed`). */
  names: string
}

export interface TodosOut {
  todos: TodoOut[]
  /** The parts of the list and what each is called, in the order they are read down. */
  parts: readonly { id: TodoPart; label: string }[]
  /** How many more there are, the oldest of what is no longer open. */
  left: number
  /** How many were left out because all their projects are closed; absent where none were. */
  leftOut?: number
  /** The one asked for whole; null where it is not on the list. Absent where none was asked for. */
  one?: TodoOne | null
  why: 'off' | null
}

/** How many one answer carries, and how much of what was asked. */
export const TODOS_MOST = 500
export const TODO_WORDS = 240
/** How much of the opened one's words, message and results are sent. */
export const TODO_WHOLE = 8_000
export const TODO_RESULT = 400

/** What the person looked at when they pressed: how far each piece had got, and what was theirs. */
export function todoRev(
  item: Pick<Todo, 'asked' | 'confirmed' | 'until'> & {
    work: readonly Pick<TodoWork, 'task' | 'stage' | 'finished'>[]
  },
): string {
  const work = item.work.map((one) => `${one.task} ${one.stage} ${one.finished?.at ?? ''}`)
  return itemRev(
    [item.asked, item.until ?? '', item.confirmed === null ? 0 : 1, ...work].join('\n'),
  )
}

/** The person's tick on one item, or taking it back. */
export interface TodoCall {
  was: string
  item: string
  confirmed: boolean
}

/** One of their own put on the list: no agent starts. */
export interface TodoAddCall {
  was: string
  words: string
  /** The project it is about, or empty for none. */
  project: string
  /** Whose list it is on where it is about no project; empty where there is one orchestrator. */
  whose: string
  /** When a reminder comes back (ms), or 0 for one with no time. */
  until: number
}

/** One of their own reworded, any item left until a time, or what a removal kept brought back. */
export interface TodoChangeCall {
  was: string
  item: string
  words?: string
  /** 0 brings it back with no time. */
  until?: number
  /** The removed task whose kept work is brought back as a new one; said alone. */
  back?: string
}
