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
  /** Why the list could not be read; null where the list is the answer, empty or not. */
  why: z.string().max(300).nullable(),
})
export type TodosSaid = z.infer<typeof TodosSaid>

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
  return out
}
