import { randomUUID } from 'node:crypto'
import {
  afterGates,
  OWN_TODO,
  TODO_MOST,
  TODO_READS,
  type Todo,
  type TodoWork,
  todoAtWork,
  todosFrom,
  todosVisible,
  todoTitle,
} from '@tade/core'
import { theirLine } from './documents.ts'
import type { EventStore } from './events.ts'

// The to-do list's half in the workbench: reading it, the person's tick, and what they put on it
// for themselves.
//
// Reading is a fold over the journal (`todosFrom`); nothing is kept. What is written is **the
// person's**: a press in the window or a command they typed is theirs, and the orchestrator may
// tick, add or postpone only on a line of theirs the journal has them saying lately
// (`theirLine`) — an agent saying its own work is done is exactly what the tick is there to be
// different from.

/**
 * The to-do list as the journal says it now, newest first. Where the caller has a list of open
 * projects, items whose projects are all closed are left out; writes still read the whole fold.
 */
export async function readTodos(
  log: Pick<EventStore, 'read' | 'todosAway'>,
  openProjects?: ReadonlySet<string> | null,
): Promise<Todo[]> {
  if (log.todosAway) return todosVisible(await log.todosAway(), openProjects)
  return todosFrom(
    afterGates(await log.read({ types: [...TODO_READS] }), Date.now()).events,
    openProjects,
  )
}

/** The item a name is for: its own id, or any task made for it. */
export function todoNamedBy(items: readonly Todo[], name: string): Todo | undefined {
  return (
    items.find((one) => one.id === name) ??
    items.find((one) => one.work.some((work) => work.task === name))
  )
}

export interface ConfirmRequest {
  /** The item, by its id or any task made for it. */
  item: string
  /** True ticks it, false takes the tick back. */
  confirmed: boolean
  /** Who pressed: `you`, a device, or the orchestrator on their word. */
  by: string
  /** The person's own line, where somebody other than the person ticks it. Checked, never trusted. */
  said?: string
}

type Log = Pick<EventStore, 'read' | 'append' | 'todosAway'>

async function itemOf(log: Log, name: string): Promise<Todo> {
  const item = todoNamedBy(await readTodos(log), name)
  if (!item) throw new Error(`there is no to-do item for ${name}: tade_todos lists them`)
  return item
}

/**
 * Tick an item, or take the tick back, and say so in the journal. Refused for
 * work the list has no item for, and — where `said` is given — unless the
 * person said it. A tick already there, or none to take back, writes nothing.
 */
export async function confirmTodo(log: Log, req: ConfirmRequest): Promise<Todo> {
  const item = await itemOf(log, req.item)
  if (req.said !== undefined)
    await theirLine(
      { log },
      req.said,
      'confirmation',
      'a tick on the to-do list is the person’s: pass the line of theirs that confirms it, word for word, as said — and where they have not said one, ask them',
    )
  if ((item.confirmed !== null) === req.confirmed) return item
  await log.append({
    type: 'todo_confirmed',
    // Its first task, which is what an older Tade reading this line ticks.
    task: item.work[0]?.task ?? null,
    detail: { todo: item.id, confirmed: req.confirmed, by: req.by },
  })
  return itemOf(log, item.id)
}

/** What ticking one now asks first, where agents are still at work on it; null where none is. */
export function stillWorking(item: Todo): string | null {
  const names = todoAtWork(item).map((work: TodoWork) => work.task.split('/').slice(1).join('/'))
  if (names.length === 0) return null
  return names.length === 1
    ? `${names[0]} is still working. Tick it off anyway?`
    : `${names.length} agents are still working. Tick it off anyway?`
}

function wordsOf(words: string): string {
  const said = words.trim()
  if (said === '') throw new Error('a to-do needs words: say what it is')
  if (said.length > TODO_MOST) throw new Error(`a to-do is up to ${TODO_MOST} characters`)
  return said
}

/** What the orchestrator adds or moves is on a line of theirs, as its tick is. */
const theirs = (log: Log, said: string) =>
  theirLine(
    { log },
    said,
    'to-do',
    'the to-do list is the person’s: pass the line of theirs that asks for this, word for word, as said',
  )

/** Put one of their own on the list, or a reminder where it has a time. No agent starts. */
export async function addTodo(
  log: Log,
  req: {
    words: string
    project?: string
    until?: number
    by: string
    said?: string
    /** Whose list it is on where it is about no project, and there are several orchestrators. */
    with?: string
  },
): Promise<Todo> {
  const words = wordsOf(req.words)
  if (req.said !== undefined) await theirs(log, req.said)
  const id = `${OWN_TODO}${randomUUID().slice(0, 8)}`
  await log.append({
    type: 'todo_added',
    detail: {
      todo: id,
      words,
      ...(req.project ? { project: req.project } : {}),
      ...(req.until ? { until: req.until } : {}),
      ...(req.with ? { with: req.with } : {}),
      by: req.by,
    },
  })
  return itemOf(log, id)
}

/**
 * Reword one of their own, or leave any item until a time (`until`, 0 for no time). An
 * instruction's words are what the person said, and are never reworded.
 */
export async function changeTodo(
  log: Log,
  req: { item: string; words?: string; until?: number; by: string; said?: string },
): Promise<Todo> {
  const item = await itemOf(log, req.item)
  if (req.said !== undefined) await theirs(log, req.said)
  if (req.words !== undefined && item.kind !== 'yours')
    throw new Error('that one is what you said, so its words stay as they are')
  if (req.until !== undefined && item.confirmed !== null)
    throw new Error('that one is ticked off: take the tick back first')
  const words = req.words === undefined ? item.asked : wordsOf(req.words)
  await log.append({
    type: 'todo_changed',
    task: item.work[0]?.task ?? null,
    detail: {
      todo: item.id,
      // Said again on every line, so the Inbox reads a reminder out of these lines alone.
      words: words || todoTitle(item),
      ...(item.project ? { project: item.project } : {}),
      ...(item.with ? { with: item.with } : {}),
      ...(req.until === undefined ? {} : { until: req.until }),
      by: req.by,
    },
  })
  return itemOf(log, item.id)
}
