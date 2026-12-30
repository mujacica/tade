import { took } from '@tade/core/call-words'
import type { Entry } from './transcript.ts'

// When each thing in the conversation with the orchestrator was said, and how
// long what took time took — quietly.
//
// **One time per stretch, never one per line.** A time is drawn at the right
// of the line that begins a stretch: what you said, the first thing after five
// minutes of quiet, and the first line said by somebody other than whoever
// spoke last. Everything else carries its time only on demand (`times`, the
// leader then `t`), when every line gets one. A clock and never `4m ago`: a
// relative time changes every minute, and redrawing the whole conversation
// for that is a frame nobody needed (the window draws only what changed).
//
// **A duration is drawn only where it took time**: a tool call that answered
// in a second or more, a turn's whole length under its last line, and a call
// still going counting up as the turn's `thinking` does. A call read back out
// of the record keeps no end and so says nothing — never `0s`.
//
// Pure: entries in, words out. No clock: `now` is handed in.

/** Quiet longer than this starts a new stretch, as the Desk groups a thread's lines (`messagesOf`). */
export const STRETCH_MS = 5 * 60_000

/** Shorter than this is not worth saying: it would be a figure on every line. */
export const WORTH_MS = 1_000

/** Who is speaking on a line, as far as where a stretch begins is concerned. */
function voiceOf(entry: Entry): string {
  switch (entry.kind) {
    case 'you':
      return `you:${entry.from}`
    case 'said':
      return entry.by
    case 'tool':
      return entry.yours === true ? 'you' : 'orchestrator'
    default:
      return 'tade'
  }
}

/**
 * Whether the line at `index` begins a stretch, and so carries its time with
 * nobody asking. What you said always does: it is when an exchange began.
 */
export function beginsStretch(entries: readonly Entry[], index: number): boolean {
  const entry = entries[index]
  if (entry === undefined) return false
  if (entry.kind === 'you') return true
  const before = entries[index - 1]
  if (before === undefined) return true
  if (entry.at - before.at >= STRETCH_MS) return true
  return voiceOf(entry) !== voiceOf(before) && before.kind !== 'you'
}

/**
 * How long a tool call took, in words: `4m 12s` once it answered, counting up
 * while it runs. Empty where it was quick, or where its end was never seen
 * here — an empty figure, never a `0s`.
 */
export function toolTook(entry: Extract<Entry, { kind: 'tool' }>, now: number): string {
  const end = entry.state === 'running' ? now : entry.done
  if (end === undefined) return ''
  const ms = end - entry.at
  return ms >= WORTH_MS ? took(ms) : ''
}

/** A finished turn's length, as its rule under it says: `turn 11m 3s`. Empty where none was kept. */
export function turnTook(ms: number | undefined): string {
  return ms !== undefined && ms >= WORTH_MS ? `turn ${took(ms)}` : ''
}

/**
 * The whole moment, for the line the pointer is on and the foot of the
 * conversation: `14:05:12 · Tue 30 Dec`, in this machine's own zone, and
 * the call's span where it has one: `14:01:00 → 14:05:12`.
 */
export function exactlyWhen(entry: Entry): string {
  const at = new Date(entry.at)
  const two = (n: number) => String(n).padStart(2, '0')
  const clock = (when: Date) =>
    `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`
  const day = `${DAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]}`
  const span = entry.kind === 'tool' && entry.done !== undefined
  return span
    ? `${clock(at)} → ${clock(new Date(entry.done as number))} · ${day}`
    : `${clock(at)} · ${day}`
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
