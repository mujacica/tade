import {
  TODO_PARTS,
  TODO_READS,
  type Todo,
  type TodoWork,
  todoAskedBy,
  todoMarks,
  todoNamed,
  todoOpen,
  todoPart,
  todosFrom,
  todosInOrder,
  todoTitle,
} from '@tade/core'
import { fitTodosSaid, TODOS_READ_PAGE, type TodosSaid } from '@tade/protocol/todos'
import {
  cleanText,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  TODO_RESULT,
  TODO_WHOLE,
  TODO_WORDS,
  TODOS_MOST,
  type TodoAddCall,
  type TodoCall,
  type TodoChangeCall,
  type TodoOne,
  type TodoOut,
  type TodosOut,
  type TodoWorkOut,
  todoRev,
} from '@tade/web'
import type { WebTodoReads } from '@tade/web/reads'
import { addTodo, changeTodo, confirmTodo, stillWorking, todoNamedBy } from '@tade/workbench'
import type { Wiring } from './context.ts'

// The to-do list for a page: the same fold the window's `/todos` draws, read off the window's
// thread while a page shows it, and what the person presses there written as theirs.

/** What one about no project says its project is, to a device that has to be told one. */
const NO_PROJECT = 'no project'

const read = async (wire: Wiring): Promise<Todo[]> =>
  todosFrom(await wire.opts.client.eventsAway({ types: [...TODO_READS] }))

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text

const clean = (text: string, known: readonly string[], most: number): string =>
  cut(cleanText(text, known).text.trim(), most)

const rowOf = (item: Todo, now: number, known: readonly string[]): TodoOut => ({
  task: item.id,
  project: item.project,
  asked: clean(item.asked || todoTitle(item), known, TODO_WORDS),
  at: item.at,
  marks: todoMarks(item),
  open: todoOpen(item),
  confirmed: item.confirmed !== null,
  rev: todoRev(item),
  kind: item.kind,
  part: todoPart(item, now),
  projects: item.projects,
  with: item.with ?? null,
  until: item.until,
  asks: item.confirmed === null ? stillWorking(item) : null,
})

const workOf = (work: TodoWork, known: readonly string[]): TodoWorkOut => ({
  task: work.task,
  project: work.project,
  stage: work.stage,
  summary: clean(work.finished?.summary ?? '', known, TODO_RESULT),
  tested: work.tested,
  reviewed: work.reviewed,
  from: work.by.startsWith('agent:') ? work.by.slice('agent:'.length) : null,
})

const oneOf = (item: Todo, now: number, known: readonly string[]): TodoOne => ({
  ...rowOf(item, now, known),
  words: clean(item.asked || todoTitle(item), known, TODO_WHOLE),
  by: todoAskedBy(item),
  said:
    item.said === null
      ? null
      : { at: item.said.at, words: clean(item.said.words, known, TODO_WHOLE) },
  work: item.work.map((one) => workOf(one, known)),
  followUps: item.followUps.map((one) => workOf(one, known)),
  names: todoNamed(item.id),
})

/** The list, and `item` whole where one is asked for. */
export async function todosOut(
  wire: Wiring,
  known: readonly string[],
  item: string | null = null,
): Promise<TodosOut> {
  const now = wire.now()
  const all = todosInOrder(await read(wire), now)
  const todos = all.slice(0, TODOS_MOST).map((one) => rowOf(one, now, known))
  const one = item === null ? undefined : todoNamedBy(all, item)
  return {
    todos,
    parts: TODO_PARTS,
    left: all.length - todos.length,
    ...(item === null ? {} : { one: one === undefined ? null : oneOf(one, now, known) }),
    why: null,
  }
}

/** The same rows as a frame-bounded `tade/1` read, a page at a time, in the shape every device reads. */
export function todoReads(wire: Wiring, known: () => readonly string[]): WebTodoReads {
  return {
    async list(from, most, parts = false) {
      const all = todosInOrder(await read(wire), wire.now())
      const todos = all.slice(from, from + TODOS_READ_PAGE).map((item) => {
        const row = rowOf(item, wire.now(), known())
        const { task, project, asked, at, marks, open, confirmed, rev } = row
        return {
          task,
          project: project || NO_PROJECT,
          asked,
          at,
          marks,
          open,
          confirmed,
          rev,
          ...(parts ? { part: row.part } : {}),
        }
      })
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

/** The item a press names, read again: refused where it is gone or moved since it was drawn. */
async function itemNow(wire: Wiring, call: { item: string; was: string }): Promise<Todo> {
  const item = todoNamedBy(await read(wire), call.item)
  if (item === undefined) throw new NotThere('that one is not on the to-do list')
  const now = todoRev(item)
  if (now !== call.was) throw new Moved('that one has moved on since it was drawn', now)
  return item
}

/** Tick one from a device: the item read again, and refused where it moved since it was drawn. */
export async function tickTodo(wire: Wiring, call: TodoCall, by: string): Promise<Outcome> {
  const item = await itemNow(wire, call)
  const after = await confirmTodo(wire.opts.client.log, {
    item: item.id,
    confirmed: call.confirmed,
    by,
  })
  return {
    did: (item.confirmed !== null) !== call.confirmed,
    rev: todoRev(after),
    said: call.confirmed ? 'Ticked off.' : 'Back on the list.',
  }
}

/** Put one of their own on the list from a device. No agent starts. */
export async function addTodoAs(wire: Wiring, call: TodoAddCall, by: string): Promise<Outcome> {
  if (call.project !== '' && !Object.hasOwn(wire.opts.config.projects, call.project))
    throw new NotThere(`${call.project} is not open here`)
  if (call.until !== 0 && call.until <= wire.now())
    throw new NotOffered('that time has gone: pick a later one')
  const made = await addTodo(wire.opts.client.log, {
    words: call.words,
    ...(call.project === '' ? {} : { project: call.project }),
    // One about a project is on whoever's list that project is.
    ...(call.whose === '' || call.project !== '' ? {} : { with: call.whose }),
    ...(call.until === 0 ? {} : { until: call.until }),
    by,
  })
  return { did: true, rev: todoRev(made), said: 'It is on your list.' }
}

/** Reword one of their own, or leave any item until a time, from a device. */
export async function changeTodoAs(
  wire: Wiring,
  call: TodoChangeCall,
  by: string,
): Promise<Outcome> {
  const item = await itemNow(wire, call)
  if (call.words !== undefined && item.kind !== 'yours')
    throw new NotOffered('that one is what you said, so its words stay as they are')
  if (call.until !== undefined && item.confirmed !== null)
    throw new NotOffered('that one is ticked off: take the tick back first')
  if (call.until !== undefined && call.until !== 0 && call.until <= wire.now())
    throw new NotOffered('that time has gone: pick a later one')
  const after = await changeTodo(wire.opts.client.log, {
    item: item.id,
    ...(call.words === undefined ? {} : { words: call.words }),
    ...(call.until === undefined ? {} : { until: call.until }),
    by,
  })
  return {
    did: true,
    rev: todoRev(after),
    said:
      call.until === undefined
        ? 'Saved.'
        : call.until === 0
          ? 'Back on the list.'
          : 'It leaves the list until then.',
  }
}
