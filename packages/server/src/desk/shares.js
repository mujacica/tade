// The server desk's Shared, in words, out of what `GET /v1/shares` answers
// (`desk-shares.ts`): what was handed to you, your own laptops' shares and whom
// each is handed to, and a diff's lines marked as a reader's page marks them.
//
// **Nothing here decides who may read what.** The server says what is shared
// with you and what you may hand on, and checks every press and every read
// whatever the page offered; this only puts those in the words of a row.
//
// Pure: no DOM, no clock, no import (`test/desk-shares-view.test.ts`).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The day a moment the server wrote falls on, as `23 Dec` (UTC, so every reader says the same day). */
export function daySaid(at) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return String(at ?? '')
  return `${when.getUTCDate()} ${MONTHS[when.getUTCMonth()]}`
}

/** How a reader may read it: `Read and comment` or `Read only`. */
export const howSaid = (one) => (one.comments ? 'Read and comment' : 'Read only')

/** What a share opens, in a few words: a document, a change, or both. */
export function opensSaid(one) {
  if (one.document !== null && one.changes) return `${one.document} and its changes`
  if (one.document !== null) return one.document
  return 'its changes'
}

/** A line under something shared with you: who handed it over, how, and until when. */
export const withYouLine = (one) =>
  [`from ${one.from}`, howSaid(one), `until ${daySaid(one.until)}`].join(' · ')

/** Why it cannot be read now, where it cannot: its laptop asleep. Null where it can. */
export const asleepSaid = (one, place = 'the laptop it lives on') =>
  one.live ? null : `${place} is not linked right now, so it cannot be read until it is.`

/** A line under one of your shares: the laptop, how, until when, and whom it is handed to. */
export function mineLine(one) {
  const people = one.people.length
  return [
    one.placeName,
    howSaid(one),
    `until ${daySaid(one.until)}`,
    people === 0 ? 'a link only' : `${people} ${people === 1 ? 'person' : 'people'}`,
  ].join(' · ')
}

/** The people a share may still be handed to: everybody offered but those it is handed to already. */
export const pickable = (people, one) =>
  people.filter((person) => !one.people.some((given) => given.to === person.id))

/** How many days a pick may be asked for, the default first: the server holds it to the same. */
export function daysOffered(days, mostDays) {
  return [...new Set([days, 1, 7, 14, mostDays])]
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= mostDays)
    .sort((a, b) => a - b)
}

/** One diff's lines, each marked as added, removed or neither: the reader's page's own rule. */
export function diffLines(words) {
  return String(words ?? '')
    .split('\n')
    .map((line) => ({
      line,
      kind:
        line.startsWith('+') && !line.startsWith('+++')
          ? 'is-add'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'is-del'
            : '',
    }))
}

/** What a refusal of a read says, by the server's status: the reader's page's own words. */
export function refusalSaid(status, why = '') {
  if (status === 404) return 'It has expired, was revoked, or is no longer shared with you.'
  if (status === 423 || status === 403) return 'It is read-only.'
  if (status === 429) return 'Too many at once: try again in a minute.'
  return `The machine it was shared from did not answer${why ? ` (${why})` : ''}. Try again in a while.`
}

/** A change's line: how many files, and how much moved. */
export function changesSaid(page) {
  if (page.all === 0) return 'Nothing has changed yet.'
  return `${page.all} file${page.all === 1 ? '' : 's'}, +${page.added} −${page.removed}`
}

/** The query a read is asked with, as a route's own. */
export const queryOf = (params) => new URLSearchParams(params).toString()
