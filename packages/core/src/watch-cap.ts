import { sectionOf } from './places.ts'
import type { Schedule, ScheduleDoes } from './schedule.ts'
import { generalThread, type Landing, runLanding } from './threads.ts'

// How much one watch may say in an hour (THREADS.md §3.8, §9 Q10).
//
// A look tells everything new in one message and starts at most `most` agents,
// but nothing bounded how many looks in a row may do that: a source that
// misbehaves — a tracker re-keying every issue, a webhook storm ringing the
// doorbell — could post a finding a minute into a thread all night. So each
// watch has a cap on findings per rolling hour, 12 unless its schedule says,
// which is the `watch` surface's attention budget already (`attention.ts`).
//
// **Past it the watch pauses, and says so — never silently.** The pause is an
// ordinary schedule pause whose `by` is `PAUSED_BY_CAP`, so it is in the queue
// and the Automations like any other; the Inbox reads it as a `held` item —
// held for you, never failed or stuck, because nothing went wrong
// (`cappedWatches`, `waitingItems`); and the pause's line lands in the watch's
// thread (`capThread`). What it found past the cap is not lost: the look left
// it for the next (`left`), whose cursor stays where it was.
//
// **It resumes on the person's word**: a press in the queue or the Inbox, or
// the orchestrator passing their words (`wire/queue.ts`). The count starts
// again from that resume, or the next look would find the hour still full and
// pause it again at once.
//
// Pure: no I/O, no clock reads (take `now`), no async.

/** Findings one watch may post in a rolling hour, unless its schedule says (`ScheduleDoes.cap`). */
export const WATCH_CAP = 12

/** The rolling window the cap counts over. */
export const CAP_WINDOW_MS = 60 * 60_000

/** Who paused a watch that went past its cap: the `by` on the pause, read by every surface. */
export const PAUSED_BY_CAP = 'its hourly cap'

/** The cap a watch's schedule keeps to: its own where it says one, else `WATCH_CAP`. */
export function watchCapOf(does: ScheduleDoes): number {
  return does.kind === 'watch' ? (does.cap ?? WATCH_CAP) : WATCH_CAP
}

/** A schedule as the cap reads its pause: whether it is paused, and who last turned it. */
export interface Turned {
  paused: boolean
  turned?: { by: string; at: string } | undefined
}

/** Whether a schedule is paused because it went past its cap, and nobody has resumed it since. */
export function isCapped(one: Turned): boolean {
  return one.paused && one.turned?.by === PAUSED_BY_CAP
}

/**
 * How many more findings a watch may post now: its cap less what it found in
 * the last hour — counted from when it was last resumed, where that is later,
 * so a resume is a fresh hour. Never below nought.
 */
export function capRoom(
  findings: readonly { at: number }[],
  cap: number,
  now: number,
  one: Turned,
): number {
  const from = capFrom(now, one)
  const said = findings.filter((finding) => finding.at > from).length
  return Math.max(0, cap - said)
}

/** Where the cap's hour starts: an hour ago, or the last resume where that is later. */
function capFrom(now: number, one: Turned): number {
  const resumed = !one.paused && one.turned ? Date.parse(one.turned.at) : Number.NaN
  return Math.max(now - CAP_WINDOW_MS, Number.isFinite(resumed) ? resumed : 0)
}

/**
 * How many genuinely new things arrived in the cap's hour, this look's
 * `arrived` with them: what each look said was new (`WatchLook.fresh`, which
 * is only what arrived since the look before — `newFindings`), never what an
 * earlier look found and left waiting. **What pauses a watch is this passing
 * its cap**, a flood of new things; a backlog it works through `most` at a
 * time is metered by `capRoom` and waits, and never pauses it. On 28 Dec a
 * Sentry watch paused itself on 19 issues it had found hours before.
 */
export function capArrived(
  looks: readonly { at: number; fresh: number }[],
  arrived: number,
  now: number,
  one: Turned,
): number {
  const from = capFrom(now, one)
  return looks.filter((look) => look.at > from).reduce((sum, look) => sum + look.fresh, arrived)
}

/**
 * The thread a watch's pause is said in: the thread its schedule posts every
 * run into, where it names one; its place's default thread, where it names
 * only a place or a thread of its own each run (a pause is no run's); else its
 * project's default thread, where its findings are told.
 */
export function capThread(schedule: Pick<Schedule, 'id' | 'project' | 'posts'>): Landing {
  const posts = schedule.posts
  const steady =
    posts?.thread === 'new'
      ? posts.place === undefined
        ? undefined
        : { place: posts.place }
      : posts
  return (
    runLanding({ ...schedule, posts: steady }, 0) ?? {
      thread: generalThread(schedule.project),
      home: sectionOf(schedule.project),
    }
  )
}

/**
 * What a pause is, after the watch's name: how many arrived, where it is
 * known, and the most it starts in an hour. Said as a pause — it is the cap
 * doing its job, never a failure, so no surface draws it as trouble.
 */
export function cappedLine(cap: number, arrived?: number): string {
  const many =
    arrived !== undefined && arrived > cap
      ? `${arrived} new at once`
      : `more than ${cap} new in an hour`
  return `paused: ${many}, and the most it starts in an hour is ${cap}`
}

/** What the pause says, in its thread and on screen. */
export function cappedSays(name: string, cap: number, arrived?: number): string {
  return `${name} is ${cappedLine(cap, arrived)}. Nothing is lost: resume it and it carries on from where it stopped`
}

/** A watch paused by its cap, as the Inbox draws it. */
export interface CappedWatch {
  schedule: string
  name: string
  project: string
  cap: number
  /** When it was paused (ms), or null where nothing said. */
  at: number | null
}

/** Every watch paused by its cap and not resumed since: one `held` Inbox item each, never `stuck`. */
export function cappedWatches(
  schedules: readonly (Pick<Schedule, 'id' | 'name' | 'project' | 'does'> & Turned)[],
): CappedWatch[] {
  return schedules.filter(isCapped).map((one) => {
    const at = Date.parse(one.turned?.at ?? '')
    return {
      schedule: one.id,
      name: one.name,
      project: one.project,
      cap: watchCapOf(one.does),
      at: Number.isFinite(at) ? at : null,
    }
  })
}

/** The Inbox key of a capped watch's item: `capped:<schedule>`. */
export const CAPPED_KEY = 'capped:'
