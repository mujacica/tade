import { type AttentionSettings, inQuietHours, type TaskState } from '@tade/core'
import { addressPath } from '@tade/core/addresses'
import {
  findingThread,
  REMINDER_KEY,
  taskThread,
  threadKind,
  topicOfAgent,
  type WaitingKind,
} from '@tade/core/pure'
import { taskRev } from './acting.ts'
import { hostOf } from './guard.ts'
import { factsOf, type TaskIn } from './input.ts'
import { loopbackHost } from './surface.ts'

// What is worth waking a phone for, what it is allowed to say, and everything
// that stops one being sent. Pure: facts in, a notice or nothing out — no
// clock read, no I/O, no async.
//
// ## What it borrows from `attention.ts`
//
// A notification has exactly one loudness: a phone either buzzes or nothing
// happened. So the **selection** is here: five transitions somebody who is out
// of the room would want to know about.
//
// What it **does** borrow is every limit out of the one `AttentionSettings`
// table: the hourly budget where one is set, the quiet hours (through
// `inQuietHours`, which is exported so there is one rule about midnight rather
// than two) and the presence window. A second set of quiet hours for phones is
// the drift `@tade/core`'s `attention.ts` is kept in one piece to prevent.
//
// ## Presence is whether somebody is here at all
//
// A notification is for somebody who is **not here at all**, so the question
// is only whether they are — any keypress in the window inside `focusWindowMs` and nothing is sent
// about anything. That is the whole of "no spam while the user is active", and
// it is why `push`'s window in `DEFAULT_ATTENTION` is two minutes rather than
// thirty seconds: somebody at the keyboard is at the keyboard between
// keystrokes.
//
// ## What a notification says
//
// `PUSH_SAYS_NOTHING` is the sentence and this is where it is true. A generic
// payload leads with a status, then a count or generic subject Tade wrote — never a project, a task id,
// a title, a branch, an approval's summary, a note, a line of a conversation
// or a character of anybody's code. With details turned on it carries the
// **name of the work** and, where it names one, that work's address
// (`Notice.opens`) and thread (`Notice.thread`), and nothing else.
//
// One notification per beat per device, coalesced, which is both the honest
// shape and the anti-spam rule: four things happening at once is one buzz
// saying four things happened, not four buzzes.

/**
 * The transitions a phone is for: five a task makes; `found`, a loud
 * automation's finding (`findingLoud`); and `replied`, a thread's agent or Tade
 * answering in a thread that tells (`threadNotifyOf`, D6) — last, so it is the
 * first a budget drops, because it waits on nobody.
 */
export const HAPPENINGS = ['wants', 'stuck', 'held', 'red', 'done', 'found', 'replied'] as const
export type Happening = (typeof HAPPENINGS)[number]

/**
 * The subject Tade says about one of them, with no name in it. The status is
 * written before this by `bodyOf`, so none of these sentences says it again.
 *
 * Singular and plural written out rather than built, because "1 pieces of
 * work" is the bug a count and a suffix always eventually produces.
 */
const SAYS: Readonly<Record<Happening, { one: string; many: (count: number) => string }>> = {
  wants: { one: 'An agent', many: (n) => `${n} agents` },
  stuck: { one: 'An agent', many: (n) => `${n} agents` },
  held: { one: 'Queued work', many: (n) => `${n} queued tasks` },
  red: { one: 'An agent', many: (n) => `${n} agents` },
  done: { one: 'An agent', many: (n) => `${n} agents` },
  found: { one: 'An automation', many: (n) => `${n} automations` },
  replied: { one: 'A thread', many: (n) => `${n} threads` },
}

/**
 * What a task is, as this file reads one.
 *
 * The fields the projection already has (`TaskIn`), named here so that nothing
 * in this file can reach a title it was not handed and so a test can hand it
 * five facts rather than a whole row.
 */
export interface TaskNow {
  id: string
  /** Which project it belongs to, which is the per-device read boundary. */
  project: string
  /** `deriveState`'s own answer. */
  state: TaskState
  /** Whether an approval is waiting. The tool's name is never read here. */
  waiting: boolean
  /** Whether the journal already says it is finished. */
  finished: boolean
  /** The queue's own word, or empty for work that is not queued. */
  queue: string
  /** What the work is called, for a detailed payload only. May be empty. */
  title: string
  /**
   * The task's own revision (`taskRev`): what a verb's `was` is checked
   * against, so an act from a notification is refused once the work moved.
   * Only ever sent with `push_details` on, beside the name. Absent is none.
   */
  rev?: string
  /**
   * The thread its lines go to, where the window has routed it. Null means the
   * routing has not answered yet, so no thread is named rather than a guessed one.
   * Absent lets the notice use the task's own thread.
   */
  thread?: string | null
}

/** One task's facts as the last beat saw them. What a transition is *from*. */
export interface TaskWas {
  state: TaskState
  waiting: boolean
  finished: boolean
  queue: string
}

/**
 * One projected task as this file reads one.
 *
 * The seam, in one function, so nothing downstream reaches a `TaskIn` field it
 * was not meant to: five values out of a row that has forty. `title` is read
 * here and is only ever *used* under the setting (`push_details`), at the
 * payload (`bodyOf`).
 */
export function noticeable(task: TaskIn, thread?: string | null): TaskNow {
  return {
    id: task.id,
    project: task.project,
    // Stopped on purpose before it did anything (`markOf`): no failure to push.
    state: task.state === 'failed' && task.mark === 'stopped' ? 'queued' : task.state,
    // An approval waiting, which is a different fact from `question`: an agent
    // that asked something in words is not an agent whose tool call is held.
    waiting: task.approval !== null,
    finished: task.finished,
    queue: task.queue,
    title: task.title,
    rev: task.rev ?? taskRev(factsOf(task)),
    ...(thread === undefined ? {} : { thread }),
  }
}

/** The facts of one task, kept between beats. */
export function wasOf(task: TaskNow): TaskWas {
  return {
    state: task.state,
    waiting: task.waiting,
    finished: task.finished,
    queue: task.queue,
  }
}

/** One thing that happened to one task, or one loud finding (`found`, keyed by the finding). */
export interface Change {
  task: string
  /** The project it is in. */
  project: string
  what: Happening
  /** What the work is called, or empty. Only ever used with `push_details` on. */
  title: string
  /** The task's revision, where known. Only ever used with `push_details` on. */
  rev?: string
  /** The thread the change belongs to; null where its route is not known yet. */
  thread?: string | null
  /**
   * The Inbox item it is about (`Waiting.key`) and that item's kind, for a
   * change an Inbox item made (`waitingBetween`): the notice's category is the
   * kind, and the item is what a native app's alert says and answers.
   */
  item?: { key: string; kind: NoticeCategory; task: string | null }
}

/**
 * An Inbox item as a notification reads one: its key, its kind, whose it is
 * and the task it is about. The person's own items alone (`liveItemsOf`).
 */
export interface ItemNow {
  key: string
  kind: string
  /** Its task's name, or its project for a question nobody's task put. Named only with details on. */
  from: string
  task: string | null
  rev: string | null
}

/**
 * The Inbox kinds a task's own transition already tells (`changesBetween`):
 * an approval is `wants`, a blocked task `stuck`, held work `held`, a failed
 * one `red`. An item of one of these on a task is that transition, never a
 * second notification about it.
 */
const TOLD_BY_TASK: ReadonlySet<string> = new Set(['approval', 'blocked', 'held', 'stuck'])

/**
 * The Inbox items that began to wait on the person since the last beat, each
 * a change of its own kind — **every** one, so a question the orchestrator put
 * with `tade_ask`, a document to decide or a request reaches a phone as an
 * approval does. An item a task's transition already tells is left to it.
 * `was` null is the first beat, which only learns what waits.
 */
export function waitingBetween(was: ReadonlySet<string> | null, now: readonly ItemNow[]): Change[] {
  if (was === null) return []
  const out: Change[] = []
  for (const one of now) {
    if (was.has(one.key)) continue
    if (one.task !== null && TOLD_BY_TASK.has(one.kind)) continue
    const kind = (NOTICE_KINDS_KNOWN as readonly string[]).includes(one.kind)
      ? (one.kind as NoticeCategory)
      : 'asked'
    out.push({
      task: one.key,
      project: one.task === null ? '' : one.task.slice(0, one.task.indexOf('/')),
      what: kind === 'red' ? 'red' : 'wants',
      title: one.from,
      ...(one.rev === null ? {} : { rev: one.rev }),
      // A question nobody's task put names no thread: null, never a guessed one.
      thread: one.task === null ? null : taskThread(one.task),
      item: { key: one.key, kind, task: one.task },
    })
  }
  return out
}

/**
 * A beat's changes with each task's own transition dropped where an Inbox item
 * on that task is new in the same beat: an agent that stopped to ask is one
 * notification, its question, never "has stopped" beside it.
 */
export function oneEach(changes: readonly Change[]): Change[] {
  const itemTasks = new Set(
    changes.flatMap((one) => (one.item?.task == null ? [] : [one.item.task])),
  )
  return changes.filter((one) => one.item !== undefined || !itemTasks.has(one.task))
}

/** The Inbox kinds a notice may be about, as `NoticeCategory` spells them. */
const NOTICE_KINDS_KNOWN = [
  'asked',
  'approval',
  'held',
  'blocked',
  'document',
  'proposal',
  'request',
  'red',
  'stuck',
  'guest',
] as const satisfies readonly NoticeCategory[]

/**
 * What changed between two beats, as the transitions a phone is for.
 *
 * **Transitions, never states**, which is the whole of "notifications for
 * supported actual transitions": a task that has been blocked for an hour is
 * not news, and a loop over what is blocked *now* would send that hour's worth
 * every beat. A task the last beat had never seen is **not** a transition
 * either — a window that has just opened would otherwise notify about
 * everything that was already true, which is the one shape that gets a feature
 * turned off in its first minute.
 *
 * `was` being empty is therefore silence, and that is the same decision as
 * `PUSH_IS_WHILE_OPEN`'s *nothing is caught up*: a window coming back says
 * what happens next, not what happened while it was shut.
 */
export function changesBetween(
  was: ReadonlyMap<string, TaskWas>,
  now: readonly TaskNow[],
): Change[] {
  const out: Change[] = []
  for (const task of now) {
    const before = was.get(task.id)
    if (before === undefined) continue
    const what = happened(before, task)
    if (what === null) continue
    out.push({
      task: task.id,
      project: task.project,
      what,
      title: task.title,
      ...(task.rev === undefined ? {} : { rev: task.rev }),
      ...(task.thread === undefined ? {} : { thread: task.thread }),
    })
  }
  return out
}

/**
 * The one transition this task made, or null.
 *
 * Ordered, and the order is what somebody would want to be told first: an
 * approval waiting beats everything, because it is the only one where work is
 * standing still until a person answers. A task can only ever produce one
 * notice per beat — two would be two buzzes about one thing.
 */
function happened(was: TaskWas, now: TaskNow): Happening | null {
  // **Wants you**: an approval that was not waiting a beat ago and is now.
  // Read off `waiting` rather than off `blocked`, because a task can be
  // blocked for several reasons and only one of them is a question.
  if (now.waiting && !was.waiting) return 'wants'
  // **Done**: the journal saying so (`task_done`), or a branch that landed —
  // and **either** of them counts as already done, in both directions. A task
  // marked finished and then merged is one notification, and so is one merged
  // and then marked: read as two conditions it would be two buzzes about the
  // same piece of work finishing, which is exactly the shape somebody would
  // write and nobody would notice.
  if (done(now) && !done(was)) return 'done'
  // **Red**: `deriveState`'s own `failed`.
  if (now.state === 'failed' && was.state !== 'failed') return 'red'
  // **Held**: the queue's own word, which is a different fact from a state —
  // work that will not start is not work that stopped.
  if (now.queue === 'held' && was.queue !== 'held') return 'held'
  // **Stuck**: blocked without a question, which is a turn that ended with
  // something undone. Last, so a blocked task with an approval is `wants`. Never one that has
  // finished: its agent told something afterwards ends that turn idle, which undoes nothing.
  if (now.state === 'blocked' && was.state !== 'blocked' && !now.waiting && !done(now))
    return 'stuck'
  return null
}

/** Whether this is work that has finished, by either of the two things that say so. */
function done(task: TaskWas): boolean {
  return task.finished || task.state === 'merged'
}

/**
 * Something an automation found, as this file reads one: what makes it loud
 * and what a detailed notice may name, and nothing else.
 */
export interface FoundNow {
  /** Its schedule and its own key: one finding, across every watch. */
  key: string
  project: string
  /** What the source called it: outside text, only ever used with `push_details` on. */
  title: string
  /** It proposes work: a parked task put to the orchestrator (`found: 'agent'`). */
  proposed: boolean
  /** Its automation is loud: the person said "tell me on my phone" (`Schedule.does.loud`). */
  loud: boolean
  /** The thread the finding was filed into, where its schedule named one. */
  thread?: string
}

/**
 * Whether a finding may reach anybody past its thread: **quiet unless its
 * automation is loud or it proposes work** (THREADS.md §3.8). A finding that
 * only tells raises its thread's and its place's count and nothing else — no
 * push, no desktop notice, no ring. The one rule, read by the push beat here
 * and by the window's OSC 777 (`app/src/wire/notify.ts`) alike.
 */
export function findingLoud(finding: Pick<FoundNow, 'proposed' | 'loud'>): boolean {
  return finding.loud || finding.proposed
}

/**
 * The findings worth a notice since the last beat: loud ones (`findingLoud`)
 * whose key the last beat had not seen. `was` null is the first beat, which
 * only learns what is there — as a task the last beat never saw is silence.
 */
export function foundBetween(was: ReadonlySet<string> | null, now: readonly FoundNow[]): Change[] {
  if (was === null) return []
  return now
    .filter((one) => !was.has(one.key) && findingLoud(one))
    .map((one) => ({
      task: one.key,
      project: one.project,
      what: 'found',
      title: one.title,
      ...(one.thread === undefined ? {} : { thread: one.thread }),
    }))
}

/**
 * A thread as the reply notice reads it: its key, its newest reply by an agent
 * or Tade (ms, 0 for none), whether a reply in it tells (`replyTells` over
 * `threadNotifyOf`: muted, `asks` and `none` never; `all` in threads the
 * person started, wrote in or follows), its title and its reply's words for a
 * detailed notice only.
 */
export interface RepliedNow {
  thread: string
  /** When its agent or Tade last said something in it (ms); 0 where neither has. */
  repliedAt: number
  tells: boolean
  /** Whether the person is looking at it now, on any surface: then nothing rings. */
  open: boolean
  /** Whether that reply has been read, on any device: nothing rings for it, and what rang is cleared. */
  read: boolean
  /** What it is called, and how its channel is called: only ever used with `push_details` on. */
  title: string
  channel: string
  /** The reply's own first words: only ever used with `push_details` on. */
  says: string
}

/** The most of a reply's words a detailed notice carries (design §7.1). */
const REPLY_SAYS_MOST = 80

/**
 * The replies worth a notice since the last beat (design §7.1, D6): a thread
 * whose newest reply is newer than the last beat saw, that tells, and that
 * nobody is looking at. `was` null is the first beat, which only learns. Each
 * is keyed by the thread and the reply's time, so the next reply is news again.
 */
export function repliedBetween(
  was: ReadonlyMap<string, number> | null,
  now: readonly RepliedNow[],
): Change[] {
  if (was === null) return []
  const out: Change[] = []
  for (const one of now) {
    const before = was.get(one.thread) ?? 0
    if (one.repliedAt <= before || !one.tells || one.open || one.read) continue
    const words = one.says.replace(/\s+/g, ' ').trim()
    const says = words.length > REPLY_SAYS_MOST ? `${words.slice(0, REPLY_SAYS_MOST - 1)}…` : words
    out.push({
      task: one.thread,
      project: '',
      what: 'replied',
      // "Fan noise · #general: mds_stores is reindexing…", only ever under `push_details`.
      title: `${one.title}${one.channel ? ` · ${one.channel}` : ''}${says ? `: ${says}` : ''}`,
      rev: String(one.repliedAt),
      thread: one.thread,
    })
  }
  return out
}

/**
 * The threads a notice is about where it is of replies alone, by its keys (`keyOf`), or null: what
 * may be cleared once every one of them is read.
 */
export function repliesIn(keys: readonly string[]): string[] | null {
  const of = keys.map((key) => key.split('\n'))
  return of.length > 0 && of.every(([, what]) => what === 'replied')
    ? of.map(([thread]) => thread ?? '')
    : null
}

/** What `repliedBetween` reads next beat: each thread's newest reply, by key. */
export function repliedWas(now: readonly RepliedNow[]): Map<string, number> {
  return new Map(now.map((one) => [one.thread, one.repliedAt]))
}

/** Everything that decides whether a notice is sent, and what it may say. */
export interface Noticing {
  now: number
  /** The limits, out of the one table every surface reads (`attentionFor`). */
  settings: AttentionSettings
  /** How many notifications went out in the last hour, for the budget. */
  sentInLastHour: number
  /** When somebody last typed in the window, or null where nothing says. */
  lastInputAt: number | null
  /** The local hour, passed in so the same inputs give the same answer. */
  localHour: number
  /** Whether a notification may name the work: `push_details`. */
  details: boolean
  /** Keys already notified, so one thing is one notification. */
  already: ReadonlySet<string>
  /**
   * The transitions this device is told about, its own choice (`tade/1`'s
   * `happenings`): a change of any other kind is not this device's news.
   * Absent where it never chose, which is every one.
   */
  wants?: ReadonlySet<string>
}

/** What one device is sent, or why nothing is. */
export type Noticed =
  { send: true; notice: Notice; keys: readonly string[] } | { send: false; why: string }

/**
 * A notification, as the machine decides it.
 *
 * Three fields, and a fourth only where it names the work: no icon path, no
 * data and no action. **Its address goes only with its name** (`opens`, roam
 * P1's `/t/<task>`): with details on and one piece of work named, a tap opens
 * that piece of work — a project and a task in something a push service keeps,
 * which is what turning details on says (`PUSH_SAYS_NOTHING`). Otherwise the
 * one address that goes is the page's root, and only as Declarative Web Push
 * requires one (`payloadOf`).
 */
export interface Notice {
  /** The heading. Always Tade's own name: never a project, never a task. */
  title: string
  /** The line under it: a status, then a count or generic subject, or a name under `push_details`. */
  body: string
  /**
   * The tag the phone replaces by.
   *
   * One tag for everything, so a phone that was away for an hour has **one**
   * notification rather than a column of them. A tag per task would be the
   * stack this exists to avoid, and would also put a task id in something the
   * push service keeps.
   */
  tag: string
  /**
   * The path a tap opens, from the page's root: the address of the one piece
   * of work the body names. Absent wherever the body names none.
   */
  opens?: string
  /**
   * The Inbox kind it is about (`NOTICE_CATEGORIES`), which a native app maps
   * to the actions a notification offers. Tade's own word, like the body's,
   * so it goes whatever `push_details` says. Absent from what a browser is
   * sent, which has no use for it.
   */
  category?: NoticeCategory
  /**
   * The named work's revision (`TaskNow.rev`): what an action from the
   * notification echoes as `was`. Only beside `opens`, which is only with
   * `push_details` on — a revision with no task is nothing to act on.
   */
  rev?: string
  /**
   * The thread the named work belongs to, as a thread key (`task:…`, `topic:…`,
   * `finding:…`, `run:…`). Only beside a named piece of work, under
   * `push_details`; absent for a generic or coalesced notice.
   */
  thread?: string
  /**
   * The one Inbox item it names (`Waiting.key`), under `push_details` alone:
   * what a native app's alert says in the item's own words and answers.
   */
  about?: string
}

/** The one tag, and the one title. Tade's own words, and not configurable. */
export const NOTICE_TAG = 'tade'
export const NOTICE_TITLE = 'Tade'

/**
 * What a notification is about, as an Inbox kind — or `done` and `replied`,
 * which wait on nobody: a reply has its own, so a native app offers Reply on
 * it (Tade Mobile's `tade.thread`) and Open on finished work.
 */
export type NoticeCategory = WaitingKind | 'done' | 'replied'

/** The status words a notification leads with, including a due reminder and an unreadable fallback. */
export type NoticeStatusKind = NoticeCategory | 'reminder' | 'unknown'

/**
 * The one table of status words for every notification surface. `blocked` is
 * a stop with work undone; `stuck` and `red` are failures. A reminder keeps
 * its `held` category for older devices, but has its own status word.
 */
export const NOTICE_STATUS: Readonly<Record<NoticeStatusKind, string>> = {
  done: 'Finished',
  approval: 'Approve',
  asked: 'Question',
  document: 'Decide',
  blocked: 'Stopped',
  stuck: 'Failed',
  red: 'Failed',
  held: 'Held',
  proposal: 'Proposal',
  request: 'Request',
  guest: 'Comments',
  replied: 'Reply',
  reminder: 'Reminder',
  unknown: 'Unknown',
}

/** The status word for an item, or for a category when no item is present. */
export function noticeStatus(
  kind: string,
  key = '',
  fallback: NoticeStatusKind = 'unknown',
): string {
  const named = key.startsWith(REMINDER_KEY) ? 'reminder' : kind
  return (
    NOTICE_STATUS[named as NoticeStatusKind] ?? NOTICE_STATUS[fallback] ?? NOTICE_STATUS.unknown
  )
}

/**
 * Each transition as the Inbox kind it shows up as (`waitingItems`): an
 * approval waiting, a task blocked on you, held work, a task that failed, and
 * finished work, which has no Inbox kind because nothing waits.
 */
export const NOTICE_CATEGORIES: Readonly<Record<Happening, NoticeCategory>> = {
  wants: 'approval',
  stuck: 'blocked',
  held: 'held',
  red: 'stuck',
  done: 'done',
  // A loud finding: work proposed is a proposal, and so is one told loudly —
  // the nearest Inbox kind to "an automation brought you this".
  found: 'proposal',
  // A reply waits on nobody: its own word, so a device offers Reply into its thread.
  replied: 'replied',
}

/**
 * A notice as a device that posts its own is sent it, over `tade/1`'s `notice`
 * frame (`@tade/protocol`'s `notices.ts`, THREADS.md §7.10): the same notice a
 * push carries, with the transition it is about said by name — the category
 * is that transition's Inbox kind, one for one (`NOTICE_CATEGORIES`) — and
 * every field held to the frame's bounds, so a long title is cut rather than
 * a frame refused.
 */
export function postedOf(notice: Notice): {
  happening: Happening
  title: string
  says: string
  tag: string
  category: NoticeCategory
  opens?: string
  rev?: string
  thread?: string
} {
  const category = notice.category ?? 'done'
  // An Inbox kind no transition is named by — a question, a document, a
  // request — is somebody waiting on the person: `wants`, as `waitingBetween` says it.
  const happening =
    HAPPENINGS.find((what) => NOTICE_CATEGORIES[what] === category) ??
    (category === 'red' ? ('red' as const) : ('wants' as const))
  // A revision goes only beside the address it is of, so one whose address
  // was too long to carry goes with it.
  const opens = notice.opens !== undefined && notice.opens.length <= 260 ? notice.opens : null
  return {
    happening,
    title: notice.title.slice(0, 64),
    says: notice.body.slice(0, 300) || `[${NOTICE_STATUS.unknown}] Something happened`,
    tag: notice.tag.slice(0, 64),
    category,
    ...(opens === null ? {} : { opens }),
    ...(opens === null || notice.rev === undefined || notice.rev.length > 128
      ? {}
      : { rev: notice.rev }),
    // Its thread is what Reply answers in.
    ...(notice.thread === undefined || threadKind(notice.thread) === null
      ? {}
      : { thread: notice.thread }),
  }
}

/**
 * Whether these changes are worth one notification, and what it says.
 *
 * The order of the refusals is the order somebody debugging this asks them in,
 * and each is a sentence rather than a boolean because every one of them ends
 * up in a `warning` or in the journal: *nothing changed*, *you are at the
 * keyboard*, *quiet hours*, *a written budget*, and *every one of these has
 * already been sent*.
 */
export function noticeFor(all: readonly Change[], noticing: Noticing): Noticed {
  if (all.length === 0) return { send: false, why: 'nothing changed' }
  // **What this device chose first**: a change it did not ask about is not
  // counted, named or marked sent, as if it had not happened here.
  const wants = noticing.wants
  const changes = wants === undefined ? all : all.filter((change) => wants.has(change.what))
  if (changes.length === 0) return { send: false, why: 'not one this device asked about' }
  // **Presence first**, because it is the cheapest and the one that is true
  // most often: somebody at the keyboard can see all of this on the screen in
  // front of them.
  if (
    noticing.lastInputAt !== null &&
    noticing.now - noticing.lastInputAt <= noticing.settings.focusWindowMs
  ) {
    return { send: false, why: 'you are at the keyboard' }
  }
  if (inQuietHours(noticing.settings.quiet, noticing.localHour)) {
    return { send: false, why: 'quiet hours' }
  }
  // A written budget, read the way voice reads it: at the budget, not over it.
  // Null is no hourly limit, not a budget of nought.
  const budget = noticing.settings.budget
  if (budget !== null && noticing.sentInLastHour >= budget) {
    return { send: false, why: `hourly budget of ${budget} reached` }
  }
  // **Dedupe before the payload is built**, so a beat whose every change has
  // already been sent is silence rather than a notification saying nothing new.
  const fresh = changes.filter((change) => !noticing.already.has(keyOf(change)))
  if (fresh.length === 0) return { send: false, why: 'already sent' }
  const named = namedIn(fresh, noticing.details)
  // One notice about several threads has no one thread a Reply can name.
  const thread = named === null || fresh.length !== 1 ? undefined : threadOf(named)
  const worst = HAPPENINGS.find((what) => fresh.some((change) => change.what === what)) ?? 'done'
  // One Inbox item alone is its own kind — a question is `asked`, a document
  // `document` — so a native app offers that kind's answers; else the worst's.
  const only = fresh.length === 1 ? fresh[0]?.item : undefined
  // What a tap opens: the named task, a reply's thread, or the task an item is about — a
  // question nobody's task put and a finding open the page's root.
  const opensTask =
    named === null || named.what === 'found' || named.what === 'replied'
      ? null
      : named.item === undefined
        ? named.task
        : named.item.task
  return {
    send: true,
    notice: {
      title: NOTICE_TITLE,
      body: bodyOf(fresh, noticing.details),
      tag: NOTICE_TAG,
      category: only?.kind ?? NOTICE_CATEGORIES[worst],
      ...(opensTask === null ? {} : { opens: addressPath({ kind: 'task', task: opensTask }) }),
      // A reply is in its thread, opened at its first unread line.
      ...(named?.what === 'replied' && thread !== undefined
        ? { opens: addressPath({ kind: 'thread', key: thread }) }
        : {}),
      ...(named?.rev === undefined || named.what === 'found' || named.what === 'replied'
        ? {}
        : { rev: named.rev }),
      ...(thread === undefined ? {} : { thread }),
      ...(named?.item === undefined ? {} : { about: named.item.key }),
    },
    keys: fresh.map(keyOf),
  }
}

/**
 * The key one change is remembered by: the task and what happened to it.
 *
 * The task id is in the key and **never in a payload**: this is a value kept
 * in the window's own memory, which is the one place a task id is already
 * everywhere. Keyed by both halves, so a task that goes red, is fixed and goes
 * red again is two notifications, and a task that is blocked across twenty
 * beats is one.
 */
export function keyOf(change: Change): string {
  // A reply is news each time: keyed by when it came (`rev`), so the next one is told too.
  if (change.what === 'replied') return `${change.task}\n${change.what}\n${change.rev ?? ''}`
  return `${change.task}\n${change.what}`
}

/** The generic subject for an Inbox item, with no work name and no repeated status. */
const ITEM_SAYS: Readonly<Partial<Record<NoticeStatusKind, string>>> = {
  approval: 'An agent',
  asked: 'Someone',
  document: 'A document',
  proposal: 'A plan',
  request: 'Someone',
  guest: 'A share',
  red: 'A check',
  blocked: 'An agent',
  stuck: 'An agent',
  held: 'Queued work',
  reminder: 'A to-do',
}

/**
 * The line under the heading: its status in square brackets, then the words.
 * One kind of change is that kind's own subject; several is a count and the
 * worst of them, in `HAPPENINGS` order — which is the order somebody would
 * want them. **No name unless details are on**, and no name at all for more
 * than one: a notification that listed three task names would be the whole of
 * what is on a phone's lock screen for anybody who picked it up.
 */
function bodyOf(changes: readonly Change[], details: boolean): string {
  const worst = HAPPENINGS.find((what) => changes.some((change) => change.what === what))
  // Unreachable while `Change.what` is a `Happening`, and answered rather than
  // asserted: a notification that threw would be a beat that threw.
  if (worst === undefined) return `[${NOTICE_STATUS.unknown}] Something happened`
  const mine = changes.filter((change) => change.what === worst)
  const says = SAYS[worst]
  const others = changes.length - mine.length
  const also = others === 0 ? '' : `, and ${others} other${others === 1 ? '' : 's'}`
  const item = mine.length === 1 ? mine[0]?.item : undefined
  const category = item?.kind ?? NOTICE_CATEGORIES[worst]
  const status = noticeStatus(category, item?.key, NOTICE_CATEGORIES[worst])
  const lead = `[${status}] `
  if (mine.length === 1) {
    const one = namedIn(changes, details)
    // With details on, the name (or a reply's thread and words) is the whole
    // text after the status; with them off, only a generic subject remains.
    if (one !== null) return `${lead}${one.title}${also}`
    const subject =
      item === undefined
        ? says.one
        : (ITEM_SAYS[item.key.startsWith(REMINDER_KEY) ? 'reminder' : item.kind] ?? says.one)
    return `${lead}${subject}${also}`
  }
  return `${lead}${says.many(mine.length)}${also}`
}

/**
 * The one change a notification names, or null: details on, and one piece of
 * work of the worst kind there with a name. Its body says that name and a tap
 * opens it; nothing else ever names one.
 */
function namedIn(changes: readonly Change[], details: boolean): Change | null {
  if (!details) return null
  const worst = HAPPENINGS.find((what) => changes.some((change) => change.what === what))
  const mine = changes.filter((change) => change.what === worst)
  const one = mine[0]
  return mine.length === 1 && one !== undefined && one.title !== '' ? one : null
}

/** The thread a named change belongs to, or undefined where none can be named safely. */
function threadOf(change: Change): string | undefined {
  if (change.thread === null) return undefined
  let key = change.thread
  if (key === undefined && change.what === 'found') {
    const at = change.task.indexOf('\n')
    if (at > 0 && at < change.task.length - 1) {
      key = findingThread(change.task.slice(0, at), change.task.slice(at + 1))
    }
  }
  // A reply's `task` is its thread's key, and that is the thread.
  if (key === undefined && change.what === 'replied') key = change.task
  key ??=
    change.what === 'found' ? undefined : (topicOfAgent(change.task) ?? taskThread(change.task))
  return key !== undefined && threadKind(key) !== null ? key : undefined
}

/**
 * The page a notification opens: the root of the host this device paired on,
 * `http` only for this machine's own names, because a subscription needs a
 * secure context and every other host that has one is `https`.
 */
export function rootOf(host: string): string {
  return `${loopbackHost(hostOf(host) ?? '') ? 'http' : 'https'}://${host}/`
}

/**
 * The bytes a notification is sent as: the three fields, and — where the page
 * to open is known — the same three again as a **Declarative Web Push**
 * message (WebKit, iOS and iPadOS 18.4, Safari 18.5; the Push API's
 * declarative message).
 *
 * Declarative because it is drawn by the phone **without the worker**: a
 * worker iOS evicted, or whose script failed to start, still shows Tade's
 * sentence rather than nothing, and on an always-on machine that is the
 * difference between a notification and a subscription quietly going cold.
 * Not `mutable`, so the worker is not woken for it at all on a phone that
 * understands it — there is nothing a worker would add.
 *
 * **The three fields stay at the top as well**, which is the whole of the
 * compatibility: Chrome, Firefox and Safari before 18.4 hand the message to the
 * worker as data, and a message a phone cannot read as declarative is handed
 * to the worker too (the specification's fallback), where `sw.js` reads the
 * top three as it always did. `navigate` is required, and is the root, or the
 * one piece of work's address where details named it: what a notification says
 * is `PUSH_SAYS_NOTHING`'s.
 */
export function payloadOf(notice: Notice, opens: string | null): Record<string, unknown> {
  const plain = { title: notice.title, body: notice.body, tag: notice.tag }
  // The work's own address, where the notice names it: `sw.js` reads `open`.
  const top = notice.opens === undefined ? plain : { ...plain, open: notice.opens }
  if (opens === null) return top
  const navigate =
    notice.opens === undefined ? opens : `${opens.replace(/\/+$/, '')}${notice.opens}`
  return { ...top, web_push: 8030, notification: { ...plain, navigate, silent: false } }
}
