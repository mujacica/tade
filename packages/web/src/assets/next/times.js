// When a line was said and how long it took, on the Desk: the window's `talk-times.ts`,
// whose comment carries why. `4m ago` here; a clock there (`test/desk-times.test.ts`).

import { took } from '../call-words.js'

/** Quiet past this starts a stretch. */
export const STRETCH_MS = 5 * 60_000

/** Shorter is not said. */
export const WORTH_MS = 1_000

/** How long ago: `just now`, `4m ago`, `3h ago`, then `Yesterday 14:05`, `Tue 14:05`, `12 Dec`. */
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

/** The whole moment for the tip, `14:05:12 · Tue 30 Dec`, with the span to `end` where given. */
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

/** How long a call took, or counting up to `now` while it runs: `''` where its end was never seen. */
export function callTook(at, end, running, now) {
  const start = Date.parse(at ?? '')
  if (Number.isNaN(start)) return ''
  const stop = running ? now : Date.parse(end ?? '')
  return Number.isNaN(stop) ? '' : spanSaid(stop - start)
}

/** The places of the lines that begin a stretch; `you(line)` always begins one. */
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

/**
 * A time as a line shows it, its whole moment a hover, a focus or a held touch
 * away (`make.js`'s `tooltipsOn`); only a time that is drawn is a keyboard stop.
 */
export function timeShown(node, at, said, exact) {
  const shown = said !== ''
  const attrs = { datetime: at, 'data-exact': shown ? exact : '', tabindex: shown ? '0' : '' }
  for (const [name, value] of Object.entries(attrs)) {
    if (value === '') node.removeAttribute(name)
    else if (node.getAttribute(name) !== value) node.setAttribute(name, value)
  }
  if (node.textContent !== said) node.textContent = said
  node.hidden = !shown
  return node
}

/** Who speaks on a line of the conversation with Tade, for where a stretch begins. */
const voiceOf = (line) =>
  line.kind === 'asked'
    ? `you:${line.from ?? ''}`
    : line.kind === 'reply' || line.kind === 'tool'
      ? 'orchestrator'
      : 'tade'

/** The conversation with Tade's items (`talk-items.js`): which begin a stretch, and so draw a time. */
export function stamp(items) {
  const said = items.filter((item) => item.line !== undefined)
  const starts = stretchStarts(
    said.map((item) => item.line),
    voiceOf,
    (line) => line.kind === 'asked',
  )
  said.forEach((item, at) => {
    item.stamp = starts.has(at)
  })
}

/** A row's time and a call's duration, and the turn's length under its last line (`talk-row.js`). */
export function timesIn(when, turn, item, now) {
  const line = item.line
  if (line === undefined) {
    when.hidden = turn.hidden = true
    return
  }
  const call = line.kind === 'tool'
  const span = call ? callTook(line.at, line.done, line.outcome === 'running', now) : ''
  const ago = item.stamp ? agoSaid(line.at, now) : ''
  const exact = exactSaid(line.at, now, call ? (line.done ?? null) : null)
  timeShown(when, line.at, [span, ago].filter((one) => one !== '').join(' · '), exact)
  const length = spanSaid(line.turn)
  turn.hidden = length === ''
  turn.textContent = length === '' ? '' : `turn ${length}`
}
