import type { PlanLimits, PlanLimitWindow } from '@tade/harnesses-core'

// How much of a Claude Code plan is used, read off the answer it came with.
//
// pi-claude-code puts Claude Code's `rate_limit_event` on every answer as a diagnostic
// (`claude-code.rate-limit`, vendored `stream.ts`), whose `unifiedWindows` hold each window's
// utilization (0–1), when it resets (seconds) and whether it refused (Ultimate's
// `extensions/limits/readings.ts` reads it the same way). So a durable agent says its plan with
// every turn, as Claude Code's status line does for a lane agent — never asked, never guessed.

const RATE_LIMIT = 'claude-code.rate-limit'

/** How long a window Claude Code names is, in minutes; zero for one it names some other way. */
const MINUTES: Readonly<Record<string, number>> = {
  five_hour: 5 * 60,
  seven_day: 7 * 24 * 60,
  seven_day_opus: 7 * 24 * 60,
  seven_day_sonnet: 7 * 24 * 60,
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/**
 * The plan's windows as one answer said them, shortest first, or null where it said none: an
 * answer from another provider, or one Claude Code sent no reading with.
 */
export function limitsOf(message: unknown, at: number): PlanLimits | null {
  if (!isObject(message) || !Array.isArray(message.diagnostics)) return null
  const found = (message.diagnostics as unknown[]).find(
    (one) => isObject(one) && one.type === RATE_LIMIT,
  )
  const details = isObject(found) ? found.details : null
  const unified = isObject(details) ? details.unifiedWindows : null
  if (!isObject(unified)) return null
  const windows: PlanLimitWindow[] = []
  for (const [name, value] of Object.entries(unified)) {
    if (!isObject(value)) continue
    const utilization = finite(value.utilization)
    if (utilization === null) continue
    const resets = finite(value.resetsAt)
    windows.push({
      minutes: MINUTES[name] ?? 0,
      used: Math.max(0, utilization * 100),
      resetsAt: resets === null ? 0 : resets * 1000,
    })
  }
  if (windows.length === 0) return null
  // One window per length: Claude Code names an Opus-only week beside the whole week, and the
  // tighter of the two is the one that stops work.
  const byLength = new Map<number, PlanLimitWindow>()
  for (const window of windows) {
    const was = byLength.get(window.minutes)
    if (!was || window.used > was.used) byLength.set(window.minutes, window)
  }
  return { at, windows: [...byLength.values()].sort((a, b) => a.minutes - b.minutes) }
}
