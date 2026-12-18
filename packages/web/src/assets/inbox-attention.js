// When the Inbox asks for your eye, in a browser: `@tade/core`'s
// `inbox-attention.ts`, said again without its types because nothing under
// `assets/` may be a `.ts` file (`assets.ts`). The window, the away view and
// the Server desk decide attention with the same step: something new waiting
// on you pulses and rings, something left unseen is reminded of with a softer
// pulse every few minutes, and nothing moves for the orchestrator's, for what
// was seen, or while the Inbox is in front of you.
//
// **A copy, held to the original**: `test/inbox-attention-copy.test.ts` runs
// both over the same sequences and fails on the first step they answer apart.
// Change the core file, then this one.

export const INBOX_ATTENTION = ['full', 'quiet', 'off']
export const ARRIVAL_MS = 4_000
export const REMINDER_MS = 1_500
export const REMIND_MS = 5 * 60_000
export const PULSE_BEAT_MS = 500

/** An item at its revision, so a changed one is news again (`seenMark`). */
export const attendedMark = (item) => `${item.key}@${item.rev}`

/** The unseen items that wait on you: the only ones that ever ask for your eye. */
export function unseenOnYou(items) {
  return items.filter((one) => one.owner === 'person' && !one.seen)
}

/**
 * One step: `prev` (null for the first) and `{ items, now, looking, level }`
 * in, `{ next, ring }` out — `ring` what just arrived worth a notification.
 */
export function inboxAttention(prev, input) {
  const { now, looking, level } = input
  const unseen = unseenOnYou(input.items)
  const known = unseen.map(attendedMark)
  if (prev === null) return { next: { known, since: now, pulse: null }, ring: [] }
  if (level === 'off' || looking || unseen.length === 0)
    return { next: { known, since: now, pulse: null }, ring: [] }
  const was = new Set(prev.known)
  const arrived = unseen.filter((one) => !was.has(attendedMark(one)))
  if (arrived.length > 0) {
    return {
      next: { known, since: now, pulse: { kind: 'arrival', at: now } },
      ring: level === 'full' ? arrived : [],
    }
  }
  if (now - prev.since >= REMIND_MS)
    return { next: { known, since: now, pulse: { kind: 'reminder', at: now } }, ring: [] }
  return { next: { ...prev, known }, ring: [] }
}

/** The pulse at `now` — `{ kind, bright }` — or null once it has run its course. */
export function inboxPulseAt(state, now) {
  const pulse = state?.pulse
  if (!pulse) return null
  const into = now - pulse.at
  const lasts = pulse.kind === 'arrival' ? ARRIVAL_MS : REMINDER_MS
  if (into < 0 || into >= lasts) return null
  return { kind: pulse.kind, bright: Math.floor(into / PULSE_BEAT_MS) % 2 === 0 }
}
