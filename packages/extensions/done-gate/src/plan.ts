import type { TadeEvent } from '@tade/core'
import { type PlanWindow, planKey, plansSaidFrom, signsInAs } from '@tade/core'

// Whether a run may spend anything now: the per-task and daily caps, and the
// plan's windows as the journal last heard them (`plan_said`). Pure.
//
// A subscription has no price per call, so what the gate uses up is a share of
// the person's rolling windows — the same ones their agents are working in.
// When the tightest of them is at the bar, the gate skips politely and says
// so, rather than taking the last of a window from the work that matters.

/** How full a plan window may be, in percent, before a run waits for it to reset. */
export const WINDOW_AT = 85
/** Runs one task may have. */
export const PER_TASK = 2
/**
 * Runs that looked, in a day, in one project. Per project since 27 Dec, when
 * one cap for the whole machine was spent by noon and 494 looks that day said
 * "waiting: 10 runs today" — every one of them in a project that had had none.
 */
export const PER_DAY = 10
/** What one run may spend at list price, in dollars: `--max-budget-usd`. */
export const PER_RUN_USD = 0.6

/** The plan's windows for one sign-in, as last said, less any that has started over since. */
export function windowsFor(
  events: readonly TadeEvent[],
  harness: string,
  account: string | null,
  now: number,
): PlanWindow[] {
  const said = plansSaidFrom(events).get(planKey(signsInAs(harness), account))
  if (!said) return []
  return said.windows.filter((window) => window.resetsAt === 0 || window.resetsAt > now)
}

/** Why a run may not start now, in a clause, or null when it may. */
export function heldBy(opts: {
  windows: readonly PlanWindow[]
  windowAt: number
  forTask: number
  perTask: number
  today: number
  perDay: number
}): string | null {
  if (opts.forTask >= opts.perTask) {
    return `it has had ${opts.forTask} ${opts.forTask === 1 ? 'run' : 'runs'}, which is extensions.done-gate.per_task`
  }
  if (opts.today >= opts.perDay) {
    return `${opts.today} runs that looked today in this project is extensions.done-gate.per_day`
  }
  const full = opts.windows.find((window) => window.used >= opts.windowAt)
  if (full) {
    return `the plan's ${full.label} window is ${Math.round(full.used)}% used, at or past extensions.done-gate.window_at (${opts.windowAt}%)`
  }
  return null
}

/** The start of the day `now` is in, on this machine's clock. */
export function dayStart(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}
