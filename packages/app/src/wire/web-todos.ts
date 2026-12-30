import {
  TODO_READS,
  type Todo,
  todoMarks,
  todoOpen,
  todosFrom,
  todosOpenFirst,
  todoTitle,
} from '@tade/core'
import {
  cleanText,
  Moved,
  NotThere,
  type Outcome,
  TODO_WORDS,
  TODOS_MOST,
  type TodoCall,
  type TodosOut,
  todoRev,
} from '@tade/web'
import { confirmTodo } from '@tade/workbench'
import type { Wiring } from './context.ts'

// The to-do list for a page: the same fold the window's `/todos` draws, read off the window's
// thread while a page shows it, and the person's tick written as theirs from their device.

const read = async (wire: Wiring): Promise<Todo[]> =>
  todosFrom(await wire.opts.client.eventsAway({ types: [...TODO_READS] }))

export async function todosOut(wire: Wiring, known: readonly string[]): Promise<TodosOut> {
  const all = todosOpenFirst(await read(wire))
  const todos = all.slice(0, TODOS_MOST).map((item) => ({
    task: item.task,
    project: item.project,
    asked: cut(cleanText(item.asked || todoTitle(item), known).text.trim()),
    at: item.at,
    marks: todoMarks(item),
    open: todoOpen(item),
    confirmed: item.confirmed !== null,
    rev: todoRev(item),
  }))
  return { todos, left: all.length - todos.length, why: null }
}

const cut = (text: string): string =>
  text.length > TODO_WORDS ? `${text.slice(0, TODO_WORDS - 1).trimEnd()}…` : text

/** Tick one from a device: the item read again, and refused where it moved since it was drawn. */
export async function tickTodo(wire: Wiring, call: TodoCall, by: string): Promise<Outcome> {
  const item = (await read(wire)).find((one) => one.task === call.task)
  if (item === undefined) throw new NotThere('that one is not on the to-do list')
  const now = todoRev(item)
  if (now !== call.was) throw new Moved('that one has moved on since it was drawn', now)
  const after = await confirmTodo(wire.opts.client.log, {
    task: call.task,
    confirmed: call.confirmed,
    by,
  })
  return {
    did: (item.confirmed !== null) !== call.confirmed,
    rev: todoRev(after),
    said: call.confirmed ? 'Ticked off.' : 'Back on the list.',
  }
}
