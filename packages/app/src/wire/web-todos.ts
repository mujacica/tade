import {
  TODO_READS,
  type Todo,
  todoMarks,
  todoOpen,
  todosFrom,
  todosOpenFirst,
  todoTitle,
} from '@tade/core'
import { fitTodosSaid, TODOS_READ_PAGE, type TodosSaid } from '@tade/protocol/todos'
import {
  cleanText,
  Moved,
  NotThere,
  type Outcome,
  TODO_WORDS,
  TODOS_MOST,
  type TodoCall,
  type TodoOut,
  type TodosOut,
  todoRev,
} from '@tade/web'
import type { WebTodoReads } from '@tade/web/reads'
import { confirmTodo } from '@tade/workbench'
import type { Wiring } from './context.ts'

// The to-do list for a page: the same fold the window's `/todos` draws, read off the window's
// thread while a page shows it, and the person's tick written as theirs from their device.

const read = async (wire: Wiring): Promise<Todo[]> =>
  todosFrom(await wire.opts.client.eventsAway({ types: [...TODO_READS] }))

const rows = async (wire: Wiring, known: readonly string[]): Promise<TodoOut[]> =>
  todosOpenFirst(await read(wire)).map((item) => ({
    task: item.task,
    project: item.project,
    asked: cut(cleanText(item.asked || todoTitle(item), known).text.trim()),
    at: item.at,
    marks: todoMarks(item),
    open: todoOpen(item),
    confirmed: item.confirmed !== null,
    rev: todoRev(item),
  }))

export async function todosOut(wire: Wiring, known: readonly string[]): Promise<TodosOut> {
  const all = await rows(wire, known)
  const todos = all.slice(0, TODOS_MOST)
  return { todos, left: all.length - todos.length, why: null }
}

/** The same cleaned rows as a frame-bounded `tade/1` read, a page at a time. */
export function todoReads(wire: Wiring, known: () => readonly string[]): WebTodoReads {
  return {
    async list(from, most) {
      const all = await rows(wire, known())
      const todos = all.slice(from, from + TODOS_READ_PAGE)
      const page: TodosSaid = {
        todos,
        all: all.length,
        from,
        next: from + todos.length < all.length ? from + todos.length : null,
        why: null,
      }
      return JSON.stringify(fitTodosSaid(page, most))
    },
  }
}

const cut = (text: string): string =>
  text.length > TODO_WORDS ? `${text.slice(0, TODO_WORDS - 1).trimEnd()}…` : text

/** Tick one from a device: the item read again, and refused where it moved since it was drawn. */
export async function tickTodo(wire: Wiring, call: TodoCall, by: string): Promise<Outcome> {
  const item = (await read(wire)).find((one) => one.task === call.item)
  if (item === undefined) throw new NotThere('that one is not on the to-do list')
  const now = todoRev(item)
  if (now !== call.was) throw new Moved('that one has moved on since it was drawn', now)
  const after = await confirmTodo(wire.opts.client.log, {
    task: call.item,
    confirmed: call.confirmed,
    by,
  })
  return {
    did: (item.confirmed !== null) !== call.confirmed,
    rev: todoRev(after),
    said: call.confirmed ? 'Ticked off.' : 'Back on the list.',
  }
}
