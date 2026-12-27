import type { AgentMark } from '@tade/core'
import type { ApnsKey } from './apns-out.ts'
import { withoutPaths } from './fields.ts'
import type { TaskIn } from './input.ts'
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
//   wrote. The clause is `reasonOf`'s — an approval's is the tool's name, never
//   the call — with paths shortened (`withoutPaths`) and cut to `REASON_MOST`.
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
// most once a `LIVE_STEP_MS` per activity. The summary ends when nothing works
// or waits; a followed agent's when its work is finished or gone.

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
}

/** One push to one activity: start the summary, update one, or end one. */
export type LivePush =
  | { event: 'start'; state: LiveState }
  | { event: 'update'; state: LiveState; loud: boolean }
  | { event: 'end'; state: LiveState }

/** A task as a Live Activity reads one: its mark, its clause and since when. */
export interface LiveTask {
  id: string
  mark: AgentMark
  reason: string
  since: number | null
}

/** The seam: four facts out of a projected row, and nothing else it could reach. */
export function liveTaskOf(task: TaskIn): LiveTask {
  return {
    id: task.id,
    mark: task.mark,
    reason: reasonOf(task.reason),
    since: task.since ?? task.movedAt ?? null,
  }
}

/** The summary: counts, and the worse of the two as its mark. Never a name. */
export function summaryOf(tasks: readonly LiveTask[]): LiveState {
  const waiting = tasks.filter((one) => one.mark === 'needs-you').length
  const working = tasks.filter((one) => one.mark === 'working').length
  return {
    mark: waiting > 0 ? 'needs-you' : working > 0 ? 'working' : 'idle',
    reason: '',
    since: null,
    waiting,
    working,
  }
}

/** Whether the summary has anything to show: something works or waits. */
export function summaryShows(state: LiveState): boolean {
  return state.waiting > 0 || state.working > 0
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
  return {
    mark: task.mark,
    reason: details ? cutReason(task.reason) : '',
    since: task.since,
    waiting: summary.waiting,
    working: summary.working,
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
    a.working === b.working
  )
}

/** Whether a move is news, pushed loud: the mark moved, or more want the person. */
export function isNews(was: LiveState, now: LiveState): boolean {
  return was.mark !== now.mark || now.waiting > was.waiting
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
  }
}

/** The summary in Tade's words, for a push-to-start's alert: the widget's own sentence. */
export function summarySaid(state: LiveState): string {
  const agents = state.working === 1 ? 'agent' : 'agents'
  const need = state.waiting === 1 ? 'needs' : 'need'
  return `${state.working} ${agents} working · ${state.waiting} ${need} you`
}

/**
 * The bytes of one Live Activity push: `aps` alone, with the event, the state
 * as the app decodes it and when it goes stale. A start names the summary and
 * nothing else (`SUMMARY_ATTRIBUTES`), with its counts as the alert Apple asks
 * a push-to-start for; an end dismisses at once.
 */
export function livePayloadOf(push: LivePush, nowMs: number): Record<string, unknown> {
  const now = Math.floor(nowMs / 1000)
  const aps: Record<string, unknown> = {
    timestamp: now,
    event: push.event,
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
