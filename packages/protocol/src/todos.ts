import { z } from 'zod'

// The to-do list as `tade/1` reads it (`place.ts`'s `todos` read): everything
// asked for on one machine, open first, in the words it was asked in and with
// how far each got — the very rows its Away's `/api/todos` answers with,
// cleaned there before anything leaves it. A page is shortened from its end
// where it would not fit a frame, and `next` moves back with it.

/** The most to-do rows one answer starts with; the rest are asked for from its `next`. */
export const TODOS_READ_PAGE = 40

/** The most of what was asked one row carries, as Away's `TODO_WORDS` bounds it. */
export const TODO_WORDS_SAID = 240

/** The most of what one piece of work said came of it, as Away's `TODO_RESULT` bounds it. */
export const TODO_RESULT_SAID = 400

/** The most pieces of work, and of follow-ups, one row carries: far past what one instruction starts. */
export const TODO_WORK_SAID = 24

/** The most of what a removal kept one piece of work says: counts and a size, in a few words. */
export const TODO_KEPT_SAID = 200

/** The parts of the list, in the order they are read down: core's `TODO_PARTS`, by id. */
export const TODO_PARTS_SAID = ['look', 'working', 'yours', 'later', 'agents', 'done'] as const

/**
 * One task's share of a to-do, as Away's opened to-do draws it in "What came of it" (core's
 * `TodoWork`, the window's `TodoWorkOut`): its name, project, how far it got, what it said, its
 * review and its checks.
 */
export const TodoWorkSaid = z.strictObject({
  /** `<project>/<task>`. */
  task: z.string().min(3).max(300),
  project: z.string().min(1).max(200),
  stage: z.enum(['asked', 'working', 'stopped', 'finished', 'removed']),
  /** What its agent said came of it, cleaned; empty before it said anything. */
  summary: z.string().max(TODO_RESULT_SAID),
  /** Its checks by each one's latest run; null where none has run. */
  tested: z.enum(['passed', 'failed']).nullable(),
  /** Its review as its forge settled it; null where none did. */
  reviewed: z.strictObject({ state: z.string().max(40), url: z.string().max(500) }).nullable(),
  /** The agent that started it, as its task, for work nobody asked for; null for the person's own. */
  from: z.string().max(300).nullable(),
  /**
   * What removing it kept because main did not have it, in words, until it is brought back or main
   * has it; null where nothing is. Brought back by the `todochange` verb, `back` naming this task.
   * Only to a hello that says `todoKept` beside `todoWork` (`todosAskOf`).
   */
  kept: z.string().max(TODO_KEPT_SAID).nullable().optional(),
})
export type TodoWorkSaid = z.infer<typeof TodoWorkSaid>

/** One piece of work asked for, as the machine that holds its journal says it. */
export const TodoSaid = z.strictObject({
  /** `<project>/<task>`: what the `todo` verb's `item` names. */
  task: z.string().min(3).max(300),
  project: z.string().min(1).max(200),
  /** What was asked, cleaned on the machine it leaves. */
  asked: z.string().max(TODO_WORDS_SAID),
  /** When it was asked, as an ISO date. */
  at: z.string().max(40),
  /** How far it got, then its checks, review and the person's tick. */
  marks: z.array(z.string().max(80)).max(8),
  /** Still somebody's to look at, by core's `todoOpen`. */
  open: z.boolean(),
  /** The person ticked it; never inferred from the work finishing. */
  confirmed: z.boolean(),
  /** What a tick must still find true: opaque, and only ever compared. */
  rev: z.string().min(1).max(64),
  /** Which part of the list it is in now. Only to a hello that says `todoParts` (`todosAskOf`). */
  part: z.enum(TODO_PARTS_SAID).optional(),
  /** What came of it, each task in a line. Only to a hello that says `todoWork` (`todosAskOf`). */
  work: z.array(TodoWorkSaid).max(TODO_WORK_SAID).optional(),
  /** What agents started out of it, which nobody asked for. Beside `work`, to the same hello. */
  followUps: z.array(TodoWorkSaid).max(TODO_WORK_SAID).optional(),
  /** When it comes back, as an ISO date, where it was left until then; null where it was not. Beside `work`. */
  until: z.string().max(40).nullable().optional(),
})
export type TodoSaid = z.infer<typeof TodoSaid>

/** A `todos` read's answer: one page of one machine's list, and where the next begins. */
export const TodosSaid = z.strictObject({
  todos: z.array(TodoSaid).max(TODOS_READ_PAGE),
  /** How many there are in the whole list, not only in this page. */
  all: z.int().nonnegative(),
  /** Where this page starts, as it was asked. */
  from: z.int().nonnegative(),
  /** Where the next page starts; null at the end. */
  next: z.int().nonnegative().nullable(),
  /** How many were left out in closed projects. Only to a hello that says `todoLeftOut`. */
  leftOut: z.int().nonnegative().optional(),
  /** Why the list could not be read; null where the list is the answer, empty or not. */
  why: z.string().max(300).nullable(),
})
export type TodosSaid = z.infer<typeof TodosSaid>

/**
 * A `todos` read's query as the Tade that holds the list is asked it: with `parts=1` where the
 * device reads each row's part (`todoParts`), and `work=1` where it reads what came of each
 * (`todoWork`), with `kept=1` beside that where it reads what a removal kept (`todoKept`), and
 * `leftOut=1` where it reads the closed-project count (`todoLeftOut`), and never otherwise, whatever
 * the device wrote. An older Tade refuses a query it does not know, so one is asked it only where its
 * hello says so.
 */
export function todosAskOf<Ask extends { name: string; query: string }>(
  ask: Ask,
  reads: boolean,
  work = false,
  kept = false,
  leftOut = false,
): Ask {
  if (ask.name !== 'todos') return ask
  const query = new URLSearchParams(ask.query)
  const wants = { parts: reads, work, kept: work && kept, leftOut }
  if (Object.entries(wants).every(([key, on]) => !on && !query.has(key))) return ask
  for (const [key, on] of Object.entries(wants)) {
    query.delete(key)
    if (on) query.set(key, '1')
  }
  return { ...ask, query: query.toString() }
}

/** How many bytes an answer is once its JSON rides in a frame as a string. */
const bytes = (said: TodosSaid) =>
  new TextEncoder().encode(JSON.stringify(JSON.stringify(said))).length

/**
 * A page shortened from its end to fit `most` bytes as it rides in a frame.
 * `next` is made again from the rows actually kept, so no row is skipped or
 * sent twice when the following page is asked for.
 */
export function fitTodosSaid(said: TodosSaid, most: number): TodosSaid {
  let kept = said.todos
  const page = (todos: TodoSaid[]): TodosSaid => ({
    ...said,
    todos,
    next: said.from + todos.length < said.all ? said.from + todos.length : null,
  })
  let out = page(kept)
  while (kept.length > 1 && bytes(out) > most) {
    kept = kept.slice(0, Math.ceil(kept.length / 2))
    out = page(kept)
  }
  // One row alone still too big says less of what came of it: the follow-ups' words first, then
  // the work's, then fewer of each, and never a row without its `task`.
  const [one] = kept
  if (
    one === undefined ||
    bytes(out) <= most ||
    (one.work === undefined && one.followUps === undefined)
  )
    return out
  const quiet = (works: TodoWorkSaid[] | undefined) =>
    works?.map((work) => ({ ...work, summary: '' }))
  const steps: ((row: TodoSaid) => TodoSaid)[] = [
    (row) => ({ ...row, followUps: quiet(row.followUps) }),
    (row) => ({ ...row, work: quiet(row.work) }),
  ]
  let row = one
  for (const step of steps) {
    row = step(row)
    out = page([row])
    if (bytes(out) <= most) return out
  }
  while (bytes(out) > most && ((row.work?.length ?? 0) > 0 || (row.followUps?.length ?? 0) > 0)) {
    const half = (works: TodoWorkSaid[] | undefined) =>
      works?.slice(0, Math.floor(works.length / 2))
    row = {
      ...row,
      followUps: half(row.followUps),
      work: (row.followUps?.length ?? 0) > 0 ? row.work : half(row.work),
    }
    out = page([row])
  }
  return out
}
