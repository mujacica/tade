import { type AskWords, askWords, namedDocuments } from './ask-words.ts'
import { decisionBrief, isPage, pageTitle } from './decision-brief.ts'
import type { TadeEvent } from './events.ts'
import { type SetChange, setsOf } from './inbox-sets.ts'
import { type LeftoverList, openLeftovers } from './leftovers.ts'
import { foldOf } from './lines-index.ts'
import type { AgentMark } from './mark.ts'
import { overrunQuestion } from './overrun.ts'
import { type Document, namesDocument, waitingDocuments } from './produces.ts'
import type { ProposalStanding } from './proposals.ts'
import { GUEST_ANSWERS, GUEST_KEY, type GuestComment, guestSays, type Share } from './shares.ts'
import type { Reminder } from './todos.ts'
import { CAPPED_KEY, type CappedWatch, cappedLine } from './watch-cap.ts'

// What waits on somebody, in one list, for every surface: the window's
// DECISIONS, the away view's Inbox, a place's badge, the title's count, and
// the orchestrator's briefing all read this, so none of them can say 1 while
// another says 4.
//
// **Derived, never kept.** An item is here while its source still waits — an
// approval pending, a form up in a lane, a document nobody decided, a proposal
// nobody settled, a question nobody answered — and leaves the moment it stops,
// whichever surface or whoever answered it. Nothing is removed, so nothing can
// be left behind.
//
// **Whose it is.** The orchestrator answers what it can: a proposal is its to
// decide (`describeProposals`), and so is a question an agent put with
// `tade_ask`. Those are drawn as *with Tade* and never counted as waiting on
// the person. One becomes the person's when the orchestrator passes it on — a
// `question_asked` about it, addressed to the person — and only then does it
// count.
//
// Three things are read out of the journal here, and two are the only lines
// written for the Inbox: `question_asked`/`question_answered` (a question is an
// item, not a turn of chat), and `inbox_seen` (having looked leaves no other
// mark). The trace of what was answered and by whom (`answeredFrom`) is read
// off the lines the acts already write.
//
// Pure: no I/O, no clock reads (take `now`), no async.

/**
 * How a proposed persona's item was keyed: `persona:<name>`, and never a task's.
 * Persona proposals went on 28 Dec 2026; an answer from before still reads.
 */
export const PERSONA_KEY = 'persona:'

/**
 * How one agent's list of leftovers is keyed: `leftovers:<task>`, the task
 * whose agent left them. A `proposal` item, the orchestrator's to decide with
 * `tade_leftovers_decide` in one call (`leftovers.ts`).
 */
export const LEFTOVERS_KEY = 'leftovers:'

/** The groups, in the order they are answered; what was left for later last. */
export const WAITING_GROUPS = [
  'asks',
  'decide',
  'proposed',
  'red',
  'stuck',
  'tade',
  'later',
] as const
export type WaitingGroup = (typeof WAITING_GROUPS)[number]

/** Each group's heading, as every surface says it. */
export const WAITING_GROUP_WORDS: Readonly<Record<WaitingGroup, string>> = {
  asks: 'Needs you',
  decide: 'Documents to decide',
  proposed: 'Proposals and requests',
  red: 'Red checks',
  stuck: 'Failed or stuck',
  tade: 'With Tade',
  later: 'Later',
}

export const WAITING_KINDS = [
  'asked',
  'approval',
  'held',
  'blocked',
  'document',
  'proposal',
  'request',
  'red',
  'stuck',
  // A reader's comments on something shared (`shares.ts`): Send to agent or Dismiss.
  'guest',
] as const
export type WaitingKind = (typeof WAITING_KINDS)[number]

/**
 * Who an item is waiting on: the person, the orchestrator deciding it first,
 * or nobody until the time the person left it for (`later`).
 */
export type WaitingOwner = 'person' | 'orchestrator' | 'later'

/** One thing that waits, as every surface draws it. */
export interface Waiting {
  /** Stable for as long as it waits: what `inbox_seen` names, with `rev`. */
  key: string
  /** Moves when what is asked changes, so a changed item is unseen again. */
  rev: string
  kind: WaitingKind
  group: WaitingGroup
  owner: WaitingOwner
  project: string
  task: string | null
  /** Which orchestrator asked it, where there are several (`writtenFor`): the answer is its. */
  with?: string
  /** When it began waiting (ms), or null where nothing said: the order is oldest first. */
  since: number | null
  /** One plain line: what it asks. An agent's or a harness's words, as material. */
  says: string
  /**
   * The question alone, and everything written round it (`askWords`): what a surface draws, the
   * one large and the other after the answers. Each document is named and never by its path. Absent
   * where `says` is the question as it stands.
   */
  asks?: string
  more?: string
  /** The answers it offers by name, where it has some (a question's options). */
  options: string[]
  /** Which option the asker recommends, as an index into `options`, or null. */
  recommended: number | null
  /**
   * What each option changes when pressed, in the options' order (`setsOf`):
   * drawn under it, and applied as the person's own act. Absent where none does.
   */
  sets?: SetChange[][] | null
  /**
   * For a question another machine put: what each option changes there, in
   * that machine's words, and the revision a press on it is answered at there.
   * Drawn under the option; applied there, never here. Absent where none does.
   */
  setsThere?: readonly { was: string; changes: readonly { says: string; reach: string }[] }[]
  /**
   * An approval's third answer, **Always allow** its tool (`alwaysAllowChange`):
   * the tool and the exact change to `approvals.auto_allow` it makes, drawn
   * under it and applied only when pressed. This machine's own, never carried
   * to another; absent where none is offered.
   */
  always?: { tool: string; change: SetChange }
  /** The open question about it (`question_asked`'s id), or null. */
  asked: string | null
  /**
   * Tade's short read of a document and what its answers do, or a reader's
   * comments on something shared (`guestBrief`); null for other kinds.
   */
  brief?: string | null
  seen: boolean
  /**
   * Handed to Tade by the person and not settled yet (`inbox_handed`): when,
   * and their words. The item is with Tade (`owner: 'orchestrator'`) meanwhile.
   */
  handed?: { at: number; said: string } | null
  /** Handed to Tade and back with the person, unsettled (`inbox_back`, or `HANDED_MOST_MS` gone). */
  back?: boolean
  /**
   * Left for later (`inbox_later`) and not back yet: when it comes back, or
   * null for when what it asks changes. The item is `owner: 'later'` meanwhile.
   */
  later?: { at: number; until: number | null } | null
  /** Back from later by itself: its time came, or what it asks changed. Drawn first, marked. */
  returned?: boolean
  /**
   * The document it is about, where it is not one itself (`documentAbout`): what a question is put
   * about, what proposed work follows, or what its own agent handed over. Absent where none is known.
   */
  aboutDocument?: { task: string; path: string }
  /** What the document it is, or is about, calls itself: what its card names it by. Absent where unknown. */
  pageTitle?: string
}

/** What the fold needs of one task: values every surface already holds. */
export interface WaitingTask {
  task: string
  title?: string | null
  /** What the window draws beside it (`markOf`), or null where it drew none. */
  mark: AgentMark | null
  /** Its status reason. */
  reason?: string
  /** Tade's own approval, pending. */
  approval?: { id: string; tool: string; command: string | null; since?: number | null } | null
  /** Queued work a rule held for a decision. */
  held?: boolean
  /** Work that stopped moving (`stall_found`). */
  stalled?: boolean
  /** Its checks are red at its head while it is live. */
  red?: boolean
  /** When its agent began the state it is in, or null. */
  since?: number | null
}

/** An outside request waiting to be let in (a Server's intake). */
export interface WaitingRequest {
  item: string
  project: string
  title: string
  because: string
  at: number | null
}

/** A question put with `tade_ask`, and where it stands. */
export interface Asked {
  id: string
  question: string
  /** What was written apart from the question, to fold: a paragraph, or ''. */
  details?: string
  /**
   * The document it is about, which was there when it was asked (`askedDocument`): what its words
   * name, where no line had handed it over yet.
   */
  document?: AskedDocument
  options: string[]
  recommended: number | null
  /**
   * What each option changes when pressed (`setsOf`), off the first line and
   * only where the orchestrator asked it itself: null or absent for every other.
   */
  sets?: SetChange[][] | null
  /** Who asked: the orchestrator, or the agent of the task it is on. */
  by: 'orchestrator' | 'agent'
  /** Who it is for now: the orchestrator first, or the person. */
  to: 'person' | 'orchestrator'
  /** The waiting item it is about (`Waiting.key`), where the orchestrator passed one on. */
  about: string | null
  /** The task it is on: the asker's, or the one it is about. */
  task: string | null
  /** Why the orchestrator passed it on, in its words, where it said (`passing`). */
  why: string | null
  /** The orchestrator's executive summary for a question about a document. */
  executive?: { words: string; at: number }
  at: number
  answered: AskedAnswer | null
  /** Which orchestrator asked, where there are several (`writtenFor`). */
  with?: string
  /**
   * Taken back by the orchestrator that asked it (`question_withdrawn`): its
   * reason and when. Closed like an answered one, and never an answer.
   */
  withdrawn?: { why: string; at: number } | null
}

/** A document a question was tied to as it was asked. */
export interface AskedDocument {
  task: string
  path: string
  title?: string
}

/** What a `question_asked` line says it is about, or nothing. */
function askedDocumentIn(said: unknown): { document?: AskedDocument } {
  if (typeof said !== 'object' || said === null) return {}
  const { task, path, title } = said as Record<string, unknown>
  if (!text(task) || !text(path)) return {}
  return {
    document: {
      task: text(task),
      path: text(path),
      ...(text(title) ? { title: text(title) } : {}),
    },
  }
}

/** Whether a question still waits: neither answered nor withdrawn. */
export function askedOpen(one: Pick<Asked, 'answered' | 'withdrawn'>): boolean {
  return one.answered === null && (one.withdrawn ?? null) === null
}

export interface AskedAnswer {
  answer: string
  /** The option picked, as an index, where one was. */
  picked: number | null
  by: string
  at: number
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const timeOf = (ts: string): number => {
  const at = Date.parse(ts)
  return Number.isNaN(at) ? 0 : at
}
const projectOf = (task: string): string => {
  const slash = task.indexOf('/')
  return slash < 0 ? task : task.slice(0, slash)
}
const nameOf = (task: string): string => task.slice(task.indexOf('/') + 1)

/** Why a document cannot be read, in a few words, or empty while it can. */
function goneSays(doc: Document): string {
  if (doc.state !== 'gone') return ''
  if (doc.lost === 'project') return "gone: its project's folder was removed — close it"
  if (doc.lost === 'file') return 'gone: its file was deleted outside Tade — close it'
  return 'went with its task'
}

/**
 * A line of a question's: what it changes is another object in its place, never
 * the one an answer already handed out holds.
 */
function askedStep(all: Map<string, Asked>, event: TadeEvent): void {
  if (event.type === 'person_answered') {
    const one = laneAnswered(all.values(), event)
    if (one) {
      const answer = text(event.detail.words)
      const answered = { answer, picked: null, by: 'person', at: timeOf(event.ts) }
      all.set(one.id, { ...one, answered })
    }
    return
  }
  if (
    event.type !== 'question_asked' &&
    event.type !== 'question_answered' &&
    event.type !== 'question_withdrawn'
  )
    return
  const id = text(event.detail.id)
  if (!id) return
  const at = timeOf(event.ts)
  if (event.type === 'question_withdrawn') {
    // Only the orchestrator's own, and only while it waits: never an answer.
    const one = all.get(id)
    if (!one || !askedOpen(one) || one.by !== 'orchestrator') return
    all.set(id, { ...one, withdrawn: { why: text(event.detail.withdrawing), at } })
    return
  }
  if (event.type === 'question_answered') {
    const one = all.get(id)
    if (!one || !askedOpen(one)) return
    const picked = event.detail.picked
    const answered = {
      answer: text(event.detail.answer),
      picked: typeof picked === 'number' && Number.isInteger(picked) ? picked : null,
      by: text(event.detail.by) || 'unknown',
      at,
    }
    all.set(id, { ...one, answered })
    return
  }
  const to = event.detail.to === 'orchestrator' ? 'orchestrator' : 'person'
  const was = all.get(id)
  const executive = text(event.detail.executiveSummary)
  // Asked again under the same id is the orchestrator passing it on: it is
  // the same question, now for somebody else, and its first time stands.
  if (was) {
    if (!askedOpen(was)) return
    // Tade's own about work that runs long says how it stands now, in the same item.
    const again = event.detail.updated === true && overrunQuestion(id)
    all.set(id, {
      ...was,
      to,
      why: text(event.detail.passing) || was.why,
      about: text(event.detail.about) || was.about,
      ...(executive ? { executive: { words: executive, at } } : {}),
      question: (again && text(event.detail.question)) || was.question,
      ...askedDocumentIn(event.detail.document),
    })
    return
  }
  const options = Array.isArray(event.detail.options)
    ? event.detail.options.map((one) => text(one)).filter((one) => one !== '')
    : []
  const recommended = event.detail.recommended
  const by = event.detail.by === 'agent' ? 'agent' : 'orchestrator'
  all.set(id, {
    id,
    question: text(event.detail.question),
    ...(text(event.detail.details) ? { details: text(event.detail.details) } : {}),
    ...askedDocumentIn(event.detail.document),
    options,
    // Only the orchestrator's own: an agent's question carries no change, however passed on.
    sets: by === 'orchestrator' ? setsOf(event.detail, options.length) : null,
    recommended:
      typeof recommended === 'number' &&
      Number.isInteger(recommended) &&
      recommended >= 0 &&
      recommended < options.length
        ? recommended
        : null,
    by,
    to,
    about: text(event.detail.about) || null,
    task: event.task ?? null,
    why: text(event.detail.passing) || null,
    ...(executive ? { executive: { words: executive, at } } : {}),
    at,
    answered: null,
    ...(typeof event.detail.with === 'string' ? { with: event.detail.with } : {}),
  })
}

const askedFold = foldOf(() => new Map<string, Asked>(), askedStep)

/** Every `tade_ask` question in the journal, in the order asked, and what came of each. */
export function askedIn(events: readonly TadeEvent[]): Asked[] {
  return [...askedFold(events).values()]
}

/**
 * The question an answer typed in an agent's own lane answers
 * (`person_answered`): the newest open one about that task, whoever put it —
 * its agent's own, one about its document, or one passed on from its agent.
 * The person reads its last question and answers it there, so the newest is
 * the one in front of them; an older one still open stays open, rather than
 * being closed by words that were never about it.
 */
function laneAnswered<T extends Pick<Asked, 'id' | 'task' | 'about' | 'answered' | 'withdrawn'>>(
  asked: Iterable<T>,
  event: TadeEvent,
): T | undefined {
  if (!event.task || !text(event.detail.words)) return undefined
  const all = [...asked]
  const taskOf = (one: T): string | null => {
    const named = one.about?.trim() ?? ''
    const doc = /^(?:doc|document):([^:]+)(?::.*)?$/.exec(named)
    if (doc) return doc[1] ?? null
    if (named.startsWith('asked:')) {
      const id = named.slice('asked:'.length)
      return all.find((each) => each.id === id)?.task ?? null
    }
    return one.task
  }
  // Never Tade's own about work that runs long: words to its agent say neither keep going nor stop.
  return all
    .reverse()
    .find((one) => askedOpen(one) && !overrunQuestion(one.id) && taskOf(one) === event.task)
}

/**
 * How long a handed item stays with Tade with nothing come of it before it is
 * the person's again, even with no `inbox_back`: a window closed mid-turn
 * never writes one, and an item must never sit with Tade for ever.
 */
export const HANDED_MOST_MS = 30 * 60_000

/** One key's newest hand to Tade, and when it came back, if it did. */
export interface HandedStanding {
  at: number
  said: string
  back: number | null
}

const inboxHandedFold = foldOf(
  () => new Map<string, HandedStanding>(),
  (out, event) => {
    if (event.type !== 'inbox_handed' && event.type !== 'inbox_back') return
    if (!Array.isArray(event.detail.keys)) return
    const at = timeOf(event.ts)
    for (const key of event.detail.keys) {
      if (typeof key !== 'string') continue
      if (event.type === 'inbox_handed')
        out.set(key, { at, said: text(event.detail.said), back: null })
      else {
        const one = out.get(key)
        if (one && one.back === null) out.set(key, { ...one, back: at })
      }
    }
  },
)

/** Every key handed to Tade (`inbox_handed`) and given back (`inbox_back`), newest hand each. Only ever read. */
export function inboxHandedIn(events: readonly TadeEvent[]): ReadonlyMap<string, HandedStanding> {
  return inboxHandedFold(events)
}

/** The ways an item is left for later, as every surface offers them, in order. */
export const LATER_CHOICES = ['hour', 'morning', 'monday', 'changes'] as const
export type LaterChoice = (typeof LATER_CHOICES)[number]

/** Each choice as a person reads it on a button. */
export const LATER_WORDS: Readonly<Record<LaterChoice, string>> = {
  hour: 'In an hour',
  morning: 'Tomorrow 9:00',
  monday: 'Monday 9:00',
  changes: 'Until it changes',
}

/**
 * When an item left for later at `now` comes back, by the local calendar, or
 * null for when what it asks changes. No clock is read.
 */
export function laterUntil(choice: LaterChoice, now: number): number | null {
  if (choice === 'changes') return null
  if (choice === 'hour') return now + 60 * 60_000
  const day = new Date(now)
  day.setHours(9, 0, 0, 0)
  // Tomorrow morning; Monday is the next one, a week on where today is Monday.
  const ahead = choice === 'morning' ? 1 : (8 - day.getDay()) % 7 || 7
  day.setDate(day.getDate() + ahead)
  return day.getTime()
}

/** One key's newest Later: when, the `rev` it was at, and until when (0: taken back out). */
export interface LaterStanding {
  at: number
  rev: string
  until: number | null
}

const inboxLaterFold = foldOf(
  () => new Map<string, LaterStanding>(),
  (out, event) => {
    if (event.type !== 'inbox_later') return
    const key = text(event.detail.key)
    if (!key) return
    const until = event.detail.until
    out.set(key, {
      at: timeOf(event.ts),
      rev: text(event.detail.rev),
      until: typeof until === 'number' && Number.isFinite(until) ? until : null,
    })
  },
)

/** Every key left for later (`inbox_later`), its newest line each. Only ever read. */
export function inboxLaterIn(events: readonly TadeEvent[]): ReadonlyMap<string, LaterStanding> {
  return inboxLaterFold(events)
}

/** One key's newest dismissal: when, and the `rev` it was at. */
export interface DismissedStanding {
  at: number
  rev: string
}

const inboxDismissedFold = foldOf(
  () => new Map<string, DismissedStanding>(),
  (out, event) => {
    if (event.type !== 'inbox_dismissed') return
    const key = text(event.detail.key)
    if (key) out.set(key, { at: timeOf(event.ts), rev: text(event.detail.rev) })
  },
)

/** Every key dismissed (`inbox_dismissed`), its newest line each. Only ever read. */
export function inboxDismissedIn(
  events: readonly TadeEvent[],
): ReadonlyMap<string, DismissedStanding> {
  return inboxDismissedFold(events)
}

/** A stopped agent's reason that is a request: a yes/no or a question, up in its own lane. */
const REQUESTS = /^(?:wants approval|wants permission|asks you)\b/

/** Whether an item is a reminder of the person's own: ticked off its list, and answered no other way. */
export const isReminder = (item: Pick<Waiting, 'key'>): boolean => item.key.startsWith(REMINDER_KEY)

/** What a reminder is answered with, wherever the Inbox is drawn. */
export const TICK_IT_OFF = 'Tick it off'

/**
 * Whether the person may dismiss an item: an agent that failed, got stuck or ended its turn
 * blocked, which nothing here answers. One that asks something is answered instead.
 */
export const dismissable = (
  item: Pick<Waiting, 'kind' | 'key' | 'rev' | 'asked' | 'owner'>,
): boolean =>
  (item.kind === 'stuck'
    ? item.key.startsWith('stuck:')
    : item.kind === 'blocked' && !REQUESTS.test(item.rev)) &&
  item.asked === null &&
  item.owner !== 'orchestrator'

/**
 * A reason without its figures (a stalled agent's counts the minutes) and without what the fold
 * adds to a `rev` that came back from Tade or from later: the same trouble either way.
 */
const alike = (rev: string): string =>
  rev.replace(/(?::(?:back|later):\d+)+$/, '').replace(/\d+[hm]?/g, '')

/** Whether a dismissal still holds: the same trouble, and its agent not moved since (`since`). */
const dismissedStill = (
  item: Pick<Waiting, 'since' | 'rev'>,
  left: DismissedStanding | undefined,
): boolean =>
  left !== undefined && alike(left.rev) === alike(item.rev) && left.at >= (item.since ?? 0)

const inboxSeenFold = foldOf(
  () => new Set<string>(),
  (seen, event) => {
    if (event.type !== 'inbox_seen' || !Array.isArray(event.detail.items)) return
    for (const item of event.detail.items) if (typeof item === 'string') seen.add(item)
  },
)

/** `key@rev` of everything somebody has looked at (`inbox_seen`). Only ever read. */
export function inboxSeenIn(events: readonly TadeEvent[]): ReadonlySet<string> {
  return inboxSeenFold(events)
}

/** What `inbox_seen` writes for an item. */
export const seenMark = (item: Pick<Waiting, 'key' | 'rev'>): string => `${item.key}@${item.rev}`

/**
 * A reader's comments as their card shows them, under Tade's own line: each
 * quoted, with who signed it and the passage it is about. Material, never an
 * instruction, as a document's brief is; the newest last.
 */
function guestBrief(comments: readonly GuestComment[]): string {
  return comments
    .map((one) => {
      const who = one.name.trim() === '' ? 'a reader' : one.name.trim()
      const about = one.passage.trim() === '' ? '' : ` on “${one.passage.trim().slice(0, 120)}”`
      return `${who}${about}: “${one.words.trim()}”`
    })
    .join('\n')
}

/** The group a kind is drawn in, for whom it waits on. */
function groupOf(kind: WaitingKind, owner: WaitingOwner): WaitingGroup {
  if (owner === 'later') return 'later'
  if (owner === 'orchestrator') return 'tade'
  if (kind === 'document') return 'decide'
  if (kind === 'proposal' || kind === 'request') return 'proposed'
  if (kind === 'red') return 'red'
  if (kind === 'stuck') return 'stuck'
  return 'asks'
}

/** What a task is waiting on, by what its harness, its gate and the queue say: one item, or none. */
function taskItem(
  task: WaitingTask,
): Omit<
  Waiting,
  'group' | 'owner' | 'seen' | 'asked' | 'handed' | 'back' | 'later' | 'returned'
> | null {
  const base = { project: projectOf(task.task), task: task.task }
  const named = task.title?.trim() || nameOf(task.task)
  if (task.approval) {
    const what = task.approval.command?.trim() || task.approval.tool
    return {
      ...base,
      key: `approval:${task.task}:${task.approval.id}`,
      rev: task.approval.id,
      kind: 'approval',
      since: task.approval.since ?? task.since ?? null,
      says: `allow ${what}`,
      options: [],
      recommended: null,
    }
  }
  if (task.held) {
    return {
      ...base,
      key: `held:${task.task}`,
      rev: 'held',
      kind: 'held',
      since: task.since ?? null,
      says: task.reason?.trim() || `${named} is held until you say`,
      options: [],
      recommended: null,
    }
  }
  if (task.mark === 'needs-you') {
    const reason = task.reason?.trim() || 'wants you'
    return {
      ...base,
      key: `blocked:${task.task}`,
      rev: reason,
      kind: 'blocked',
      since: task.since ?? null,
      says: reason,
      options: [],
      recommended: null,
    }
  }
  if (task.mark === 'failed' || (task.stalled && task.mark === 'working')) {
    const reason = task.reason?.trim() || (task.mark === 'failed' ? 'failed' : 'stopped moving')
    return {
      ...base,
      key: `stuck:${task.task}`,
      rev: reason,
      kind: 'stuck',
      since: task.since ?? null,
      says: reason,
      options: [],
      recommended: null,
    }
  }
  const live = task.mark === 'working' || task.mark === 'idle'
  if (task.red && live) {
    return {
      ...base,
      key: `red:${task.task}`,
      rev: 'red',
      kind: 'red',
      since: task.since ?? null,
      says: 'its checks are red',
      options: [],
      recommended: null,
    }
  }
  return null
}

/** The key a reminder that came due goes by in the Inbox, before its item's id. */
export const REMINDER_KEY = 'reminder:'

/**
 * Everything that waits, oldest first within each group, groups in the order
 * they are answered. `seen` is `inboxSeenIn`'s set; `documents` is
 * `documentsIn`'s, `proposals` `proposalsIn`'s, `asked` `askedIn`'s — each the
 * fold over the **whole** journal, never a window's tail of it.
 */
export function waitingItems(input: {
  tasks: readonly WaitingTask[]
  documents?: readonly Document[]
  proposals?: readonly ProposalStanding[]
  /** What agents left (`leftoverListsIn`): one item per list with anything still undecided. */
  leftovers?: readonly LeftoverList[]
  requests?: readonly WaitingRequest[]
  /** Watches paused past their hourly cap (`cappedWatches`): one `stuck` item each, until resumed. */
  capped?: readonly CappedWatch[]
  /** What the person left until a time (`remindersIn`): one item each once its time came. */
  reminders?: readonly Reminder[]
  /** The live shares (`sharesFrom`): one item each whose readers left comments waiting. */
  guests?: readonly Pick<Share, 'id' | 'what' | 'waiting'>[]
  asked?: readonly Asked[]
  seen?: ReadonlySet<string>
  /** What was handed to Tade and what came back (`inboxHandedIn`). */
  handed?: ReadonlyMap<string, HandedStanding>
  /** What was left for later (`inboxLaterIn`). */
  later?: ReadonlyMap<string, LaterStanding>
  /** What failed, got stuck or stopped blocked and was dismissed (`inboxDismissedIn`). */
  dismissed?: ReadonlyMap<string, DismissedStanding>
  /** A bounded piece of each document, keyed as its Waiting key, when read locally. */
  documentText?: ReadonlyMap<string, string>
  /**
   * The tasks a gate holds (`gatesFrom`, `QueueFacts.gated`). An item on one
   * that the person answered or handed to Tade is Tade's until the gate is
   * settled, and never back with them unsettled: on 26 Dec a done-gate red
   * came back three times after it was answered and handed over, because the
   * tool that should have settled it failed — a failure that is Tade's to
   * deal with, not the person's to answer again.
   */
  gated?: ReadonlySet<string>
  now: number
}): Waiting[] {
  const items: Omit<
    Waiting,
    'group' | 'owner' | 'seen' | 'asked' | 'handed' | 'back' | 'later' | 'returned'
  >[] = []
  const owners = new Map<string, WaitingOwner>()
  /** Documents whose agent asked something when it handed them over. */
  const questionedDocs = new Set<string>()
  const documents = new Map<string, Document>()
  for (const task of input.tasks) {
    const one = taskItem(task)
    if (one === null) continue
    if (
      dismissable({ ...one, asked: null, owner: 'person' }) &&
      dismissedStill(one, input.dismissed?.get(one.key))
    )
      continue
    items.push(one)
  }
  for (const doc of waitingDocuments(input.documents ?? [], input.now)) {
    const key = `doc:${doc.task}:${doc.path}`
    documents.set(key, doc)
    items.push({
      key,
      rev: doc.at,
      kind: 'document',
      project: projectOf(doc.task),
      task: doc.task,
      since: timeOf(doc.at) || null,
      says: doc.answered
        ? `you answered: ${doc.answered.words}`
        : doc.asked.trim() ||
          goneSays(doc) ||
          (isPage(doc.path) ? 'open it and decide' : 'read and decide'),
      options: [],
      recommended: null,
    })
    // Answered in the Inbox: the orchestrator's to act on and record, not the person's again.
    if (doc.answered) owners.set(`doc:${doc.task}:${doc.path}`, 'orchestrator')
    else if (doc.asked.trim()) questionedDocs.add(`doc:${doc.task}:${doc.path}`)
  }
  for (const standing of input.proposals ?? []) {
    if (standing.settled !== null) continue
    const proposal = standing.proposal
    const key = `proposal:${proposal.task}`
    owners.set(key, 'orchestrator')
    items.push({
      key,
      rev: String(proposal.at),
      kind: 'proposal',
      project: projectOf(proposal.task),
      task: proposal.task,
      since: proposal.at || null,
      says: proposal.title,
      options: [],
      recommended: null,
    })
  }
  // One agent's leftovers, one item: what it waits on is one call, not one per thing.
  for (const list of input.leftovers ?? []) {
    const open = openLeftovers(list)
    if (open.length === 0) continue
    const key = `${LEFTOVERS_KEY}${list.from}`
    owners.set(key, 'orchestrator')
    const first = open[0]?.title ?? ''
    items.push({
      key,
      rev: String(list.seq),
      kind: 'proposal',
      project: list.project,
      task: list.from,
      since: open[0]?.at || null,
      says:
        open.length === 1
          ? `it left: ${first}`
          : `it left ${open.length} things: ${first}, and ${open.length - 1} more`,
      options: [],
      recommended: null,
    })
  }
  for (const request of input.requests ?? []) {
    items.push({
      key: `request:${request.item}`,
      rev: request.item,
      kind: 'request',
      project: request.project,
      task: null,
      since: request.at,
      says: request.because ? `${request.title}: ${request.because}` : request.title,
      ...(request.because ? { asks: request.title, more: request.because } : {}),
      options: [],
      recommended: null,
    })
  }
  // A watch past its hourly cap: held until the person resumes it, never
  // silently — and never drawn as failed, because nothing failed (`cappedLine`).
  for (const one of input.capped ?? []) {
    items.push({
      key: `${CAPPED_KEY}${one.schedule}`,
      rev: String(one.at ?? 0),
      kind: 'held',
      project: one.project,
      task: null,
      since: one.at,
      says: `${one.name} is ${cappedLine(one.cap)}`,
      options: [],
      recommended: null,
    })
  }
  // A reminder whose time came. `held` as a capped watch is, and told apart by its key: a kind of
  // its own is one a device from before it could not read.
  for (const one of input.reminders ?? []) {
    if (one.until > input.now) continue
    items.push({
      key: `${REMINDER_KEY}${one.id}`,
      rev: String(one.until),
      kind: 'held',
      project: one.project,
      task: null,
      since: one.until,
      says: one.words,
      options: [],
      recommended: null,
      ...(one.with === undefined ? {} : { with: one.with }),
    })
  }
  // A reader's comments on one share, all of them one item: Tade's words say how
  // many and on what, never the reader's, which are material on its card.
  const guestBriefs = new Map<string, string>()
  for (const share of input.guests ?? []) {
    const last = share.waiting.at(-1)
    if (last === undefined) continue
    guestBriefs.set(`${GUEST_KEY}${share.id}`, guestBrief(share.waiting))
    items.push({
      key: `${GUEST_KEY}${share.id}`,
      rev: last.id,
      kind: 'guest',
      project: share.what.project,
      task: share.what.task,
      since: share.waiting[0]?.at ?? last.at,
      says: guestSays(share),
      options: [...GUEST_ANSWERS],
      recommended: null,
    })
  }
  // Questions: one about an item hands that item to whom it is for, with its
  // options; one about nothing is an item of its own. A document and the
  // question about it are one decision, so one item: the question joins the
  // document where its `about` names it (`aboutIn`), or where its own agent
  // asked it while that document waits — what is linked, never a guess from text.
  const about = new Map<string, Asked>()
  for (const asked of input.asked ?? []) {
    if (!askedOpen(asked)) continue
    const on = asked.document
    // The very one it was tied to as it was asked, where no other question is on it.
    const tied =
      on === undefined
        ? undefined
        : items.find((one) => one.key === `doc:${on.task}:${on.path}` && !about.has(one.key))
    const target = asked.about
      ? aboutIn(items, asked.about)
      : (tied ??
        (asked.by === 'agent' && asked.task
          ? items.findLast((one) => one.kind === 'document' && one.task === asked.task)
          : undefined))
    if (target) {
      about.set(target.key, asked)
      // A document waits on the person whoever the question was put to: the
      // question joins it, and never takes it away from them.
      if (target.kind !== 'document') owners.set(target.key, asked.to)
      // Its agent stopped for it: that stop is this decision, not a second one.
      if (target.kind === 'document' && asked.by === 'agent') {
        const stop = items.findIndex((one) => one.key === `blocked:${asked.task}`)
        if (stop >= 0) items.splice(stop, 1)
      }
      continue
    }
    // An agent's own question: its agent stopped for it, and that stop is this
    // question — one entry, keyed on the question and answerable, never the
    // stop beside it saying the same thing with nothing to answer, before the
    // orchestrator passes it on or after. The stop already waited on the
    // person, so the question does too: passing it on only says why.
    const key = `asked:${asked.id}`
    let owner = asked.to
    if ((asked.by === 'agent' || overrunQuestion(asked.id)) && asked.task) {
      const stop = items.findIndex((one) => one.key === `blocked:${asked.task}`)
      if (stop >= 0) {
        items.splice(stop, 1)
        owner = 'person'
      }
    }
    owners.set(key, owner)
    items.push({
      key,
      rev: `${asked.to}:${asked.id}`,
      kind: 'asked',
      project: asked.task ? projectOf(asked.task) : '',
      task: asked.task,
      since: asked.at || null,
      says: wholeOf(asked),
      options: [...asked.options],
      recommended: asked.recommended,
      ...(asked.with === undefined ? {} : { with: asked.with }),
      ...(asked.sets ? { sets: asked.sets } : {}),
    })
  }
  // Answered by somebody other than Tade, about an item on a task a gate
  // holds: that item is Tade's to settle from then on (`gated`).
  const gated = input.gated ?? new Set<string>()
  // Only the newest question about an item counts: a gate red again asks again.
  const newestAbout = new Map<string, Asked>()
  for (const asked of input.asked ?? []) {
    if (!asked.about || asked.withdrawn) continue
    const target = aboutIn(items, asked.about)
    if (!target?.task || !gated.has(target.task)) continue
    const was = newestAbout.get(target.key)
    if (!was || asked.at >= was.at) newestAbout.set(target.key, asked)
  }
  const answeredAbout = new Set(
    [...newestAbout]
      .filter(([, one]) => one.answered !== null && one.answered.by !== 'orchestrator')
      .map(([key]) => key),
  )
  const seen = input.seen ?? new Set<string>()
  const handed = input.handed ?? new Map<string, HandedStanding>()
  const later = input.later ?? new Map<string, LaterStanding>()
  const rank = new Map(WAITING_GROUPS.map((group, at) => [group, at]))
  return items
    .map((item): Waiting => {
      const asked = about.get(item.key) ?? null
      const askedId = asked?.id ?? (item.kind === 'asked' ? item.key.slice('asked:'.length) : null)
      // Handed to Tade since it began waiting: Tade's until settled, and the
      // person's again once given back or once Tade has had it too long.
      const hand = [handed.get(item.key), askedId ? handed.get(`asked:${askedId}`) : undefined]
        .filter((one): one is HandedStanding => one !== undefined && one.at >= (item.since ?? 0))
        .sort((a, b) => b.at - a.at)[0]
      // On a task a gate holds, nothing handed comes back unsettled: it stays
      // Tade's until the gate is settled, whatever Tade failed to do meanwhile.
      const held = item.task !== null && gated.has(item.task)
      const backAt =
        hand && !held
          ? (hand.back ?? (input.now - hand.at > HANDED_MOST_MS ? hand.at + HANDED_MOST_MS : null))
          : null
      const settling = held && answeredAbout.has(item.key)
      const withTade = (hand !== undefined && backAt === null) || settling
      // Left for later since it began waiting, and after any hand: nobody's
      // until its time, or until what it asks changes; then back, marked.
      const left = later.get(item.key)
      const leaving =
        left !== undefined &&
        left.until !== 0 &&
        left.at >= (item.since ?? 0) &&
        (hand === undefined || left.at > hand.at)
          ? left
          : undefined
      const owner: WaitingOwner = withTade ? 'orchestrator' : (owners.get(item.key) ?? 'person')
      const said = asked
        ? {
            says: asked.question ? wholeOf(asked) : item.says,
            options: asked.options.length > 0 ? [...asked.options] : item.options,
            recommended: asked.options.length > 0 ? asked.recommended : item.recommended,
            ...(asked.options.length > 0 && asked.sets ? { sets: asked.sets } : {}),
            rev: `${item.rev}:${asked.to}:${asked.id}`,
          }
        : {}
      const whole = { ...item, ...said }
      // Back from Tade is new again: unseen, whoever had looked at it before.
      if (backAt !== null) whole.rev = `${whole.rev}:back:${backAt}`
      const away =
        leaving !== undefined &&
        owner === 'person' &&
        leaving.rev === whole.rev &&
        (leaving.until === null || input.now < leaving.until)
      // Its time came, or what it asks changed: the person's again, and new.
      const returned = leaving !== undefined && owner === 'person' && !away
      if (returned) whole.rev = `${whole.rev}:later:${leaving.at}`
      const holder: WaitingOwner = away ? 'later' : owner
      // A document somebody asked a question about is a question first: it
      // needs you, with its document attached; one nobody asked about is read
      // and decided under its own heading.
      const questioned =
        item.kind === 'document' && (asked !== null || questionedDocs.has(item.key))
      const document = item.kind === 'document' ? documents.get(item.key) : undefined
      const brief =
        document === undefined
          ? (guestBriefs.get(item.key) ?? null)
          : // A page is opened, never quoted: no summary, and nothing said about one missing.
            isPage(document.path)
            ? null
            : decisionBrief(
                {
                  executive:
                    asked?.executive && asked.executive.at >= (item.since ?? 0)
                      ? asked.executive.words
                      : null,
                  documentSummary: document.documentSummary ?? null,
                  text: input.documentText?.get(item.key),
                  summary: document.summary,
                },
                whole.options,
              )
      const question = (input.asked ?? []).find((one) => one.id === askedId)
      const on = documentAbout(item, input.documents ?? [], question?.about ?? null, question)
      const shown =
        document ??
        (input.documents ?? []).findLast((one) => one.task === on?.task && one.path === on?.path)
      const at = shown ?? on
      const title =
        shown?.documentTitle ??
        (on !== null && question?.document?.path === on.path
          ? question.document.title
          : undefined) ??
        (at && isPage(at.path)
          ? pageTitle(input.documentText?.get(`doc:${at.task}:${at.path}`) ?? '')
          : null)
      return {
        ...whole,
        ...(on === null ? {} : { aboutDocument: on }),
        ...(title ? { pageTitle: title } : {}),
        ...drawnWords(whole, question, [document?.path, on?.path]),
        brief,
        owner: holder,
        group: questioned && holder === 'person' ? 'asks' : groupOf(item.kind, holder),
        asked: askedId,
        seen: seen.has(seenMark(whole)),
        handed: withTade && hand ? { at: hand.at, said: hand.said } : null,
        back: backAt !== null,
        later: away && leaving ? { at: leaving.at, until: leaving.until } : null,
        returned,
      }
    })
    .sort(
      (a, b) =>
        (rank.get(a.group) ?? 0) - (rank.get(b.group) ?? 0) ||
        // Back from later goes to the top of its group, not back where it was.
        Number(b.returned === true) - Number(a.returned === true) ||
        (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
}

/**
 * The item an `about` names. A key as the fold writes it; and a document by
 * `doc:<task>`, `doc:<task>:<path>` or `document:<task>` — the shapes the
 * orchestrator has written — its task's newest waiting document where no path
 * is given. Undefined where it names nothing that waits.
 */
export function aboutIn<T extends Pick<Waiting, 'key' | 'kind' | 'task'>>(
  items: readonly T[],
  about: string,
): T | undefined {
  const named = about.trim()
  const exact = items.find((one) => one.key === named)
  if (exact) return exact
  const doc = /^(?:doc|document):([^:]+)(?::(.+))?$/.exec(named)
  if (!doc) return undefined
  const [, task, path] = doc
  return items.findLast(
    (one) =>
      one.kind === 'document' &&
      one.task === task &&
      (path === undefined || one.key === `doc:${task}:${path}`),
  )
}

/** A question with what was written apart from it, as one text: what an older surface draws. */
const wholeOf = (asked: Asked): string =>
  [asked.question, asked.details ?? ''].filter((one) => one !== '').join('\n\n')

/** The kinds whose words are an agent's own, with the question somewhere in them. */
const WRITTEN: ReadonlySet<WaitingKind> = new Set(['asked', 'document', 'blocked', 'stuck', 'held'])

/** An item's words as they are drawn: `says` with no path in it, and `asks` and `more` where it is more than a question. */
function drawnWords(
  item: Pick<Waiting, 'key' | 'kind' | 'says' | 'asks' | 'more'>,
  asked: Asked | undefined,
  paths: readonly (string | undefined)[],
): Partial<AskWords & Pick<Waiting, 'says'>> {
  // What the person wrote to themselves stands as they wrote it.
  if (!WRITTEN.has(item.kind) || item.key.startsWith(REMINDER_KEY)) return {}
  const named = (words: string) =>
    namedDocuments(
      words,
      paths.filter((one): one is string => one !== undefined),
    )
  const words = asked?.question
    ? askWords(
        named(asked.question),
        // With why Tade put its agent's question to them, in Tade's words.
        [asked.details ?? '', asked.by === 'agent' ? (asked.why ?? '') : '']
          .filter((one) => one !== '')
          .map(named)
          .join('\n\n'),
      )
    : askWords(named(item.says))
  // An older surface draws `says`: whole, and with no path in it either.
  const says = named(item.says)
  if (words.more === '') return words.asks === says ? { says } : { says, asks: words.asks }
  return { says, ...words }
}

/** What an `about` may name: the kinds a question can be put about. */
const ABOUT_KINDS: ReadonlySet<WaitingKind> = new Set(['document', 'proposal', 'asked'])

/**
 * The item an orchestrator's `about` names, resolved against the fold or
 * refused: a key as the fold writes it, `doc:<task>[:<path>]`,
 * `document:<task>`, `proposal:<task>`, `asked:<id>`, or a task's name on its
 * own where that task has exactly one document waiting. Throws, listing what
 * it could have named, where it names nothing that waits — a guess that
 * matches nothing makes a second item of one decision, and nobody is told.
 */
export function resolveAbout(items: readonly Waiting[], about: string): Waiting {
  const named = about.trim()
  const found =
    aboutIn(items, named) ??
    (named.startsWith('asked:')
      ? items.find((one) => one.asked === named.slice('asked:'.length))
      : undefined) ??
    onlyDocumentOf(items, named)
  if (found) return found
  const keys = items.filter((one) => ABOUT_KINDS.has(one.kind)).map((one) => one.key)
  throw new Error(
    `${named || 'an empty about'} names nothing that waits. ${
      keys.length > 0
        ? `It can be one of: ${keys.slice(0, 20).join(', ')}${keys.length > 20 ? `, and ${keys.length - 20} more` : ''}`
        : 'Nothing waits that a question could be about'
    } — or leave about out for a question of its own.`,
  )
}

/** A task's one waiting document, named by the task alone; undefined where it has none or several. */
function onlyDocumentOf(items: readonly Waiting[], task: string): Waiting | undefined {
  const docs = items.filter((one) => one.kind === 'document' && one.task === task)
  return docs.length === 1 ? docs[0] : undefined
}

/** The task and path of a document's item, read off its key, or null for any other item. */
export function documentOf(
  item: Pick<Waiting, 'key' | 'kind'>,
): { task: string; path: string } | null {
  if (item.kind !== 'document' || !item.key.startsWith('doc:')) return null
  const rest = item.key.slice('doc:'.length)
  const cut = rest.indexOf(':')
  return cut < 0 ? null : { task: rest.slice(0, cut), path: rest.slice(cut + 1) }
}

/** The kinds whose files are part of what is decided: never a command's yes or no, nor a red check. */
const WITH_FILES: ReadonlySet<WaitingKind> = new Set(['asked', 'proposal', 'blocked', 'held'])

/**
 * The document an item that is not one is about: the one its question names (`about`), else the
 * one it was tied to as it was asked or its words name by where it is, else the newest its own task
 * handed over, else the one that task follows. What is linked or named, never a guess.
 */
export function documentAbout(
  item: Pick<Waiting, 'kind' | 'task'>,
  documents: readonly Document[],
  about: string | null,
  /** The question on it, where there is one: what it was tied to, and its words. */
  asked?: Pick<Asked, 'question' | 'details' | 'document'>,
): { task: string; path: string } | null {
  if (!WITH_FILES.has(item.kind)) return null
  const there = documents.filter((one) => one.state === 'written')
  const words = asked ? `${asked.question}\n${asked.details ?? ''}` : ''
  const named = /^(?:doc|document):([^:]+)(?::(.+))?$/.exec(about?.trim() ?? '')
  const found =
    (named &&
      there.findLast(
        (one) => one.task === named[1] && (named[2] === undefined || one.path === named[2]),
      )) ??
    // Unless Tade knows that one is no longer there.
    (asked?.document && !documents.some((one) => isGone(one, asked.document))
      ? asked.document
      : undefined) ??
    (words.trim() === ''
      ? undefined
      : there.findLast(
          (one) => (item.task === null || one.task === item.task) && namesDocument(words, one.path),
        )) ??
    (item.task === null
      ? undefined
      : (there.findLast((one) => one.task === item.task) ??
        there.findLast((one) => one.followed.includes(item.task ?? ''))))
  return found ? { task: found.task, path: found.path } : null
}

const isGone = (one: Document, on: AskedDocument | undefined): boolean =>
  one.task === on?.task && one.path === on.path && one.state !== 'written'

/** What counts as waiting on the person: every item that is theirs. */
export const waitsOnPerson = (item: Waiting): boolean => item.owner === 'person'

/** The two figures every badge draws: what waits on the person, and how much of it is unseen. */
export function waitingCounts(items: readonly Waiting[]): { total: number; unseen: number } {
  const theirs = items.filter(waitsOnPerson)
  return { total: theirs.length, unseen: theirs.filter((one) => !one.seen).length }
}

/** Who answered, as the trace draws it. */
export type AnsweredBy = 'person' | 'orchestrator' | 'agent' | 'rule' | 'unknown'

/** Something that waited and was answered: the trace kept under the open items. */
export interface Answered {
  key: string
  kind: 'asked' | 'approval' | 'lane' | 'document' | 'proposal'
  task: string | null
  /** What was asked, in a line. */
  says: string
  /** What the answer was, in a line: the answer's own words where it had some. */
  answer: string
  by: AnsweredBy
  /** The device it was answered from, where it was a paired one. */
  device: string | null
  at: number
  /**
   * It was the person's: they answered it, it carries their words, or it was
   * a question put to them. False for what Tade decided on its own — a
   * proposal, a question an agent put to it — which is counted apart.
   */
  mine: boolean
  /**
   * The person's own words Tade carried out, where it answered for them: a
   * hand (`inbox_handed`), an answer in words (`document_answered`), or a
   * line of theirs the tool was given (`said`). Drawn as "you, through Tade".
   */
  said: string | null
  /** What followed it, where a surface folded that in (`followedOf`). */
  followed?: Followed
  /** Which orchestrator asked, where there are several (`writtenFor`). */
  with?: string
}

/** Which day an answer falls in, as Answered is grouped: by the local calendar, against `now`. */
export type AnsweredDay = 'today' | 'yesterday' | 'week'

/** The headings Answered is grouped under, in order. */
export const ANSWERED_DAYS: readonly AnsweredDay[] = ['today', 'yesterday', 'week']
export const ANSWERED_DAY_WORDS: Readonly<Record<AnsweredDay, string>> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
}

/** How far back Answered reaches: a week of local days. */
export const ANSWERED_DAYS_BACK = 7

/** The day `at` falls in against `now`, or null for older than the week. No clock is read. */
export function answeredDay(at: number, now: number): AnsweredDay | null {
  const midnight = new Date(now)
  midnight.setHours(0, 0, 0, 0)
  const today = midnight.getTime()
  if (at >= today) return 'today'
  const day = (back: number) => {
    const one = new Date(today)
    one.setDate(one.getDate() - back)
    return one.getTime()
  }
  if (at >= day(1)) return 'yesterday'
  return at >= day(ANSWERED_DAYS_BACK - 1) ? 'week' : null
}

/** Where Answered begins for `now`: the first moment of the week it shows. */
export function answeredSince(now: number): number {
  const one = new Date(now)
  one.setHours(0, 0, 0, 0)
  one.setDate(one.getDate() - (ANSWERED_DAYS_BACK - 1))
  return one.getTime()
}

/** Who a line's `by` names, in the trace's words. */
export function answeredBy(by: unknown): { by: AnsweredBy; device: string | null } {
  const said = text(by)
  if (said.startsWith('device ')) return { by: 'person', device: said.slice('device '.length) }
  if (said === 'you' || said === 'person') return { by: 'person', device: null }
  if (said === 'orchestrator') return { by: 'orchestrator', device: null }
  if (said === 'agent') return { by: 'agent', device: null }
  if (said === 'rule') return { by: 'rule', device: null }
  return { by: 'unknown', device: null }
}

/**
 * The trace: everything that waited and was answered, and by whom, newest
 * first, from `since` on. Read off the lines the acts already write — a
 * question's answer, an approval's, a yes/no in a lane, a document's
 * decision, a proposal's — so no act has to remember to keep it. A yes/no a
 * rule answered by itself never waited on anybody, and is not in it.
 *
 * **Whose it was** (`mine`): what the person answered, or what Tade settled
 * on their words — a hand (`inbox_handed`), an answer in words, a line of
 * theirs the tool quoted — or a question that was put to them. What Tade
 * decided by itself is `mine: false`, and every surface counts it apart.
 */
export function answeredFrom(events: readonly TadeEvent[], since = 0): Answered[] {
  const out: Answered[] = []
  // The questions themselves, so an answer typed in a lane is matched to the
  // one it answers by the one rule (`laneAnswered`), and whom each was put to.
  const open = new Map<
    string,
    Pick<
      Asked,
      'id' | 'question' | 'task' | 'by' | 'answered' | 'withdrawn' | 'to' | 'about' | 'with'
    >
  >()
  /** The person's words on each key they handed Tade, while Tade has not settled it. */
  const handed = new Map<string, string>()
  /** The person's words on a document they answered in words, until it is recorded, and its row. */
  const answeredInWords = new Map<string, { words: string; row: Answered | null }>()
  const theirs = (key: string, ...more: (string | null | undefined)[]): string | null => {
    for (const one of [key, ...more]) {
      if (!one) continue
      const words = handed.get(one)
      if (words !== undefined) {
        handed.delete(one)
        return words
      }
    }
    return null
  }
  for (const event of events) {
    const id = text(event.detail.id)
    if (event.type === 'question_asked' && id) {
      const was = open.get(id)
      if (!was) {
        open.set(id, {
          id,
          question: text(event.detail.question),
          task: event.task ?? null,
          by: event.detail.by === 'agent' ? 'agent' : 'orchestrator',
          to: event.detail.to === 'orchestrator' ? 'orchestrator' : 'person',
          about: text(event.detail.about) || null,
          answered: null,
          ...(typeof event.detail.with === 'string' ? { with: event.detail.with } : {}),
        })
      } else if (askedOpen(was)) {
        // Passed on: the same question, now the person's.
        was.to = event.detail.to === 'orchestrator' ? 'orchestrator' : 'person'
        was.about = text(event.detail.about) || was.about
      }
    }
    if (event.type === 'inbox_handed' && Array.isArray(event.detail.keys)) {
      for (const key of event.detail.keys) {
        if (typeof key === 'string') handed.set(key, text(event.detail.said))
      }
      continue
    }
    // Withdrawn by the orchestrator that asked it: closed, and in no trace of
    // answers — nobody answered it, and least of all the person.
    if (event.type === 'question_withdrawn') {
      const one = open.get(id)
      if (one && askedOpen(one) && one.by === 'orchestrator')
        one.withdrawn = { why: text(event.detail.withdrawing), at: timeOf(event.ts) }
      continue
    }
    const settled = event.type === 'question_answered' ? open.get(id) : undefined
    const wasPut = settled?.to
    if (settled && askedOpen(settled)) {
      settled.answered = { answer: text(event.detail.answer), picked: null, by: '', at: 0 }
    }
    if (event.type === 'question_asked' || event.type === 'inbox_back') continue
    const at = timeOf(event.ts)
    if (event.type === 'person_answered') {
      // The person answered its agent in its own lane: the question it answers
      // is in the trace as theirs (`laneAnswered`).
      const one = laneAnswered(open.values(), event)
      if (!one) continue
      one.answered = { answer: text(event.detail.words), picked: null, by: 'person', at }
      if (at < since) continue
      out.push({
        key: `asked:${one.id}`,
        kind: 'asked',
        task: one.task,
        says: one.question,
        answer: text(event.detail.words),
        by: 'person',
        device: null,
        at,
        mine: true,
        said: null,
      })
      continue
    }
    const task = event.task ?? null
    const docKey = `doc:${task ?? ''}:${text(event.detail.path)}`

    // Who it was and on whose word, worked out before `since` is looked at,
    // so a hand from before the window is still carried to its settle line.
    let row: Omit<Answered, 'mine' | 'said'> | null = null
    let said: string | null = null
    let mine = false
    if (event.type === 'question_answered') {
      if (!id) continue
      const who = answeredBy(event.detail.by)
      const question = open.get(id)
      said =
        who.by === 'orchestrator'
          ? (theirs(`asked:${id}`, question?.about) ?? (text(event.detail.said) || null))
          : null
      mine = who.by === 'person' || wasPut === 'person' || said !== null
      row = {
        key: `asked:${id}`,
        kind: 'asked',
        task,
        says: question?.question ?? '',
        answer: text(event.detail.answer),
        ...who,
        at,
        ...(question?.with === undefined ? {} : { with: question.with }),
      }
    } else if (event.type === 'permission_granted' || event.type === 'permission_denied') {
      const lane = event.detail.prompt === 'harness'
      const who = answeredBy(event.detail.by)
      if (who.by === 'rule' || (lane && who.by === 'unknown')) continue
      const what = text(event.detail.summary) || text(event.detail.tool) || 'a tool call'
      const allowed = event.type === 'permission_granted'
      const words = text(event.detail.said)
      const key = lane
        ? `lane:${task ?? ''}:${at}`
        : `approval:${task ?? ''}:${text(event.detail.requestId)}`
      said = who.by === 'orchestrator' ? theirs(key) : null
      // An approval only ever waited on the person: whoever pressed it, it was theirs.
      mine = who.by !== 'orchestrator' || said !== null
      row = {
        key,
        kind: lane ? 'lane' : 'approval',
        task,
        says: `allow ${what}`,
        answer: (allowed ? 'allowed' : 'denied') + (words ? `: ${words}` : ''),
        ...who,
        at,
      }
    } else if (event.type === 'document_triaged') {
      const who = answeredBy(event.detail.by)
      const words = answeredInWords.get(docKey)
      answeredInWords.delete(docKey)
      said =
        who.by === 'orchestrator'
          ? (theirs(docKey) ?? words?.words ?? (text(event.detail.said) || null))
          : null
      // Their words and Tade's record of them are one decision: one row, theirs.
      if (words?.row) out.splice(out.indexOf(words.row), 1)
      // Decided on the person's answer to a question (`via: answer`): that
      // answer is in the trace already, so this is not a second row of it.
      if (event.detail.via === 'answer') continue
      mine = who.by === 'person' || said !== null
      row = {
        key: docKey,
        kind: 'document',
        task,
        // Its name and never its path, which is a place on this machine's disk.
        says: text(event.detail.path).split('/').at(-1) ?? '',
        answer: text(event.detail.decided),
        ...who,
        at,
      }
    } else if (event.type === 'document_answered') {
      // Answered in words and handed to Tade: the person's, in the trace,
      // until Tade records what it did with them (`document_triaged`).
      const one: Answered = {
        key: docKey,
        kind: 'document',
        task,
        says: text(event.detail.path).split('/').at(-1) ?? '',
        answer: text(event.detail.words),
        ...answeredBy(event.detail.by),
        at,
        mine: true,
        said: null,
      }
      const kept = at >= since
      answeredInWords.set(docKey, { words: text(event.detail.words), row: kept ? one : null })
      if (kept) out.push(one)
      continue
    } else if (event.type === 'persona_decided') {
      const because = text(event.detail.because)
      const key = `${PERSONA_KEY}${text(event.detail.name)}`
      const who = answeredBy(event.detail.by)
      said = who.by === 'orchestrator' ? theirs(key) : null
      mine = who.by === 'person' || said !== null
      row = {
        key,
        kind: 'proposal',
        task: null,
        says: `persona ${text(event.detail.name)}`,
        answer: `${text(event.detail.decision) || 'decided'}${because ? `: ${because}` : ''}`,
        ...who,
        at,
      }
    } else if (event.type === 'leftovers_decided') {
      // One list decided in one call: one row, saying how many went each way.
      const key = `${LEFTOVERS_KEY}${task ?? ''}`
      const who = answeredBy(event.detail.by)
      said = who.by === 'orchestrator' ? (theirs(key) ?? (text(event.detail.said) || null)) : null
      mine = who.by === 'person' || said !== null
      const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)
      const ways = [
        ['started', count(event.detail.start)],
        ['folded', count(event.detail.fold)],
        ['left', count(event.detail.leave)],
      ].filter(([, n]) => (n as number) > 0)
      const because = text(event.detail.because)
      row = {
        key,
        kind: 'proposal',
        task,
        says: task ? `what ${nameOf(task)} left` : '',
        answer: `${ways.map(([way, n]) => `${n} ${way}`).join(', ') || 'decided'}${because ? `: ${because}` : ''}`,
        ...who,
        at,
      }
    } else if (event.type === 'proposal_decided') {
      const because = text(event.detail.because)
      const key = `proposal:${task ?? ''}`
      const who = answeredBy(event.detail.by)
      said = who.by === 'orchestrator' ? (theirs(key) ?? (text(event.detail.said) || null)) : null
      mine = who.by === 'person' || said !== null
      row = {
        key,
        kind: 'proposal',
        task,
        says: task ? nameOf(task) : '',
        answer: `${text(event.detail.decision) || 'decided'}${because ? `: ${because}` : ''}`,
        ...who,
        at,
      }
    }
    if (row === null || at < since) continue
    out.push({ ...row, mine, said })
  }
  return out.reverse()
}

/** How long after an answer what followed it is looked for. */
export const FOLLOWED_FOR_MS = 24 * 60 * 60_000
/** How long an answer may go with nothing come of it before it says so (`◌ nothing done yet`). */
export const NOTHING_YET_MS = 2 * 60_000

/** What came of one answer, as Answered draws it under the answer. */
export interface Followed {
  /** One line each, in the order they happened: `told its agent`, `queued x (working)`. */
  lines: string[]
  /**
   * Something should have followed and nothing has, `NOTHING_YET_MS` on: an
   * answer whose whole act was itself (an approval, a Leave) never is.
   */
  nothingYet: boolean
}

/** Whether something is meant to follow an answer: what was decided, rather than closed. */
function expectsFollowing(one: Pick<Answered, 'kind' | 'answer'>): boolean {
  if (one.kind === 'asked') return true
  if (one.kind === 'proposal') return /^(start|after|steer)/.test(one.answer)
  if (one.kind === 'document')
    return !/^(Closed: nothing|Nothing follows|nothing)/i.test(one.answer)
  return false
}

/**
 * What followed each answer that was the person's (`mine`), read off lines
 * that already exist and linked by the answer's task, never by text: its
 * agent told (`message_sent`), work queued that follows or waits on it
 * (`task_created` with `follows`/`after`) and whether it started
 * (`run_started`), and its document recorded decided (`document_triaged`) —
 * each within `FOLLOWED_FOR_MS`. `nothingYet` where something should have and
 * nothing did. Pure: `now` is handed in.
 */
export function followedOf(
  answered: readonly Answered[],
  events: readonly TadeEvent[],
  now: number,
): Map<Answered, Followed> {
  const told = new Map<string, number[]>()
  const triaged = new Map<string, { at: number; path: string }[]>()
  const made: { at: number; task: string; on: string[] }[] = []
  const started = new Map<string, number>()
  for (const event of events) {
    const at = timeOf(event.ts)
    const task = event.task ?? ''
    if (event.type === 'message_sent' && task) told.set(task, [...(told.get(task) ?? []), at])
    else if (event.type === 'document_triaged' && task)
      triaged.set(task, [...(triaged.get(task) ?? []), { at, path: text(event.detail.path) }])
    else if (event.type === 'run_started' && task && !started.has(task)) started.set(task, at)
    else if (event.type === 'task_created' && task) {
      const on = [event.detail.follows, event.detail.after]
        .flatMap((list) => (Array.isArray(list) ? list : []))
        .filter((one): one is string => typeof one === 'string')
      if (on.length > 0) made.push({ at, task, on })
    }
  }
  const out = new Map<Answered, Followed>()
  for (const one of answered) {
    if (!one.mine) continue
    const task = one.task
    const inTime = (at: number) => at >= one.at && at - one.at <= FOLLOWED_FOR_MS
    const lines: string[] = []
    if (task) {
      if ((told.get(task) ?? []).some(inTime)) lines.push('told its agent')
      // A document's own decision is the row itself: only a question's answer records one.
      if (one.kind !== 'document') {
        const doc = (triaged.get(task) ?? []).find((each) => inTime(each.at))
        if (doc) lines.push(`${doc.path.split('/').at(-1) || 'its document'} recorded decided`)
      }
      const queued = made.filter((each) => each.on.includes(task) && inTime(each.at))
      if (queued.length > 0) {
        const named = queued.map(
          (each) => `${nameOf(each.task)} (${started.has(each.task) ? 'working' : 'waits'})`,
        )
        lines.push(
          `${queued.length === 1 ? 'queued' : `${queued.length} queued:`} ${named.join(', ')}`,
        )
      }
      // Proposed work started: its own agent began after the answer.
      const ran = started.get(task)
      if (one.kind === 'proposal' && ran !== undefined && inTime(ran)) lines.push('started')
    }
    out.set(one, {
      lines,
      nothingYet: lines.length === 0 && expectsFollowing(one) && now - one.at >= NOTHING_YET_MS,
    })
  }
  return out
}

/** The kinds of line the fold and the trace read: what a surface must fold from the whole journal. */
export const WAITING_EVENTS = [
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'inbox_seen',
  'permission_granted',
  'permission_denied',
  'document_triaged',
  'document_answered',
  'proposal_decided',
  'leftovers_decided',
  'inbox_handed',
  'inbox_back',
  'inbox_later',
  'inbox_dismissed',
  'message_sent',
  'task_created',
  'run_started',
] as const
