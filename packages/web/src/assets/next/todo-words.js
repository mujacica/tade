// What the to-do list says of an item, in words: where it stands, when it was said, when it comes
// back. Pure (`test/desk-todos.test.ts`); `todos.js` draws the list and `todo-page.js` the one opened.

import { shortClockOf } from '../figures.js'
import { agoSaid } from './words.js'

const DAY = 86_400_000
const capital = (said) => (said === '' ? '' : said[0].toUpperCase() + said.slice(1))
const dayStart = (at) => new Date(at).setHours(0, 0, 0, 0)

/** The day of a moment: `today`, `yesterday`, `tomorrow`, `on Monday` in the week either side, else its date. */
export function daySaid(at, now) {
  const days = Math.round((dayStart(at) - dayStart(now)) / DAY)
  if (days === 0) return 'today'
  if (days === -1) return 'yesterday'
  if (days === 1) return 'tomorrow'
  const date = new Date(at)
  return Math.abs(days) < 7
    ? `on ${date.toLocaleDateString('en-GB', { weekday: 'long' })}`
    : `on ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

/** A moment whole: `today at 09:12`. */
export const whenSaid = (at, now) => `${daySaid(at, now)} at ${shortClockOf(at)}`

/** What a time to come back can be, by a press: the Inbox's own three. */
export const BRING_BACK = [
  { when: 'hour', word: 'In an hour' },
  { when: 'morning', word: 'Tomorrow 9:00' },
  { when: 'monday', word: 'Monday 9:00' },
]

/** The moment one of `BRING_BACK` is, on this device's clock. */
export function backAt(when, now) {
  if (when === 'hour') return now + 3_600_000
  const at = new Date(now)
  at.setHours(9, 0, 0, 0)
  // The next Monday, never today: today's nine o'clock may be gone.
  at.setDate(at.getDate() + (when === 'morning' ? 1 : (8 - at.getDay()) % 7 || 7))
  return at.getTime()
}

/** Its first line, and what is under it: a long line is cut there and whole below. */
export function wordsSplit(words) {
  const lines = words.trim().split('\n')
  const first = lines[0].trim()
  if (first.length <= 200) return { title: first, rest: lines.slice(1).join('\n').trim() }
  return { title: `${first.slice(0, 199).trimEnd()}…`, rest: words.trim() }
}

/** Where an item stands, `{ said, tone }`: `need`, `work`, `fail`, `done` or none. */
export function standsSaid(one, now) {
  if (one.confirmed) return { said: 'Done', tone: '' }
  if (one.until !== null) {
    const when = `${daySaid(one.until, now).replace(/^on /, '')} ${shortClockOf(one.until)}`
    if (one.until > now) return { said: `Back ${when}`, tone: '' }
    return {
      said: one.kind === 'yours' ? `Reminder, due ${when}` : `Back since ${when}`,
      tone: 'need',
    }
  }
  if (one.marks[0] === 'yours') return { said: 'Yours, no agent', tone: '' }
  const said = capital(one.marks.join(', '))
  if (one.marks.some((mark) => /stopped|red/.test(mark))) return { said, tone: 'fail' }
  if (one.part === 'working' || one.asks !== null) return { said, tone: 'work' }
  return { said, tone: /finished|merged/.test(said) ? 'done' : '' }
}

/** What a row says after where it stands: its projects where they differ, and when it was said. */
export function aboutSaid(one, many, now) {
  const at = Date.parse(one.at)
  return [many ? one.projects.join(', ') : '', agoSaid(at, now)].filter(Boolean).join(' · ')
}

/** Who asked for the opened one and when: `You said this today at 09:12`. */
export function askedSaid(one, now) {
  const when = whenSaid(Date.parse(one.said?.at ?? one.at), now)
  if (one.kind === 'yours') {
    if (one.until === null)
      return `Yours · added ${when} · ${one.work.length === 0 ? 'no agent' : 'given to Tade'}`
    const due = one.until <= now ? 'due' : 'back'
    return `Reminder · ${due} ${whenSaid(one.until, now)} · set ${daySaid(Date.parse(one.at), now)}`
  }
  if (one.kind === 'agents') return `Started by ${one.by.replace(/^agent /, '')} ${when}`
  if (one.by === 'you' || one.said !== null) return `You said this ${when}`
  return `Asked for ${when} · its message was not found`
}

/** One piece of work's state as a pill: `{ said, kind }`. */
export function stageSaid(work) {
  return (
    {
      asked: { said: 'Waiting to start', kind: '' },
      working: { said: 'Working', kind: 'is-work' },
      stopped: { said: 'Stopped before it finished', kind: 'is-fail' },
      finished: { said: 'Finished', kind: 'is-done' },
    }[work.stage] ?? { said: 'Closed', kind: '' }
  )
}

/** What its checks and its review say. `live` is the agent's own open review, where it has one. */
export function workSaid(work, live = null) {
  const review = work.reviewed ?? live
  const number = /\/(\d+)\/?$/.exec(review?.url ?? '')?.[1]
  return {
    review:
      review === null
        ? 'No review yet'
        : `Review${number === undefined ? '' : ` #${number}`}, ${review.state}`,
    url: review?.url ?? null,
    checks:
      work.tested === null
        ? 'Checks not run'
        : `Checks ${work.tested === 'passed' ? 'passed' : 'red'}`,
  }
}

/** `2 of 3 finished`. */
export function cameSaid(work) {
  const done = work.filter((one) => one.stage === 'finished' || one.reviewed?.state === 'merged')
  return `${done.length} of ${work.length} finished`
}
