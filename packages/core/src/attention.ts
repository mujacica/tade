// How often, and when, a surface may interrupt you: the limits every surface
// reads out of one table — the hourly budget, the quiet hours and the presence
// window. What is worth a notification is the surface's own (`@tade/web`'s
// `noticed.ts`). Pure, like the state machine: no I/O, no clock reads, no async.

/**
 * Where an interruption would land.
 *
 * `push` is a phone that is not in the room, and it is a surface here rather
 * than a rule of its own so that the budget, the quiet hours and the presence
 * window are read out of the one table every surface is read out of. What is
 * *different* about it — that a notification nobody is there to read is kept
 * until somebody swipes it — is in its row below and in `@tade/web`'s
 * `noticed.ts`, never in a second copy of this decision.
 */
export type Surface = 'watch' | 'tui' | 'push'

export interface AttentionSettings {
  /** Interruptions per hour. Beyond it, nothing more is sent that hour. */
  budget: number
  /** Local quiet hours. Null disables them. */
  quiet: { from: number; to: number } | null
  /** While somebody typed in the window this recently, nothing is sent. */
  focusWindowMs: number
}

/**
 * Read quiet hours written the way a person writes them: `22:00-08:00`.
 *
 * Only the hour is kept, because an interruption at 21:58 and one at
 * 22:00 are the same interruption, and a policy that pretends to minute
 * precision invites people to tune it instead of trusting it. Anything
 * unreadable means no quiet hours rather than an error: it is a preference,
 * not a boundary, and nobody should be unable to open the window over one.
 */
export function parseQuietHours(
  text: string | null | undefined,
): { from: number; to: number } | null {
  if (!text) return null
  const found = /^\s*(\d{1,2})(?::\d{2})?\s*-\s*(\d{1,2})(?::\d{2})?\s*$/.exec(text)
  const from = Number(found?.[1])
  const to = Number(found?.[2])
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > 23 || to > 23) return null
  // Equal bounds would mean either always or never; neither is what anybody
  // means by writing the same hour twice.
  return from === to ? null : { from, to }
}

export const DEFAULT_ATTENTION: Record<Surface, AttentionSettings> = {
  watch: { budget: 12, quiet: null, focusWindowMs: 30_000 },
  // A screen you are looking at should never talk to you.
  tui: { budget: 0, quiet: null, focusWindowMs: 0 },
  // **A low budget, and that is not timidity.** A notification is kept until
  // somebody swipes it, so four an hour is four things to clear rather than
  // four things that went by. The presence window is wide: a phone is for
  // somebody who is not here, so *here at all* is the question rather than
  // which lane has their attention (`noticed.ts` has the argument).
  push: { budget: 4, quiet: { from: 22, to: 8 }, focusWindowMs: 120_000 },
}

/**
 * The settings for one surface, with the two halves a person writes put over
 * the top.
 *
 * **One spelling of the overlay, because the two halves are facts about the
 * person rather than about the surface.** `surfaces.web.attention` is where
 * quiet hours and the hourly budget are written — under `surfaces.voice` until
 * voice went — and they mean the same thing to every surface that reads them:
 * *not between these hours*, and *not more than this many times*. A second copy of that reading, with its own fallbacks, is
 * exactly the drift this file is kept in one piece to prevent.
 *
 * Anything unwritten falls back to the surface's own row, which is why `push`
 * keeps its lower budget and its wider presence window unless somebody says
 * otherwise.
 */
export function attentionFor(
  surface: Surface,
  written: { budget?: number | undefined; quiet?: string | undefined } = {},
): AttentionSettings {
  const own = DEFAULT_ATTENTION[surface]
  return {
    ...own,
    ...(written.budget === undefined ? {} : { budget: written.budget }),
    quiet: parseQuietHours(written.quiet) ?? own.quiet,
  }
}

/**
 * Whether an hour is inside somebody's quiet hours.
 *
 * Exported because the wrap over midnight is the part a second implementation
 * gets wrong, so there is one rule rather than one rule and a copy.
 */
export function inQuietHours(quiet: { from: number; to: number } | null, hour: number): boolean {
  if (!quiet) return false
  // Quiet hours normally wrap midnight.
  return quiet.from <= quiet.to
    ? hour >= quiet.from && hour < quiet.to
    : hour >= quiet.from || hour < quiet.to
}
