import type { TaskSize } from '@tade/core'
import type { From, Outcome } from './acting.ts'
import type { TodoAddCall, TodoCall, TodoChangeCall } from './todos.ts'

// The presses a paired device was missing (the Away spike's piece 4): each a
// verb the window, the CLI or the orchestrator already had and a phone did
// not. Under the 16 Dec rule a device past the door is the person, so each of
// these was a gap rather than a line somebody drew, and each is built the way
// every other verb is: a target, the state it expects (`was`), and a method
// here that the window carries out through the door its own press goes
// through (`packages/app/src/wire/web-presses.ts`).
//
// Their own file so `acting.ts` keeps the argument and this keeps the list:
// `WebActing` extends `PressActing`, so a method here is a method every
// `WebActing` owes, and a fake that forgot one fails to compile.

/** The decisions about a proposal, as `tade_proposal_decide` takes them (`PROPOSAL_DECISIONS`). */
export const PROPOSAL_CHOICES = ['start', 'after', 'steer', 'leave'] as const
export type ProposalChoice = (typeof PROPOSAL_CHOICES)[number]

/** What a schedule does each time it runs. */
export const SCHEDULE_DOES = ['agent', 'ask', 'watch'] as const

/** How an Inbox item is left for later, as core's `LATER_CHOICES`; `back` brings it back now. */
export const LATER_ASKS = ['hour', 'morning', 'monday', 'changes', 'back'] as const
export type LaterAsk = (typeof LATER_ASKS)[number]

/**
 * An Inbox item's `was`: its `rev` folded to a few characters (FNV-1a), the
 * same on the page as at the machine, since a rev may be longer than a `was`.
 */
export function itemRev(rev: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < rev.length; i++) hash = Math.imul(hash ^ rev.charCodeAt(i), 0x01000193)
  return `i${(hash >>> 0).toString(36)}`
}

/** Leave an Inbox item for later, or bring one back now, as DECISIONS' Later does. */
export interface LaterCall {
  /** The item's `rev` as the page drew it (`itemRev`): one that changed since is another. */
  was: string
  /** The item's `Waiting.key`. */
  item: string
  when: LaterAsk
}

/** Hand one Inbox item to its orchestrator now, as the person's own line. */
export interface HandCall {
  /** The item's `rev` as the page drew it (`itemRev`): one that changed since is another. */
  was: string
  /** The item's `Waiting.key`; the words are made by the window, never the app's draft. */
  item: string
}

/**
 * Inbox items looked at on a paired device, as the window's DECISIONS writes
 * them when they are on its screen (`inbox_seen`), so a look on the phone is
 * not unread in the window. Each by its key and the `itemRev` it was drawn at.
 */
export interface SeenCall {
  /** The items' revisions as the page drew them, in one `was`: what makes a replay the same look. */
  was: string
  items: readonly { item: string; was: string }[]
}

/**
 * What a dismissal is compared by: when its agent began the state it is in, or its `rev` where
 * nothing said. Never the reason alone — a stalled agent's counts the minutes.
 */
export const dismissRev = (item: { since: number | null; rev: string }): string =>
  itemRev(item.since === null ? item.rev : `since:${item.since}`)

/** Put a failed, stuck or blocked Inbox item away, as DECISIONS' **Dismiss** does. */
export interface DismissCall {
  /** The item as the page drew it (`dismissRev`): one whose agent moved since is another. */
  was: string
  /** The item's `Waiting.key`. */
  item: string
}

/**
 * One agent's leftovers decided from the Inbox, as DECISIONS' **Start each** and **Leave all** do
 * (`waitingAnswers`): every item still open a new agent each, or all of them left — one call, as
 * `tade_leftovers_decide` takes it. `was` is the item's `rev` as drawn (`itemRev`): a list that
 * grew or was decided since is another, and refused.
 */
export interface LeftoversCall {
  was: string
  /** The task whose agent left them: what `leftovers:<task>` names. */
  task: string
  decision: (typeof LEFTOVERS_CHOICES)[number]
}

/** Start each, or Leave all: the two answers the window's card offers an agent's leftovers. */
export const LEFTOVERS_CHOICES = ['start', 'leave'] as const

/** The ways a tool server is reached, as `tade mcp add` writes one. */
export const SERVER_TRANSPORTS = ['stdio', 'http', 'sse'] as const

/** What is decided about work a schedule, a watch or a check put to the person. */
export interface ProposalCall {
  project: string
  task: string
  was: string
  decision: ProposalChoice
  size?: TaskSize
  /** Why, in a sentence: the only record of what was decided. */
  because: string
  /** For `after`, the task it waits on; for `steer`, whose agent is told. */
  on: string
  /** For `steer`: what that agent is told. */
  message: string
}

/** Close every agent that has finished. `was` names which ones the screen showed. */
export interface FinishedCall {
  was: string
}

/**
 * One of the orchestrator's background jobs stopped (`@tade/core`'s
 * `jobs.ts`): `job` is its id as the snapshot drew it, and `was` is
 * `running`, re-checked at the act.
 */
export interface QuitCall {
  job: string
  was: string
}

/** A new schedule on a project, or the one of that name changed. */
export interface ScheduleCall {
  project: string
  was: string
  name: string
  does: (typeof SCHEDULE_DOES)[number]
  /** What its agent is told, what is asked, or which watch looks. */
  words: string
  /** When: `every 2h`, `day 09:00`, `cron 0 9 * * 1`, or a moment. */
  when: string
}

/** Quiet a watch's trouble on its row, for as long as it is that trouble. */
export interface HushCall {
  project: string
  was: string
  clock: string
}

/** Whether one check of a project runs on this machine, or is CI's alone. */
export interface WhereCall {
  project: string
  /** The tree it was read in: a task, or the project's own checkout where empty. */
  task: string
  was: string
  check: string
  /** What it should be: run here, or not. */
  here: boolean
}

/** Delete one document a task wrote, for a reason that is written down. */
export interface DiscardCall {
  project: string
  task: string
  was: string
  name: string
  why: string
}

/** Write down a tool server of the person's own, off until somebody turns it on. */
export interface ServerCall {
  was: string
  name: string
  transport: (typeof SERVER_TRANSPORTS)[number]
  command: string
  args: string
  url: string
  about: string
}

/** One of an extension's own actions, run as the person's own call. */
export interface RunCall {
  was: string
  extension: string
  action: string
  /** The project it works on, where the action works on one. */
  project: string
}

/** Push a task's branch to where it is reviewed: never forced. */
export interface BranchPushCall {
  project: string
  task: string
  was: string
}

/** Approve a review as whoever Tade is signed in as there, at the head the screen read. */
export interface ApproveCall {
  project: string
  was: string
  review: number
}

/** Mark one conversation on a review settled. */
export interface ResolveCall {
  project: string
  was: string
  review: number
  thread: string
}

/**
 * Answer a question put with `tade_ask`, as the window's DECISIONS does: one
 * of its options by number, read again at the machine — never the words the
 * page drew — or the person's own words where it offered none that fit.
 */
export interface QuestionCall {
  /** `open` while nobody has answered it (`questionRev`). */
  was: string
  /** The question's own id (`question_asked`'s). */
  id: string
  /** The option picked, or null for `words`. */
  picked: number | null
  /** The person's own answer, where nothing was picked. */
  words: string
}

/** What a question's `was` is: whether anybody has answered it yet, or it was taken back. */
export function questionRev(asked: { answered: unknown; withdrawn?: unknown }): string {
  if (asked.withdrawn !== null && asked.withdrawn !== undefined) return 'withdrawn'
  return asked.answered === null || asked.answered === undefined ? 'open' : 'answered'
}

/** The presses, one method each, owed by every `WebActing`. */
export interface PressActing {
  proposal(call: ProposalCall, from: From): Promise<Outcome>
  finished(call: FinishedCall, from: From): Promise<Outcome>
  quit(call: QuitCall, from: From): Promise<Outcome>
  schedule(call: ScheduleCall, from: From): Promise<Outcome>
  hush(call: HushCall, from: From): Promise<Outcome>
  where(call: WhereCall, from: From): Promise<Outcome>
  discard(call: DiscardCall, from: From): Promise<Outcome>
  server(call: ServerCall, from: From): Promise<Outcome>
  run(call: RunCall, from: From): Promise<Outcome>
  push(call: BranchPushCall, from: From): Promise<Outcome>
  approve(call: ApproveCall, from: From): Promise<Outcome>
  resolve(call: ResolveCall, from: From): Promise<Outcome>
  question(call: QuestionCall, from: From): Promise<Outcome>
  later(call: LaterCall, from: From): Promise<Outcome>
  hand(call: HandCall, from: From): Promise<Outcome>
  seen(call: SeenCall, from: From): Promise<Outcome>
  dismiss(call: DismissCall, from: From): Promise<Outcome>
  todo(call: TodoCall, from: From): Promise<Outcome>
  todoadd(call: TodoAddCall, from: From): Promise<Outcome>
  todochange(call: TodoChangeCall, from: From): Promise<Outcome>
  leftovers(call: LeftoversCall, from: From): Promise<Outcome>
}
