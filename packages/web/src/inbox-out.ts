import {
  type Answered,
  type Followed,
  setChangeSays,
  setsRev,
  WAITING_GROUPS,
  WAITING_KINDS,
  type Waiting,
} from '@tade/core/pure'
import { z } from 'zod'
import { type Budget, textOf } from './page.ts'
import { SaidSchema } from './said.ts'

// What waits on the person, as the away view carries it: `@tade/core`'s
// `waitingItems` and its trace (`answeredFrom`), folded by the window — the
// one list DECISIONS draws, this machine's tile counts and the page's Inbox
// is grouped by, so none of the three can disagree.
//
// **A leaf of its own**, as `said.ts` is: `protocol.ts` composes it, and every
// string in it is somebody's words — an agent's question, a proposal's title,
// what was answered — so each crosses as a `Said` cut to the text budget, and
// arrives already cleaned by the window (`cleanText`), never raw.

/** One thing that waits, as a page reads it. */
export const WaitingRowSchema = z.strictObject({
  /** Stable while it waits (`Waiting.key`): what a page keys a row by. */
  key: z.string(),
  /**
   * What it asks, as it stands (`Waiting.rev`): what a page's Later and look
   * name it at (`itemRev`), so one that changed since it was drawn is refused.
   */
  rev: z.string().max(400),
  kind: z.enum(WAITING_KINDS),
  group: z.enum(WAITING_GROUPS),
  owner: z.enum(['person', 'orchestrator', 'later']),
  project: z.string(),
  /** The orchestrator that asked it, by name, where the machine has several: its answer goes there. */
  from: z.string().max(120).optional(),
  /** The task it is about, or null for a question nobody's task put. */
  task: z.string().nullable(),
  /** A document's name inside its task's folder, as the page's document rows name it. */
  doc: z.string().nullable(),
  /**
   * The document something that is not one is about (`Waiting.aboutDocument`), as the page's document
   * routes name it: its card shows it and what was handed over with it. Absent where there is none.
   */
  about: z.strictObject({ task: z.string().max(300), name: z.string().max(400) }).optional(),
  /** When it began waiting (ms), or null where nothing said. */
  since: z.number().nullable(),
  says: SaidSchema.nullable(),
  /** The question alone, and everything written with it (`Waiting.asks`, `more`): absent where `says` is it. */
  asks: SaidSchema.nullable().optional(),
  more: SaidSchema.nullable().optional(),
  options: z.array(z.string()).max(20),
  recommended: z.int().nonnegative().nullable(),
  /** The open question about it (`tade_ask`'s id), or null. */
  asked: z.string().nullable(),
  /**
   * What each option changes when pressed (`tade_ask`'s `sets`), in the
   * options' order: each change said as the card draws it, and the revision a
   * press on that option is answered at (`setsRev`) — which a page that drew
   * them sends back as `was`. Absent where no option changes anything.
   */
  sets: z
    .array(
      z.strictObject({
        was: z.string().max(64),
        changes: z
          .array(
            z.strictObject({
              path: z.string().max(200),
              says: z.string().max(1_300),
              reach: z.string().max(400),
            }),
          )
          .max(8),
      }),
    )
    .max(20)
    .optional(),
  /**
   * An approval's **Always allow**, where this machine offers one
   * (`alwaysAllowChange`): its tool, the change to `approvals.auto_allow` said
   * as the card draws it, and the revision a press is answered at (`setsRev`),
   * which a page that drew it sends back as the answer's `keep`.
   */
  always: z
    .strictObject({
      tool: z.string().max(80),
      was: z.string().max(64),
      change: z.strictObject({
        path: z.string().max(200),
        says: z.string().max(1_300),
        reach: z.string().max(400),
      }),
    })
    .optional(),
  /** Tade's short read of a document and what its answers do. */
  brief: SaidSchema.nullable().optional(),
  /** What the document it is, or is about, calls itself: what its card names it by. */
  pageTitle: SaidSchema.nullable().optional(),
  seen: z.boolean(),
  /** Handed to Tade and not settled: when, and the person's words (`Waiting.handed`). */
  handed: z.object({ at: z.number(), said: SaidSchema.nullable() }).nullable().optional(),
  /** Back from Tade, unsettled (`Waiting.back`). */
  back: z.boolean().optional(),
  /** Left for later: when, and until when (null: until it changes) (`Waiting.later`). */
  later: z.object({ at: z.number(), until: z.number().nullable() }).nullable().optional(),
  /** Back from later by itself (`Waiting.returned`). */
  returned: z.boolean().optional(),
  /**
   * The thread its card is in, **only where that thread was filed into a
   * channel** (`waitingPlaces`): what *Open in thread* lands on. Absent
   * otherwise — a task's conversation is its agent's, and a question lives in
   * the Inbox — and while the threads are being read.
   */
  thread: z.string().max(232).optional(),
  /** The channels that thread shows in, its home first: the row's `↳ #channel`. */
  places: z.array(z.string().max(120)).max(33).optional(),
})
export type WaitingRow = z.infer<typeof WaitingRowSchema>

/** One thing that waited and was answered, and by whom. */
export const AnsweredRowSchema = z.strictObject({
  key: z.string(),
  kind: z.enum(['asked', 'approval', 'lane', 'document', 'proposal']),
  /** The orchestrator that asked it, by name, where the machine has several. */
  from: z.string().max(120).optional(),
  task: z.string().nullable(),
  says: SaidSchema.nullable(),
  answer: SaidSchema.nullable(),
  by: z.enum(['person', 'orchestrator', 'agent', 'rule', 'unknown']),
  /** The paired device it was answered from, by id, where it was one. */
  device: z.string().nullable(),
  at: z.number(),
  /** It waited on the person: theirs, or Tade's own decision, counted apart (`Answered.mine`). */
  mine: z.boolean().optional(),
  /** The person's own words Tade carried out: "you, through Tade". */
  said: SaidSchema.nullable().optional(),
  /** What followed it (`followedOf`): a line each, and whether nothing has yet. */
  followed: z
    .object({ lines: z.array(z.string().max(200)).max(6), nothingYet: z.boolean() })
    .optional(),
})
export type AnsweredRow = z.infer<typeof AnsweredRowSchema>

/**
 * The most of each a snapshot carries. Answered is a week: the person's own
 * first, every one up to the bound, and Tade's after them; what does not fit
 * is counted (`left`), never dropped without a number.
 */
export const INBOX_MOST = { waiting: 200, answered: 300 } as const

export const InboxOutSchema = z.strictObject({
  waiting: z.array(WaitingRowSchema).max(INBOX_MOST.waiting),
  answered: z.array(AnsweredRowSchema).max(INBOX_MOST.answered),
  /** Answered this week and not carried: the page says how many. */
  left: z.object({ mine: z.int().nonnegative(), tade: z.int().nonnegative() }).optional(),
})
export type InboxOut = z.infer<typeof InboxOutSchema>

/** What the window hands the projection: the fold, every word in it already cleaned. */
export interface InboxIn {
  waiting: readonly (Waiting & {
    doc: string | null
    /** The document it is about, where it is not one itself, by its name and never its path. */
    about?: { task: string; name: string }
    /** What the orchestrator that asked is called, where there are several. */
    from?: string
    /** Where its card is in the threads (`waitingPlaces`), where it is in one. */
    thread?: { thread: string; places: readonly string[] }
  })[]
  answered: readonly (Answered & { from?: string })[]
}

/** Answered as it is carried: the person's first, then Tade's, newest first in each, to the bound. */
function carried(answered: InboxIn['answered']): {
  rows: InboxIn['answered'][number][]
  left: { mine: number; tade: number }
} {
  const mine = answered.filter((one) => one.mine !== false)
  const tade = answered.filter((one) => one.mine === false)
  const keptMine = mine.slice(0, INBOX_MOST.answered)
  const keptTade = tade.slice(0, INBOX_MOST.answered - keptMine.length)
  const kept = new Set([...keptMine, ...keptTade])
  return {
    rows: answered.filter((one) => kept.has(one)),
    left: { mine: mine.length - keptMine.length, tade: tade.length - keptTade.length },
  }
}

/** How many answered rows one page of the older ones carries (`answeredBefore`). */
export const ANSWERED_PAGE = 100

export const AnsweredPageSchema = z.strictObject({
  rows: z.array(AnsweredRowSchema).max(ANSWERED_PAGE),
  /** Whether there are more of that kind after the last one here. */
  more: z.boolean(),
})
export type AnsweredPage = z.infer<typeof AnsweredPageSchema>

/**
 * **Everything answered can be read on the phone**: the answered rows of one
 * kind (`mine` the person's, else Tade's) that the snapshot did not carry,
 * newest first, after the one `after` names (by key; '' is from the first one
 * left out). What the Inbox reads as somebody opens a section past its end,
 * as the conversation does (`earlier.ts`), never a count of what is not shown.
 */
export function answeredBefore(
  inbox: InboxIn,
  mine: boolean,
  after: string,
  budget: Pick<Budget, 'text'>,
): AnsweredPage {
  const sent = new Set(carried(inbox.answered).rows)
  const all = inbox.answered.filter((one) => (one.mine !== false) === mine && !sent.has(one))
  const from = after === '' ? 0 : all.findIndex((one) => one.key === after) + 1
  const rows = from === 0 && after !== '' ? [] : all.slice(from, from + ANSWERED_PAGE)
  return {
    rows: rows.map((one) => answeredOut(one, budget)),
    more: from + rows.length < all.length && rows.length > 0,
  }
}

/** One answered row as a page reads it. */
function answeredOut(one: InboxIn['answered'][number], budget: Pick<Budget, 'text'>): AnsweredRow {
  return {
    key: one.key,
    kind: one.kind,
    ...(one.from === undefined ? {} : { from: one.from.slice(0, 120) }),
    task: one.task,
    says: textOf(one.says, budget.text),
    answer: textOf(one.answer, budget.text),
    by: one.by,
    device: one.device,
    at: one.at,
    mine: one.mine !== false,
    said: one.said ? textOf(one.said, budget.text) : null,
    ...followedOut(one.followed),
  }
}

/** Each option's changes as a page draws them, with what a press on it is answered at. */
function setsOut(sets: NonNullable<Waiting['sets']>): WaitingRow['sets'] {
  return sets.slice(0, 20).map((changes) => ({
    was: setsRev(changes),
    changes: changes.map((one) => ({ path: one.path, says: setChangeSays(one), reach: one.reach })),
  }))
}

/** The fold as a page reads it: every word a `Said` within the text budget. */
export function inboxOut(inbox: InboxIn, budget: Pick<Budget, 'text'>): InboxOut {
  const sent = carried(inbox.answered)
  return {
    waiting: inbox.waiting.slice(0, INBOX_MOST.waiting).map((one) => ({
      key: one.key,
      rev: one.rev.slice(0, 400),
      kind: one.kind,
      group: one.group,
      owner: one.owner,
      project: one.project,
      ...(one.from === undefined ? {} : { from: one.from.slice(0, 120) }),
      task: one.task,
      doc: one.doc,
      ...(one.about === undefined ? {} : { about: one.about }),
      since: one.since,
      says: textOf(one.says, budget.text),
      ...(one.asks === undefined ? {} : { asks: textOf(one.asks, budget.text) }),
      ...(one.more ? { more: textOf(one.more, budget.text) } : {}),
      options: one.options.slice(0, 20).map((option) => textOf(option, 120)?.words ?? ''),
      recommended: one.recommended,
      asked: one.asked,
      ...(one.sets ? { sets: setsOut(one.sets) } : {}),
      ...(one.always
        ? {
            always: {
              tool: one.always.tool,
              was: setsRev([one.always.change]),
              change: {
                path: one.always.change.path,
                says: setChangeSays(one.always.change),
                reach: one.always.change.reach,
              },
            },
          }
        : {}),
      ...(one.brief ? { brief: textOf(one.brief, budget.text) } : {}),
      ...(one.pageTitle ? { pageTitle: textOf(one.pageTitle, budget.text) } : {}),
      seen: one.seen,
      handed: one.handed
        ? { at: one.handed.at, said: one.handed.said ? textOf(one.handed.said, budget.text) : null }
        : null,
      back: one.back === true,
      later: one.later ?? null,
      returned: one.returned === true,
      ...(one.thread === undefined
        ? {}
        : { thread: one.thread.thread, places: [...one.thread.places] }),
    })),
    answered: sent.rows.map((one) => answeredOut(one, budget)),
    ...(sent.left.mine + sent.left.tade > 0 ? { left: sent.left } : {}),
  }
}

/** What followed an answer, as carried: its lines cut to the bound, or nothing where none was asked. */
function followedOut(one: Followed | undefined): { followed?: AnsweredRow['followed'] } {
  if (one === undefined) return {}
  return {
    followed: {
      lines: one.lines.slice(0, 6).map((line) => line.slice(0, 200)),
      nothingYet: one.nothingYet,
    },
  }
}
