import {
  type InboxPulse,
  inboxCounts,
  inboxParts,
  type RailLine,
  type Waiting,
  type WaitingGroup,
  waitingCounts,
} from '@tade/core/pure'
import type { Frame } from '../frame.ts'
import type { Skin } from '../skin.ts'

// The Inbox's tile at the top of the rail (`view/rail.ts`): whether anything
// waits on you, said by its colour before a word of it is read.
//
// Two colours, because there are two answers to the one question the tile is
// there for. **Amber** — Tade's own — while nothing waits on you: all clear,
// or the orchestrator is deciding something first and Tade is on it. **Violet**
// — the colour every surface says "waiting on you" in — the moment something
// does, with its count in the box. Within each, a second step says the rest:
//
// - `clear`: nothing waits on anybody. Amber, a `✓`, no edge.
// - `tade`: nothing on you, but the orchestrator has something to decide
//   first. Amber, its `◆` (`waitingGlyph`), and the amber edge that breathes
//   while Tade is at work — it is going, not asking.
// - `new`: something waits on you you have not looked at. The bright violet,
//   the count, the violet edge; steady, but for a pulse when it arrives and a
//   softer one every few minutes it goes unseen (`inboxPulseAt`, `PULSE_TONES`)
//   — a steady violet was easy to miss, and these are brief and then settle.
// - `seen`: something waits on you, and you have seen all of it. The same
//   count on a deeper violet, so the tile settles once you have looked
//   without ever reading as nothing.
//
// Pure: the items in, the tile's face out.

/** How the Inbox stands, as its tile draws it. */
export type InboxMood = 'clear' | 'tade' | 'seen' | 'new'

/**
 * The ground each mood is painted on, as xterm-256 numbers: Tade's amber (214)
 * for the two that ask nothing of you, the violet that waits on you (176) for
 * what is new and a step deeper (133) once seen. None is a `MACHINE_TONES`
 * tone, so the Inbox is never mistaken for a machine.
 */
export const INBOX_TONES: Readonly<Record<InboxMood, number>> = {
  clear: 214,
  tade: 214,
  new: 176,
  seen: 133,
}

/**
 * The ground a pulse paints the tile, at its bright half and its dim half: an
 * arrival lifts to a pale violet (219), a reminder only steps between the
 * violet and its deeper step, so the second is softer than the first. Neither
 * is a `MACHINE_TONES` tone.
 */
export const PULSE_TONES: Readonly<Record<InboxPulse['kind'], { bright: number; dim: number }>> = {
  arrival: { bright: 219, dim: 133 },
  reminder: { bright: 176, dim: 133 },
}

/** Which mood the items add up to: what waits on you first, then what Tade is deciding. */
export function inboxMood(items: readonly Waiting[]): InboxMood {
  const counts = waitingCounts(items)
  if (counts.total > 0) return counts.unseen > 0 ? 'new' : 'seen'
  return items.some((one) => one.owner === 'orchestrator') ? 'tade' : 'clear'
}

/** What the tile shows: its label, its ground and its edge. The line under its name is `inboxLine`. */
export interface InboxFace {
  mood: InboxMood
  label: string
  tone: number
  edge: 'waiting' | 'busy' | null
  /** At the dim half of a pulse: the edge drawn a step down, as working breathes. */
  dim: boolean
}

/** The Inbox's tile, from the frame's items (`frame.waiting`). */
export function inboxFace(frame: Pick<Frame, 'waiting' | 'inboxPulse'>): InboxFace {
  const items = frame.waiting ?? []
  const mood = inboxMood(items)
  const counts = waitingCounts(items)
  const tone = INBOX_TONES[mood]
  if (mood === 'clear') return { mood, label: '✓', tone, edge: null, dim: false }
  if (mood === 'tade') return { mood, label: '◆', tone, edge: 'busy', dim: false }
  const label = counts.total > 99 ? '99' : String(counts.total)
  // Only what is new pulses: what you have seen all of has nothing to call you for.
  const pulse = mood === 'new' ? (frame.inboxPulse ?? null) : null
  if (pulse === null) return { mood, label, tone, edge: 'waiting', dim: false }
  const tones = PULSE_TONES[pulse.kind]
  return {
    mood,
    label,
    tone: pulse.bright ? tones.bright : tones.dim,
    edge: 'waiting',
    dim: !pulse.bright,
  }
}

/**
 * The line under the Inbox's name, in `room` columns: what is in it, by group,
 * on every machine — `2 questions · 1 document`, `2 need you` where the kinds
 * do not fit, `clear` where nothing is (`@tade/core`'s `inboxParts`, which the
 * away view's tile says too).
 */
export function inboxLine(frame: Pick<Frame, 'waiting'>, room: number): RailLine<WaitingGroup> {
  return inboxParts(inboxCounts(frame.waiting ?? []), room)
}

/** The tone each group is said in: violet what asks you, red what went wrong, amber Tade's. */
export function inboxPaint(group: WaitingGroup | null, skin: Skin): (text: string) => string {
  if (group === 'red' || group === 'stuck') return skin.bad
  if (group === 'tade') return skin.busy
  return group === null ? skin.hint : skin.waiting
}
