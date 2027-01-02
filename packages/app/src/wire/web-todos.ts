import {
  keptWords,
  openProjectsOf,
  TODO_PARTS,
  type Todo,
  type TodoWork,
  todoAskedBy,
  todoKept,
  todoMarks,
  todoNamed,
  todoOpen,
  todoPart,
  todosInOrder,
  todosVisible,
  todoTitle,
} from '@tade/core'
import {
  fitTodosSaid,
  TODO_KEPT_SAID,
  TODO_RESULT_SAID,
  TODO_WORK_SAID,
  TODOS_READ_PAGE,
  type TodosSaid,
  type TodoWorkSaid,
} from '@tade/protocol/todos'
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
import { todosNow } from './todos.ts'

// The to-do list for a page: the same fold the window's `/todos` draws, read off the window's
// thread while a page shows it, and what the person presses there written as theirs.

/** What one about no project says its project is, to a device that has to be told one. */
const NO_PROJECT = 'no project'

/** The open projects this reader has, or null where a device or server has no such list. */
const openProjects = (wire: Wiring): ReadonlySet<string> | null => {
  const config = wire.opts.config
  const exists = wire.opts.configExists ?? wire.opts.client.configExists
  return config ? openProjectsOf(config.projects, exists) : null
}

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
  kept: work.kept ? keptWords(work.kept) : null,
})

/** One piece of work as a `tade/1` row says it: the page's own, its project never empty. */
const workSaidOf = (work: TodoWork, known: readonly string[], keeps: boolean): TodoWorkSaid => {
  // What was kept only where it was asked: the row is strict, and an older device would refuse it.
  const { kept, ...out } = workOf(work, known)
  return {
    ...out,
    project: out.project || NO_PROJECT,
    summary: cut(out.summary, TODO_RESULT_SAID),
    reviewed:
      out.reviewed === null
        ? null
        : { state: cut(out.reviewed.state, 40), url: out.reviewed.url.slice(0, 500) },
    from: out.from === null ? null : out.from.slice(0, 300),
    ...(keeps ? { kept: kept === null ? null : cut(kept, TODO_KEPT_SAID) } : {}),
  }
}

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
  return todosSaid(await todosNow(wire), openProjects(wire), wire.now(), known, item)
}

/** The same out of the to-dos themselves, which is how a picture's world answers it too. */
export function todosSaid(
  raw: readonly Todo[],
  open: ReadonlySet<string> | null,
  now: number,
  known: readonly string[],
  item: string | null = null,
): TodosOut {
  const all = todosInOrder(todosVisible(raw, open), now)
  const todos = all.slice(0, TODOS_MOST).map((one) => rowOf(one, now, known))
  // Naming one directly still opens it, including one whose project has since closed.
  const one = item === null ? undefined : todoNamedBy(raw, item)
  const leftOut = raw.length - all.length
  return {
    todos,
    parts: TODO_PARTS,
    left: all.length - todos.length,
    ...(leftOut > 0 ? { leftOut } : {}),
    ...(item === null ? {} : { one: one === undefined ? null : oneOf(one, now, known) }),
    why: null,
  }
}

/** The same rows as a frame-bounded `tade/1` read, a page at a time, in the shape every device reads. */
export function todoReads(wire: Wiring, known: () => readonly string[]): WebTodoReads {
  return {
    async list(from, most, parts = false, work = false, kept = false, withLeftOut = false) {
      const raw = await todosNow(wire)
      // The rows follow the same rule for every device; only the optional count is capability-gated.
      const shown = todosVisible(raw, openProjects(wire))
      const all = todosInOrder(shown, wire.now())
      const leftOut = raw.length - shown.length
      const todos = all.slice(from, from + TODOS_READ_PAGE).map((item) => {
        const row = rowOf(item, wire.now(), known())
        const { task, project, asked, at, marks, open, confirmed, rev } = row
        // What came of it as the opened one on the page draws it (`oneOf`), bounded for a frame.
        const works = (of: TodoWork[]) =>
          of.slice(0, TODO_WORK_SAID).map((one) => workSaidOf(one, known(), kept))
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
          ...(work
            ? {
                work: works(item.work),
                followUps: works(item.followUps),
                until: item.until === null ? null : new Date(item.until).toISOString(),
              }
            : {}),
        }
      })
      const page: TodosSaid = {
        todos,
        all: all.length,
        from,
        next: from + todos.length < all.length ? from + todos.length : null,
        ...(withLeftOut && leftOut > 0 ? { leftOut } : {}),
        why: null,
      }
      return JSON.stringify(fitTodosSaid(page, most))
    },
  }
}

/** The item a press names, read again: refused where it is gone or moved since it was drawn. */
async function itemNow(wire: Wiring, call: { item: string; was: string }): Promise<Todo> {
  const item = todoNamedBy(await todosNow(wire), call.item)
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

/** Reword one of their own, leave any item until a time, or bring back what a removal kept, from a device. */
export async function changeTodoAs(
  wire: Wiring,
  call: TodoChangeCall,
  by: string,
): Promise<Outcome> {
  const item = await itemNow(wire, call)
  if (call.back !== undefined) {
    if (!todoKept(item).some((one) => one.task === call.back))
      throw new NotOffered(`nothing of ${call.back} is kept to bring back`)
    const { said } = await wire.opts.client.bringBackKept({ task: call.back, by })
    await wire.live?.refresh()
    const after = todoNamedBy(await todosNow(wire), item.id) ?? item
    return { did: true, rev: todoRev(after), said }
  }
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
