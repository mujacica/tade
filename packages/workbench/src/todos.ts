import { TODO_READS, type Todo, todosFrom } from '@tade/core'
import { theirLine } from './documents.ts'
import type { EventStore } from './events.ts'

// The to-do list's half in the workbench: reading it, and the person's tick.
//
// Reading is a fold over the journal (`todosFrom`); nothing is kept. The tick
// is the one line written (`todo_confirmed`), and it is **the person's**: a
// press in the window or a command they typed is theirs, and the orchestrator
// may tick only on a line of theirs the journal has them saying lately
// (`theirLine`) — an agent saying its own work is done is exactly what the
// tick is there to be different from.

/** The to-do list as the journal says it now, newest first. */
export async function readTodos(log: Pick<EventStore, 'read'>): Promise<Todo[]> {
  return todosFrom(await log.read({ types: [...TODO_READS] }))
}

export interface ConfirmRequest {
  task: string
  /** True ticks it, false takes the tick back. */
  confirmed: boolean
  /** Who pressed: `you`, a device, or the orchestrator on their word. */
  by: string
  /** The person's own line, where somebody other than the person ticks it. Checked, never trusted. */
  said?: string
}

/**
 * Tick an item, or take the tick back, and say so in the journal. Refused for
 * work the list has no item for, and — where `said` is given — unless the
 * person said it. A tick already there, or none to take back, writes nothing.
 */
export async function confirmTodo(
  log: Pick<EventStore, 'read' | 'append'>,
  req: ConfirmRequest,
): Promise<Todo> {
  const item = (await readTodos(log)).find((one) => one.task === req.task)
  if (!item) throw new Error(`there is no to-do item for ${req.task}: tade_todos lists them`)
  if (req.said !== undefined)
    await theirLine(
      { log },
      req.said,
      'confirmation',
      'a tick on the to-do list is the person’s: pass the line of theirs that confirms it, word for word, as said — and where they have not said one, ask them',
    )
  if ((item.confirmed !== null) === req.confirmed) return item
  const line = await log.append({
    type: 'todo_confirmed',
    task: req.task,
    detail: { confirmed: req.confirmed, by: req.by },
  })
  return { ...item, confirmed: req.confirmed ? { at: line.ts, by: req.by } : null }
}
