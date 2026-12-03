// What the bars say about how the page stands to the machine.
//
// **The freshness line is the most important thing on the page**, and this is
// why: when the stream drops, every row keeps its last state and the page gains
// one bar. No row changes glyph, no count changes, nothing becomes nought.
// *Unreachable is never stopped* — a sleeping laptop runs nothing, and a page
// that drew `0 working` because it could not ask would be lying about
// somebody's morning.

import { clockOf, duration } from './figures.js'
import { backoffAt } from './live.js'

/**
 * What the bars say, as a pure function of how the page stands.
 *
 * Held apart from the drawing so a test can read it: the hardest thing to get
 * right here is that an unreachable page **says when it was last true** and
 * never says that nothing is running.
 */
export function barsFor(standing, connection, store, now, tries, extra = []) {
  const said = [...extra]
  const at = store.fresh === null ? '—' : clockOf(store.fresh.at)
  if (standing === 'reconnecting') {
    said.push({
      key: 'reconnecting',
      tone: 'is-stale',
      glyph: '◴',
      lead: 'Reconnecting.',
      under: `Nothing here is newer than ${at}. Trying again in ${duration(backoffAt(tries))}.`,
    })
  }
  if (standing === 'unreachable') {
    said.push({
      key: 'unreachable',
      tone: 'is-gone',
      glyph: '○',
      lead: `Unreachable since ${at}.`,
      // The sentence this bar exists for. Nothing here is nought, empty or
      // stopped: what is on screen is the last thing that was known to be
      // true, and it could not be asked again.
      under:
        'The machine may be asleep, or Tade may be closed. What is below is the last thing this device was told — not what is happening now.',
    })
  }
  if (standing === 'closed') {
    said.push({
      key: 'closed',
      glyph: '⏸',
      lead: connection.why,
      under: `Nothing here is newer than ${at}.`,
    })
  }
  void now
  return said
}

/** How long before a session ends the page starts saying so. */
export const ENDING_WARNS_MS = 3 * 24 * 60 * 60 * 1000

/**
 * The bar for a session about to run out, or null — pure, so a test holds it.
 *
 * A phone that is signed out in the middle of a trip, with nothing having
 * said so, is a phone somebody has to walk back to the machine for. Three
 * days ahead, a bar with the time left; past the end, nothing, because the
 * next read answers `401` and the page is the pairing screen anyway.
 */
export function endingBar(until, now) {
  const ends = typeof until === 'string' ? Date.parse(until) : Number.NaN
  if (Number.isNaN(ends) || ends <= now || ends - now > ENDING_WARNS_MS) return null
  return {
    key: 'ending',
    tone: 'is-stale',
    glyph: '◷',
    lead: `Signs out in ${duration(ends - now)}`,
    under: 'Pair this device again at the machine before then to carry on without a gap.',
  }
}
