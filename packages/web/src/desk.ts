import type { Spend } from '@tade/core'
import { z } from 'zod'
import { DOCUMENTS_WAITING, type DocumentIn, DocumentsOutSchema, documentRow } from './documents.ts'
import { type Budget, textOf } from './page.ts'
import { SaidSchema } from './said.ts'
import { type SpendOut, SpendOutSchema } from './spend-out.ts'

// What the Desk's project screen and its Queue draw of one project, past its
// tasks and their queue rows: the branch its checkout is on, how many agents
// may run, what it cost, what finished today, whether its whole queue is paused
// and by whom, and its schedules and watches.
//
// **Every value is one the window already holds** when the beat is built
// (`away-desk.ts` there), so a page that asks starts no git and folds nothing.
// And it is the same field on every machine's projection, so another machine's
// project says the same of itself. One that does not is an older Tade, which is
// `unknown` and never nothing.
//
// A branch is a name and a commit's short id; a schedule is its name, which is
// the person's words, and Tade's own words about when it runs. No path, no
// prompt, and nothing a watch found.

/** What the checkout is on, where a look at some work in it said; null where none did. */
export interface DeskBranchIn {
  name: string
  /** The commit it is at, cut short; null where git did not say. */
  head: string | null
  /** Changed and not committed, by whoever works in it: a count. Null is unknown. */
  dirty: number | null
  /** How far past `base` it is; null is unknown. */
  ahead: number | null
  /** What `ahead` is measured from: `origin/main`. */
  base: string | null
}

/** One schedule or watch of a project. */
export interface ClockIn {
  id: string
  /** AUTHORED: what it is called. */
  name: string
  kind: 'schedule' | 'watch'
  /** When it runs and what it does, in Tade's words. */
  when: string
  does: string
  planned?: string
  paused: boolean
  /** Who last paused or resumed it, in Tade's words, and when; null where nobody has. */
  turned: { by: string; at: number } | null
  /** How many times anybody paused or resumed it (`clockRev`). */
  times: number
  /** What running, renaming or removing it must still find true (`timer`'s `was`), where it can. */
  timer?: string
  next: number | null
  /** When it last ran or looked, and whether that look could not be made. */
  last: { at: number; failed: boolean } | null
  /** The thread it last posted in, where it has posted (`standing-said.ts`' `threadOf`): its Open. */
  thread?: string
}

/** What is true of one project past its tasks, as the window holds it. */
export interface DeskIn {
  branch: DeskBranchIn | null
  /** How many agents may run at once in it, or null for no limit. */
  limit: number | null
  /** How many count against that now (`atOnceIn`). */
  running: number
  /** What its agents cost, today and over seven days; null where that is not read yet. */
  today: Spend | null
  week: Spend | null
  /** The work the journal says finished today, newest first. */
  finished: readonly { task: string; at: number; by: string }[]
  queue: {
    paused: { by: string; at: number; everywhere: boolean } | null
    /** How many times the whole of it was paused or resumed (`queueRev`). */
    changes: number
    planned?: readonly { task: string; route: string }[]
  }
  clocks: readonly ClockIn[]
  /** The documents of its work nobody has decided about, newest first. */
  documents?: readonly DocumentIn[]
}

const ClockOutSchema = z.strictObject({
  id: z.string(),
  name: SaidSchema.nullable(),
  kind: z.enum(['schedule', 'watch']),
  when: z.string(),
  does: z.string(),
  planned: SaidSchema.nullable().optional(),
  paused: z.boolean(),
  turned: z.strictObject({ by: z.string(), at: z.string() }).nullable(),
  /** What pausing or resuming it must still find true. Opaque, like a task's. */
  rev: z.string(),
  /** What `timer` (run, rename, remove) must still find true; absent where it cannot be asked. */
  timer: z.string().max(64).optional(),
  next: z.string().nullable(),
  last: z.strictObject({ at: z.string(), failed: z.boolean() }).nullable(),
  /** The thread it last posted in, where it has posted: where its Open goes. */
  thread: z.string().max(300).optional(),
})
export type ClockOut = z.infer<typeof ClockOutSchema>

export const DeskOutSchema = z.strictObject({
  branch: z
    .strictObject({
      name: z.string(),
      head: z.string().nullable(),
      dirty: z.int().nonnegative().nullable(),
      ahead: z.int().nonnegative().nullable(),
      base: z.string().nullable(),
    })
    .nullable(),
  limit: z.int().positive().nullable(),
  running: z.int().nonnegative(),
  today: SpendOutSchema.nullable(),
  week: SpendOutSchema.nullable(),
  finished: z.array(z.strictObject({ task: z.string(), at: z.string(), by: z.string() })),
  queue: z.strictObject({
    paused: z.strictObject({ by: z.string(), at: z.string(), everywhere: z.boolean() }).nullable(),
    /** What pausing or resuming the whole of it must still find true. */
    rev: z.string(),
    planned: z.array(z.strictObject({ task: z.string(), route: SaidSchema.nullable() })).optional(),
  }),
  clocks: z.array(ClockOutSchema),
  /** The documents that wait on the person. Absent is an older Tade: unknown, never none. */
  documents: DocumentsOutSchema.optional(),
})
export type DeskOut = z.infer<typeof DeskOutSchema>

/** What an act on a project's whole queue assumes: paused or not, and the last time that moved. */
export function queueRev(facts: { paused: boolean; changes: number }): string {
  return `q${facts.paused ? 1 : 0}.n${counted(facts.changes)}`
}

/** What an act on one schedule assumes, for the same two reasons. */
export function clockRev(facts: { paused: boolean; times: number }): string {
  return `s${facts.paused ? 1 : 0}.n${counted(facts.times)}`
}

const counted = (n: number): number => Math.min(Math.max(Math.trunc(n), 0), 99_999)

const ISO = (at: number): string => new Date(at).toISOString()

/** One project's facts as they cross. Field by field, like every row (`input.ts`). */
export function deskRow(desk: DeskIn, budget: Budget, spend: (spent: Spend) => SpendOut): DeskOut {
  return {
    branch:
      desk.branch === null
        ? null
        : {
            name: desk.branch.name,
            head: desk.branch.head,
            dirty: desk.branch.dirty,
            ahead: desk.branch.ahead,
            base: desk.branch.base,
          },
    limit: desk.limit,
    running: desk.running,
    today: desk.today === null ? null : spend(desk.today),
    week: desk.week === null ? null : spend(desk.week),
    finished: desk.finished.map((one) => ({ task: one.task, at: ISO(one.at), by: one.by })),
    queue: {
      paused:
        desk.queue.paused === null
          ? null
          : {
              by: desk.queue.paused.by,
              at: ISO(desk.queue.paused.at),
              everywhere: desk.queue.paused.everywhere,
            },
      rev: queueRev({ paused: desk.queue.paused !== null, changes: desk.queue.changes }),
      ...(desk.queue.planned?.length
        ? {
            planned: desk.queue.planned.map((one) => ({
              task: one.task,
              route: textOf(one.route, budget.text),
            })),
          }
        : {}),
    },
    clocks: desk.clocks.map((one) => ({
      id: one.id,
      name: textOf(one.name, budget.text),
      kind: one.kind,
      when: one.when,
      does: one.does,
      ...(one.planned ? { planned: textOf(one.planned, budget.text) } : {}),
      paused: one.paused,
      turned: one.turned === null ? null : { by: one.turned.by, at: ISO(one.turned.at) },
      rev: clockRev({ paused: one.paused, times: one.times }),
      ...(one.timer === undefined ? {} : { timer: one.timer }),
      next: one.next === null ? null : ISO(one.next),
      last: one.last === null ? null : { at: ISO(one.last.at), failed: one.last.failed },
      ...(one.thread === undefined ? {} : { thread: one.thread }),
    })),
    ...(desk.documents === undefined
      ? {}
      : {
          documents: {
            waiting: desk.documents
              .slice(0, DOCUMENTS_WAITING)
              .map((one) => documentRow(one, budget)),
            more: Math.max(0, desk.documents.length - DOCUMENTS_WAITING),
          },
        }),
  }
}
