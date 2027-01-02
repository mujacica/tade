import { Worker } from 'node:worker_threads'
import type { EventFilter, TadeEvent, Todo } from '@tade/core'
import { keptThread } from '@tade/core/kept-code'
import { TODO_READS } from '@tade/core/todos'

// A journal read on a thread of its own. The index is a synchronous database,
// so awaiting EventLog.read does not keep the window's thread free: the query
// has already run before its promise exists. A read that must not hold the
// window goes through here instead. A thread costs about 150ms to start, none
// of it on the calling thread, and is ended as soon as it has answered.
//
// What it says crosses in pieces, each sent once the last was taken: copying an
// answer out of a message is done on the calling thread, and a long journal's
// in one message held it for 170ms. What is folded from very many lines and
// wanted only as its answer (the to-dos) is folded there, and only that crosses.

/** What the thread is handed: where to look, and what for. */
export interface AwayJob {
  path: string
  /** The index beside it, or null where there is none and the file is read through. */
  index: string | null
  filter: EventFilter
  /** Fold the to-dos from what was read, and answer with those. */
  todos?: TodosJob
}

/** What the to-dos are folded as of: each project a gate looks at, with its gate, and the time. */
export interface TodosJob {
  gated: readonly (readonly [project: string, gate: string])[]
  now: number
}

/** The to-dos, and when a gate's hold among them lapses by itself; null where none does. */
export interface TodosAway {
  items: Todo[]
  until: number | null
}

/** One piece of an answer. The next is sent once this one is taken. */
export interface AwayPiece {
  rows: unknown[]
  more: boolean
  until?: number | null
}

/** How long a read may take before its thread is ended and the read fails. */
export const AWAY_MS = 30_000

const THREAD = new URL('./journal-thread.ts', import.meta.url)

/**
 * What `filter` matches, read on a thread of its own. Throws where the thread
 * died, ended without a word or took past its deadline, naming which: a read
 * that could not happen is never answered as one that found nothing.
 */
export async function readAway(
  where: { path: string; index: string | null },
  filter: EventFilter,
  opts: { entry?: URL; ms?: number } = {},
): Promise<TadeEvent[]> {
  return (await ask<TadeEvent>({ ...where, filter }, opts)).rows
}

/** The to-dos (`todosFrom`, past their gates), read and folded on a thread of its own. */
export async function todosAway(
  where: { path: string; index: string | null },
  todos: TodosJob,
): Promise<TodosAway> {
  const said = await ask<Todo>({ ...where, filter: { types: [...TODO_READS] }, todos }, {})
  return { items: said.rows, until: said.until }
}

function ask<T>(
  job: AwayJob,
  opts: { entry?: URL; ms?: number },
): Promise<{ rows: T[]; until: number | null }> {
  const ms = opts.ms ?? AWAY_MS
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (then: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      then()
    }
    const worker = new Worker(opts.entry ?? THREAD, {
      name: 'tade journal',
      workerData: job,
      ...keptThread(),
    })
    // Never a reason for the process to stay: the request waiting on it is.
    worker.unref()
    const timer = setTimeout(
      () => done(() => reject(new Error(`reading the journal took longer than ${ms / 1_000}s`))),
      ms,
    )
    const rows: T[] = []
    worker.on('message', (piece: AwayPiece) => {
      // Never handed on as a list: whoever asked would keep it and break on it later.
      if (!Array.isArray(piece?.rows))
        return done(() => reject(new Error('reading the journal answered with no list of lines')))
      for (const row of piece.rows) rows.push(row as T)
      if (piece.more) worker.postMessage('more')
      else done(() => resolve({ rows, until: piece.until ?? null }))
    })
    worker.once('error', (error: Error) =>
      done(() => reject(new Error(`reading the journal failed: ${error.message}`))),
    )
    worker.once('exit', (code) =>
      done(() => reject(new Error(`reading the journal ended with nothing said (exit ${code})`))),
    )
  })
}
