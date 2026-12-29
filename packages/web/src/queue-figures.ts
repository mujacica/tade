// The page's own rules for the SMART QUEUE's tree and an agent row's words, for the window's
// glance to send a device (`app/src/wire/away-glance.ts`): one rule, never a second copy that
// drifts. The page's modules are plain JavaScript; their shapes are said here.

import { groupOf as pageGroupOf } from './assets/next/folds.js'
import { queueTreeOf as pageTreeOf } from './assets/next/queue-tree.js'
import { doingSaid, agentDoing as pageDoing } from './assets/next/words.js'
import type { QueueRow, TaskRow } from './protocol.ts'

/** A piece of the tree: its row, its column, and the queued task it hangs from. */
export interface TreeAt<T> {
  row: T
  depth: number
  parent: string | null
}

/** The queue's rows in the window's tree order (`queue-tree.js`'s `queueTreeOf`). */
export function queueTreeOf<T extends { id: string; queued: QueueRow }>(
  rows: readonly T[],
): TreeAt<T>[] {
  return pageTreeOf(rows) as TreeAt<T>[]
}

/** What an agent is doing, in the words the page's row says it (`words.js`'s `agentDoing`). */
export function agentDoing(task: TaskRow, queued: QueueRow | null): string {
  return String(pageDoing(task, queued, pageGroupOf(task, queued)))
}

/**
 * A call an agent has open or just made, in the words the page's row says it
 * (`words.js`'s `doingSaid`): `Running the tests`, `Reading app.ts`. Empty
 * where nothing says. What a thread agent's typing row says (`ThreadSaid.doing`).
 */
export function doingWords(doing: { tool: string; about: string } | null): string {
  return String(doingSaid(doing))
}
