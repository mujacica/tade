import type { Waiting } from './waiting.ts'

// When the Inbox asks for your eye, for every surface that draws it: the
// window's tile on the rail, and the away view's title, favicon and browser
// notification. One rule, so a phone and the window never disagree about
// whether something just arrived.
//
// A steady violet is easy to miss, and a tile that never stops moving is
// noise. So it moves only at two moments, each brief, then settles:
//
// - **Arrival**: something starts waiting on *you* that this surface had not
//   seen waiting. A pulse of `ARRIVAL_MS`, and it rings once — a desktop
//   notification or a bell, where the level allows (`ring`).
// - **Reminder**: something has waited on you unseen for `REMIND_MS` since the
//   last pulse. A softer pulse of `REMINDER_MS`; it never rings, because a
//   sound every few minutes is what gets a setting turned off.
//
// Nothing moves for what waits on the orchestrator (`waitsOnPerson`), for what
// you have seen (`Waiting.seen`), or while you are looking at the Inbox: then
// any pulse stops and the reminder's clock starts again from now. The first
// step only learns what is already there — opening a surface is not an
// arrival — though what it found unseen is reminded of in turn.
//
// Pure: no I/O, no clock reads (take `now`), no async. And **no import but of
// types**: the away view and the Server desk run a copy of this in a browser
// (`packages/web/src/assets/inbox-attention.js`, where no `.ts` may be), held
// to it step for step by `packages/web/test/inbox-attention-copy.test.ts` — so
// it says `seenMark` and `waitsOnPerson` again rather than reach for them.

/** What an item must say for its attention: the fields of `Waiting` read here. */
export type Attended = Pick<Waiting, 'key' | 'rev' | 'owner' | 'seen'>

/** `seenMark`: an item at its revision, so a changed one is news again. */
export const attendedMark = (item: Pick<Waiting, 'key' | 'rev'>): string =>
  `${item.key}@${item.rev}`

/** How loud the Inbox may be: all of it, on screen only, or a steady tile. */
export const INBOX_ATTENTION = ['full', 'quiet', 'off'] as const
export type InboxAttentionLevel = (typeof INBOX_ATTENTION)[number]

/** How long an arrival pulses before it settles to steady. */
export const ARRIVAL_MS = 4_000
/** How long a reminder pulses: shorter than an arrival, and softer where drawn. */
export const REMINDER_MS = 1_500
/** How long something waits unseen after the last pulse before it is reminded of. */
export const REMIND_MS = 5 * 60_000
/** Half a pulse's beat: bright for this long, then dim for this long. */
export const PULSE_BEAT_MS = 500

/** What a surface remembers between steps: nothing else, and nothing written down. */
export interface InboxAttention {
  /** The unseen items waiting on you at the last step, by `seenMark`. */
  known: readonly string[]
  /** When the last pulse began, or when the reminder's clock last started over. */
  since: number
  /** The pulse going on, or the last one: which kind, from when. */
  pulse: { kind: 'arrival' | 'reminder'; at: number } | null
}

/** What one step is told: the items as they stand, and where you are. */
export interface InboxAttentionInput<T extends Attended = Waiting> {
  items: readonly T[]
  now: number
  /** You are looking at the Inbox now: its list on a screen you are in front of. */
  looking: boolean
  level: InboxAttentionLevel
}

/** What one step answers. */
export interface InboxAttentionStep<T extends Attended = Waiting> {
  next: InboxAttention
  /**
   * What just arrived and is worth ringing for — a notification or a bell —
   * oldest first: empty unless the level is `full`, never for a reminder.
   */
  ring: T[]
}

/** The unseen items that wait on you: the only ones that ever ask for your eye. */
export function unseenOnYou<T extends Attended>(items: readonly T[]): T[] {
  return items.filter((one) => one.owner === 'person' && !one.seen)
}

/**
 * One step: what changed since the last (`prev`, null for the first), and
 * whether that is a pulse or a ring.
 */
export function inboxAttention<T extends Attended = Waiting>(
  prev: InboxAttention | null,
  input: InboxAttentionInput<T>,
): InboxAttentionStep<T> {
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

/** How a pulse looks at a moment: which kind, and whether at its bright or dim half. */
export interface InboxPulse {
  kind: 'arrival' | 'reminder'
  bright: boolean
}

/** The pulse at `now`, or null once it has run its course (or there is none). */
export function inboxPulseAt(state: InboxAttention | null, now: number): InboxPulse | null {
  const pulse = state?.pulse
  if (!pulse) return null
  const into = now - pulse.at
  const lasts = pulse.kind === 'arrival' ? ARRIVAL_MS : REMINDER_MS
  if (into < 0 || into >= lasts) return null
  return { kind: pulse.kind, bright: Math.floor(into / PULSE_BEAT_MS) % 2 === 0 }
}
