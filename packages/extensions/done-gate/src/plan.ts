import type { TadeEvent } from '@tade/core'
import { type PlanWindow, planKey, plansSaidFrom, signsInAs } from '@tade/core'

// Whether a run may spend anything now: whatever limits the person set, and
// the plan's windows as the journal last heard them (`plan_said`). Pure.
//
// **No limit unless one is set** (the person's word, 1 Jan 2027): a task is
// not done until it has been looked at, and a cap nobody chose let finished
// work past unlooked. What is not a setting is a plan that is used up: a run
// on it cannot answer, so the task is let go with that said.

/** What a run has come to, as 105 of them did here by 1 Jan 2027: said where somebody decides. */
export const A_RUN = 'about $0.10 of your plan at list price and two minutes'

/** A number setting, or undefined where nobody set one that means anything. */
export function limitOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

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
  windowAt?: number | undefined
  forTask: number
  perTask?: number | undefined
  /** Runs that looked today, in this project. */
  today: number
  perDay?: number | undefined
}): string | null {
  if (opts.perTask !== undefined && opts.forTask >= opts.perTask) {
    return `it has had ${opts.forTask} ${opts.forTask === 1 ? 'run' : 'runs'}, which is extensions.done-gate.per_task`
  }
  if (opts.perDay !== undefined && opts.today >= opts.perDay) {
    return `${opts.today} runs that looked today in this project is extensions.done-gate.per_day`
  }
  const spent = opts.windows.find((window) => window.used >= 100)
  if (spent) return `the plan's ${spent.label} window is used up`
  const at = opts.windowAt
  const full = at === undefined ? undefined : opts.windows.find((window) => window.used >= at)
  if (full) {
    return `the plan's ${full.label} window is ${Math.round(full.used)}% used, at or past extensions.done-gate.window_at (${at}%)`
  }
  return null
}

/** The start of the day `now` is in, on this machine's clock. */
export function dayStart(now: number): number {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  return day.getTime()
}
