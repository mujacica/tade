// When a line was said, and how long what took time took, as a conversation
// on the Desk says it — the window's `talk-times.ts`, in the page's words.
//
// **One time per stretch, never one per line.** A time goes at the right of
// the line that begins a stretch — what you said, the first thing after five
// minutes of quiet, the first line said by somebody other than whoever spoke
// last — and its whole moment is a hover, a focus or a held touch away
// (`timeShown`, `tooltipsOn`). On the line it is how long ago, `4m ago`, which
// the page moves on as it draws; the window says a clock instead, because it
// would redraw the whole conversation every minute for it.
//
// **A duration only where it took time**: a call that answered in a second or
// more, a turn's whole length under its last line, a call still going counting
// up. One whose end was never seen says nothing — never `0s`.
//
// Pure: lines in, words out. `now` is handed in (`test/desk-times.test.ts`).

import { took } from '../call-words.js'

/** Quiet longer than this starts a new stretch, as a thread groups its lines (`messagesOf`). */
export const STRETCH_MS = 5 * 60_000

/** Shorter than this is not worth saying: it would be a figure on every line. */
export const WORTH_MS = 1_000

/**
 * How long ago, as a line says it: `just now`, `4m ago`, `3h ago`, then
 * `Yesterday 14:05` and `Tue 14:05` within the week, then `12 Dec`. The day's
 * rule over the conversation already names an older day, so the clock is enough.
 */
export function agoSaid(at, now) {
  const ms = Date.parse(at ?? '')
  if (Number.isNaN(ms)) return ''
  const minutes = Math.max(0, Math.floor((now - ms) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 12) return `${hours}h ago`
  const when = new Date(ms)
  const days = Math.round(
    (new Date(now).setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 864e5,
  )
  const clock = `${two(when.getHours())}:${two(when.getMinutes())}`
  if (days === 0) return clock
  if (days === 1) return `Yesterday ${clock}`
  if (days < 7) return `${DAYS[when.getDay()]} ${clock}`
  return `${when.getDate()} ${MONTHS[when.getMonth()]}`
}

/**
 * The whole moment, for the tip: `14:05:12 · Tue 30 Dec`, the year where it is
 * not this one's, in this device's own zone. With an end, the span it took:
 * `14:01:00 → 14:05:12 · Tue 30 Dec`.
 */
export function exactSaid(at, now, end = null) {
  const ms = Date.parse(at ?? '')
  if (Number.isNaN(ms)) return ''
  const when = new Date(ms)
  const year = when.getFullYear() === new Date(now).getFullYear() ? '' : ` ${when.getFullYear()}`
  const day = `${DAYS[when.getDay()]} ${when.getDate()} ${MONTHS[when.getMonth()]}${year}`
  const stop = Date.parse(end ?? '')
  return Number.isNaN(stop)
    ? `${clockOf(when)} · ${day}`
    : `${clockOf(when)} → ${clockOf(new Date(stop))} · ${day}`
}

const two = (n) => String(n).padStart(2, '0')
const clockOf = (when) =>
  `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

/** A span in words where it is worth saying: `4m 12s`, or `''`. */
export function spanSaid(ms) {
  return Number.isFinite(ms) && ms >= WORTH_MS ? took(ms) : ''
}

/**
 * How long a call took, from its start and its end, or counting up to `now`
 * while it runs. `''` where it was quick, or where its end was never seen.
 */
export function callTook(at, end, running, now) {
  const start = Date.parse(at ?? '')
  if (Number.isNaN(start)) return ''
  const stop = running ? now : Date.parse(end ?? '')
  return Number.isNaN(stop) ? '' : spanSaid(stop - start)
}

/**
 * Which lines begin a stretch, by their place: a time goes on each of those.
 * `voice(line)` is who speaks on one; `you(line)` whether it is what you said,
 * which always begins one.
 */
export function stretchStarts(lines, voice, you = () => false) {
  const out = new Set()
  for (const [at, line] of lines.entries()) {
    const before = lines[at - 1]
    const ms = Date.parse(line.at ?? '')
    if (Number.isNaN(ms)) continue
    const was = before === undefined ? Number.NaN : Date.parse(before.at ?? '')
    if (before === undefined || you(line) || Number.isNaN(was) || ms - was >= STRETCH_MS)
      out.add(at)
    else if (voice(line) !== voice(before) && !you(before)) out.add(at)
  }
  return out
}
