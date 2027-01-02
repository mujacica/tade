import type { AgentMark } from '@tade/core'
import { namedDocuments, type Waiting } from '@tade/core/pure'
import { taskRev } from './acting.ts'
import type { ApnsKey } from './apns-out.ts'
import { doingSaid } from './assets/next/words.js'
import { withoutPaths } from './fields.ts'
import { factsOf, type TaskIn } from './input.ts'
import { type DeviceTo, PUSH_TTL_S } from './push-out.ts'
import { reasonOf } from './snapshot.ts'

// What Tade's native app shows on the Lock Screen and in the Dynamic Island,
// pushed by Apple while the app is not running (`apns-push-type: liveactivity`,
// tade-mobile design §4 and §5.2): **one summary** ("3 agents working · 2 need
// you"), and **one per agent the person follows**. Pure but for nothing: facts
// in, bytes and headers out, and the decision of what to push in `liveFor`.
//
// ## What a Live Activity push may carry (`LIVE_SAYS_NOTHING`)
//
// `PUSH_SAYS_NOTHING`'s rule, for a surface a lock screen draws without being
// unlocked and Apple keeps until the phone takes it:
//
// - **The summary carries counts and Tade's own word, and nothing else**: how
//   many agents want the person and how many work, and the mark that says
//   which is worse (`needs-you`, `working`, `idle`). No project, no task, no
//   title — whatever `push_details` says, because one summary is about all of
//   them, and its push-to-start names it `Tade` (`SUMMARY_ATTRIBUTES`).
// - **A followed agent's update carries its mark and when it began**, the
//   same counts, and `deriveState`'s clause **only with `push_details` on**:
//   that clause is Tade's own words, but it is about the work. Its name is
//   **never pushed**: the activity's attributes — the task, its project and
//   name — are set by the app on the phone when the person follows it, and an
//   update cannot change them. That is also why only the summary is started by
//   a push: a push-to-start of an agent's would have to name it.
// - Never a command, an approval's summary, a branch, a note or a word anybody
//   wrote **with `push_details` off**. The clause is `reasonOf`'s — an
//   approval's is the tool's name, never the call — with paths shortened
//   (`withoutPaths`) and cut to `REASON_MOST`.
//
// ## What `push_details` adds (`LIVE_DETAILS`)
//
// The same setting that lets a notification name the work lets the Lock
// Screen say what it is, because without it the summary is a number nobody
// can act on:
//
// - **The summary** carries the Inbox's first item for the person (`top`) —
//   where it is from, the machine, its own words (`Waiting.says`, already
//   cleaned by the window), the answers it offers and the revision an answer
//   is held to — and the second item's words (`next`). Each cut to its bound.
// - **A followed agent** carries what it is doing now, folded exactly as the
//   away view's row folds it (`doingSaid`, the PWA's own words.js: "Running
//   the tests", "Editing push-out.ts", never the call itself). A gate's row
//   words (`gateRow`, longest first) stand in their place, whatever its mark.
// - Whatever the setting, a followed agent carries two things that name
//   nothing: how many files its tree has changed (a count, as the away view's
//   row has it), how many lines were added and removed in them where the
//   window counted (`git diff --numstat`'s sums, `live-lines.ts` in the app),
//   and its revision (`taskRev`'s letters), which Stop echoes.
//
// ## What is pushed, and when (`liveFor`)
//
// Only what changed between two beats, as `noticed.ts` reads transitions:
// a window that has just opened pushes nothing. An update is **loud**
// (`apns-priority: 10`) only where it is news — the mark moved, or more want
// the person — and Apple rations loud ones, so each device has
// `LIVE_LOUD_PER_HOUR` of them before the rest go quiet (priority 5, which
// Apple delivers when it suits the phone). Anything else that moved — the
// clause while an agent works, a count going down — is a **step**, pushed at
// most once a `LIVE_STEP_MS` per activity. The summary ends when nothing waits
// for the person; a followed agent's when its work is finished or gone.

/** The type the app's activity is (`TadeActivity`), which a push-to-start names. */
export const LIVE_ATTRIBUTES_TYPE = 'TadeActivity'

/** The summary's attributes, as the app starts it itself: no task, no project, Tade's name. */
export const SUMMARY_ATTRIBUTES = { task: null, project: '', name: 'Tade' } as const

/** How long an activity's words stand before the phone draws them stale: the app's own half hour. */
export const LIVE_STALE_S = 30 * 60

/** The most of `deriveState`'s clause a followed agent's update carries. */
export const REASON_MOST = 160

/** The least between two steps of one activity: a clause that moves every beat is one push a minute. */
export const LIVE_STEP_MS = 60_000

/** Loud pushes per device per hour, before the rest go quiet: Apple rations priority 10. */
export const LIVE_LOUD_PER_HOUR = 12

/** How long a push-to-start waits for the phone to say the activity it started, before trying again. */
export const LIVE_START_AGAIN_MS = 10 * 60_000

/**
 * Seconds between 1970 and 2001: a Swift `Date` decodes from the seconds since
 * 2001 (`JSONDecoder`'s default, which ActivityKit decodes a push's state with).
 */
const SWIFT_EPOCH_S = 978_307_200

/** The most of an item's words, of the next item's, and of what an agent is doing. */
export const ITEM_SAYS_MOST = 200
/** The most answers an item carries, and the most of each: what fits a Lock Screen's buttons. */
export const ITEM_OPTIONS_MOST = 4
export const ITEM_OPTION_MOST = 40
export const DOING_MOST = 80

/**
 * The Inbox's first item for the person, as the summary carries it with
 * `push_details` on: enough to say it and answer it from the Lock Screen.
 */
export interface LiveItem {
  /** `Waiting.key`: a new key on top is news. */
  key: string
  /** The Inbox kind: `approval`, `asked`, `document`, `blocked`, … */
  kind: string
  /** Where it is from: its task's name, or its project for a question nobody's task put. */
  from: string
  /** The machine it waits on, as the person's rail names it. */
  machine: string
  /** What it asks, in its own words: an approval's command, a question, a document's line. */
  says: string
  /** The task it is about, or null. */
  task: string | null
  /** That task's revision (`taskRev`), which an Allow or Deny is held to; null for none. */
  rev: string | null
  /** A question's answers by name, and the one it recommends. */
  options: string[]
  recommended: number | null
  /** The open question (`tade_ask`'s id) an option answers, or null. */
  asked: string | null
  /**
   * Whether pressing one of its options changes a setting (`Waiting.sets`):
   * a native app offers plain options as buttons and sends one whose changes
   * it cannot show to the Inbox. Absent where nothing said.
   */
  changes?: boolean
}

/** What one activity says: the app's `TadeActivity.ContentState`, in its own keys. */
export interface LiveState {
  /** `needs-you`, `working`, `idle`, `failed`, `done`, … (`markOf`'s words). */
  mark: string
  /** `deriveState`'s clause for a followed agent with details on; empty otherwise. */
  reason: string
  /** When it began the state it is in, as a moment; null where nothing says. */
  since: number | null
  /** How many agents want the person, everywhere. */
  waiting: number
  /** How many agents work, everywhere. */
  working: number
  /** The summary's first item for the person, with details on; absent otherwise. */
  top?: LiveItem | null
  /** The second item, in a line (`from: says`), with details on; absent otherwise. */
  next?: string | null
  /** A followed agent's doing or gate step, in its row's words, with details on; absent otherwise. */
  doing?: string
  /** How many files a followed agent's tree has changed; null where git could not say. */
  files?: number | null
  /** How many lines its tree added and removed, against its HEAD; null where nobody counted. */
  added?: number | null
  removed?: number | null
  /** A followed agent's revision, which its Stop echoes as `was`. */
  rev?: string
}

/** One push to one activity: start the summary, update one, or end one. */
export type LivePush =
  | { event: 'start'; state: LiveState }
  | { event: 'update'; state: LiveState; loud: boolean }
  | { event: 'end'; state: LiveState }

/** One Live Activity push with the shared Inbox count for the app icon. */
export type LivePushWithBadge = LivePush & { badge: number }

/** A task as a Live Activity reads one: its mark, its clause and since when. */
export interface LiveTask {
  id: string
  mark: AgentMark
  reason: string
  since: number | null
  /** Its gate's step or what its agent is doing, as the away view's row says it; empty where nothing says. */
  doing?: string
  /** How many files its tree has changed, or null. */
  files?: number | null
  /** How many lines its tree added and removed, where the window counted (`live-lines.ts`); null for not. */
  added?: number | null
  removed?: number | null
  /** Its revision (`taskRev`), or where another machine holds it, that machine's. */
  rev?: string
}

/** The seam: seven facts out of a projected row, and nothing else it could reach. */
export function liveTaskOf(task: TaskIn): LiveTask {
  // `withGates` marks a check `working` and a red for the person `needs-you`.
  // The gate's words are its row's, not its agent's tool, so they say what is
  // happening under either mark. A lost look says `stopped` as its step while
  // its checking standing keeps the task `working`: it is not finished.
  const gate = task.gate?.[0] ?? ''
  return {
    id: task.id,
    mark: task.mark,
    reason: reasonOf(task.reason),
    since: task.since ?? task.movedAt ?? null,
    doing: gate || (task.mark === 'working' ? doingSaid(task.doing ?? null) : ''),
    files: task.dirty,
    rev: task.rev ?? taskRev(factsOf(task)),
  }
}

/** A task's name: the part of its id after the project. */
const nameOf = (task: string): string => task.slice(task.indexOf('/') + 1) || task

/**
 * What waits on the person as the summary reads it: the Inbox's own items in
 * its own order, the person's alone — nothing handed to Tade or left for
 * later — each with its task's revision and the machine it waits on.
 */
export function liveItemsOf(
  waiting: readonly Waiting[],
  tasks: readonly LiveTask[],
  machine: string,
): LiveItem[] {
  const revs = new Map(tasks.map((one) => [one.id, one.rev ?? null]))
  return waiting
    .filter((one) => one.owner === 'person')
    .map((one) => ({
      key: one.key,
      kind: one.kind,
      from: one.task === null ? one.project || 'Tade' : nameOf(one.task),
      machine,
      // An approval's words are what it runs: `allow` is the button's, not the line's.
      // A question is the question alone, as its card leads with it, and a document by its title.
      says:
        one.kind === 'approval'
          ? one.says.replace(/^allow /, '')
          : namedDocuments(one.asks ?? one.says),
      task: one.task,
      rev: one.task === null ? null : (revs.get(one.task) ?? null),
      options: [...one.options],
      recommended: one.recommended,
      asked: one.asked,
      changes:
        (one.sets ?? []).some((set) => set.length > 0) ||
        (one.setsThere ?? []).some((there) => there.changes.length > 0),
    }))
}

/** Words cut to a bound, paths shortened, on one line. */
export function cut(said: string, most: number): string {
  const shown = withoutPaths(said).replace(/\s+/g, ' ').trim()
  return shown.length > most ? `${shown.slice(0, most - 1)}…` : shown
}

/** One item held to its bounds: answers that do not fit a button are not offered at all. */
function boundItem(item: LiveItem): LiveItem {
  const fits =
    item.options.length <= ITEM_OPTIONS_MOST &&
    item.options.every((one) => one.trim() !== '' && one.length <= ITEM_OPTION_MOST)
  return {
    ...item,
    from: cut(item.from, 80),
    machine: cut(item.machine, 64),
    says: cut(item.says, ITEM_SAYS_MOST),
    options: fits ? [...item.options] : [],
    recommended: fits ? item.recommended : null,
  }
}

/**
 * The summary as it is pushed: the counts, and — only with details on — the
 * first item for the person and the second's line.
 */
export function summaryFor(
  tasks: readonly LiveTask[],
  items: readonly LiveItem[],
  details: boolean,
): LiveState {
  const counts = summaryOf(tasks, items.length)
  const [top, second] = items
  if (!details || top === undefined) return counts
  return {
    ...counts,
    mark: 'needs-you',
    top: boundItem(top),
    next: second === undefined ? null : cut(`${second.from}: ${second.says}`, ITEM_SAYS_MOST),
  }
}

/**
 * The summary: counts, and the worse of the two as its mark. Never a name.
 *
 * `items` is how many things wait on the person in the Inbox: a question the
 * orchestrator put names no task, so a count of the tasks alone said `0` over
 * the very question the card showed. The larger of the two is what waits.
 */
export function summaryOf(tasks: readonly LiveTask[], items = 0): LiveState {
  const waiting = Math.max(tasks.filter((one) => one.mark === 'needs-you').length, items)
  const working = tasks.filter((one) => one.mark === 'working').length
  return {
    mark: waiting > 0 ? 'needs-you' : working > 0 ? 'working' : 'idle',
    reason: '',
    since: null,
    waiting,
    working,
  }
}

/** Whether the summary has anything to show: something waits for the person. */
export function summaryShows(state: LiveState): boolean {
  return state.waiting > 0 || (state.top !== undefined && state.top !== null)
}

/**
 * One followed agent's state, or null where its activity should end: the work
 * is finished, stopped or gone. Its clause only with details on.
 */
export function followedOf(
  task: LiveTask | undefined,
  summary: LiveState,
  details: boolean,
): LiveState | null {
  if (task === undefined || task.mark === 'done' || task.mark === 'stopped') return null
  const doing = details && task.doing ? cut(task.doing, DOING_MOST) : ''
  return {
    mark: task.mark,
    reason: details ? cutReason(task.reason) : '',
    since: task.since,
    waiting: summary.waiting,
    working: summary.working,
    ...(doing === '' ? {} : { doing }),
    ...(task.files === undefined ? {} : { files: task.files }),
    // Both or neither: half a diff is not one.
    ...(task.added == null || task.removed == null
      ? {}
      : { added: task.added, removed: task.removed }),
    ...(task.rev === undefined ? {} : { rev: task.rev }),
  }
}

function cutReason(reason: string): string {
  const shown = withoutPaths(reason)
  return shown.length > REASON_MOST ? `${shown.slice(0, REASON_MOST - 1)}…` : shown
}

/** Whether two states say the same: what a push would change on the phone. */
export function sameState(a: LiveState, b: LiveState): boolean {
  return (
    a.mark === b.mark &&
    a.reason === b.reason &&
    a.since === b.since &&
    a.waiting === b.waiting &&
    a.working === b.working &&
    JSON.stringify(a.top ?? null) === JSON.stringify(b.top ?? null) &&
    (a.next ?? null) === (b.next ?? null) &&
    (a.doing ?? '') === (b.doing ?? '') &&
    (a.files ?? null) === (b.files ?? null) &&
    (a.added ?? null) === (b.added ?? null) &&
    (a.removed ?? null) === (b.removed ?? null) &&
    (a.rev ?? '') === (b.rev ?? '')
  )
}

/**
 * Whether a move is news, pushed loud and at once: the mark moved, the count
 * of what waits moved **either way**, or another item is first. A count going
 * down is somebody answering, on any surface, and a Lock Screen still showing
 * what they answered is the stale card this exists to clear.
 */
export function isNews(was: LiveState, now: LiveState): boolean {
  return (
    was.mark !== now.mark ||
    now.waiting !== was.waiting ||
    (now.top?.key ?? null) !== (was.top?.key ?? null)
  )
}

/** What one activity was last pushed, and when. */
export interface LiveSent {
  state: LiveState
  at: number
}

/**
 * What to push to one activity this beat, or nothing.
 *
 * `was` is what it was last pushed (or, for one never pushed, what the last
 * beat saw, so a window that just opened pushes nothing); `now` its state
 * this beat, null to end it.
 */
export function liveFor(was: LiveSent | null, now: LiveState | null, at: number): LivePush | null {
  if (was === null) return null
  if (now === null) return { event: 'end', state: was.state }
  if (sameState(was.state, now)) return null
  if (isNews(was.state, now)) return { event: 'update', state: now, loud: true }
  if (at - was.at < LIVE_STEP_MS) return null
  return { event: 'update', state: now, loud: false }
}

/** The state as the app decodes it: `since` in a Swift `Date`'s seconds. */
function contentOf(state: LiveState): Record<string, unknown> {
  return {
    mark: state.mark,
    reason: state.reason,
    ...(state.since === null ? {} : { since: Math.floor(state.since / 1000) - SWIFT_EPOCH_S }),
    waiting: state.waiting,
    working: state.working,
    // Only what is there: an older app's state decodes what it knows, and absent is nothing said.
    ...(state.top === undefined || state.top === null ? {} : { top: state.top }),
    ...(state.next === undefined || state.next === null ? {} : { next: state.next }),
    ...(state.doing === undefined ? {} : { doing: state.doing }),
    ...(state.files === undefined || state.files === null ? {} : { files: state.files }),
    ...(state.added == null || state.removed == null
      ? {}
      : { added: state.added, removed: state.removed }),
    ...(state.rev === undefined ? {} : { rev: state.rev }),
  }
}

/** The summary in Tade's words, for a push-to-start's alert: the widget's own sentence. */
export function summarySaid(state: LiveState): string {
  if (state.top) return `${state.top.from}: ${state.top.says}`
  // Never a zero (tade-mobile §4): a part with nothing in it is left out.
  const parts = [
    ...(state.waiting > 0
      ? [`${state.waiting} ${state.waiting === 1 ? 'needs' : 'need'} you`]
      : []),
    ...(state.working > 0
      ? [`${state.working} ${state.working === 1 ? 'agent' : 'agents'} working`]
      : []),
  ]
  return parts.length === 0 ? 'Nothing waits on you' : parts.join(' · ')
}

/**
 * The bytes of one Live Activity push: `aps` alone, with the event, the state
 * as the app decodes it and when it goes stale. A start names the summary and
 * nothing else (`SUMMARY_ATTRIBUTES`), with its counts as the alert Apple asks
 * a push-to-start for; an end dismisses at once.
 */
export function livePayloadOf(push: LivePushWithBadge, nowMs: number): Record<string, unknown> {
  const now = Math.floor(nowMs / 1000)
  const aps: Record<string, unknown> = {
    timestamp: now,
    event: push.event,
    badge: push.badge,
    'content-state': contentOf(push.state),
    'stale-date': now + LIVE_STALE_S,
  }
  if (push.event === 'start') {
    aps['attributes-type'] = LIVE_ATTRIBUTES_TYPE
    aps.attributes = { ...SUMMARY_ATTRIBUTES }
    aps.alert = { title: 'Tade', body: summarySaid(push.state) }
  }
  if (push.event === 'end') aps['dismissal-date'] = now
  return { aps }
}

/** The headers of one Live Activity push: its own push type and topic, and how loud. */
export function liveHeadersFor(
  key: ApnsKey,
  to: DeviceTo,
  push: LivePush,
  token: string,
  nowMs: number,
): Record<string, string> {
  // A start and an end are what the person sees appear and go: loud. A step is quiet.
  const loud = push.event !== 'update' || push.loud
  return {
    ':method': 'POST',
    ':path': `/3/device/${to.token}`,
    authorization: `bearer ${token}`,
    'apns-push-type': 'liveactivity',
    'apns-topic': `${key.topic}.push-type.liveactivity`,
    'apns-priority': loud ? '10' : '5',
    'apns-expiration': String(Math.floor(nowMs / 1000) + PUSH_TTL_S),
    'content-type': 'application/json',
  }
}
