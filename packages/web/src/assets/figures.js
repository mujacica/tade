import { tokensSaid } from './call-words.js'

// Drawing a figure honestly: the rules that keep this page from lying with a
// number, and the arithmetic behind each one.
//
// **Nothing here touches the DOM**, so the offline suite imports it and runs
// the whole table (`test/figures.test.ts`). The browser cannot import a `.ts`
// file and this repository has no build step, so seven of these rules exist in
// `@tade/core` for everything that reasons about them and here for the page;
// the test runs the same table through both and asserts they agree, which is
// the pattern `client.test.ts` already uses for the connection states. Two
// copies held to agreeing, rather than a bundler for seven functions.
//
// The seven rules that are the domain's, not this file's:
//
//   `duration`      `@tade/core`'s, from `runtime.ts`
//   `runElapsed`    the same
//   `runDuration`   the same
//   `workedElapsed` the same
//   `pricedOf`      `@tade/core`'s, from `spend.ts`
//   `onPlanOf`      the same
//   `planPressure`  `@tade/core`'s, from `limits.ts`, with its two thresholds
//
// And the rules that are this file's, each of which is a way a figure could be
// wrong rather than merely ugly:
//
// - **`—` is not `$0.00`.** `UNRECORDED` means nobody said, and a nought says
//   *it was free*. They are different mornings.
// - **`~` wherever any part of a figure was estimated**, so a total made of one
//   priced run and one guessed one is marked rather than averaged into
//   confidence.
// - **`≥` wherever some of the tokens had no rate**, because a figure made of
//   the turns that could be priced is a floor and drawn as a total it is simply
//   wrong.
// - **A plan is not money.** `usdOnPlan` is what a subscription's turns would
//   have cost at list; nobody was charged it, so it is in no total and is drawn
//   below a rule with the sentence that says so.
// - **An age freezes when nothing can be asked.** An age counting up against a
//   snapshot that cannot be refreshed is the one lie this page exists to
//   prevent, so `ageSaid` takes the moment it is counting *from* and, when the
//   page is not live, that moment is the server's own last word and the age
//   carries it (`8m at 11:04`).

/**
 * A span of time the way people say it: `4s`, `12m`, `1h 20m`, `2d 3h`.
 *
 * Two units at most, because the third is never what you were asking.
 * `@tade/core`'s `duration`.
 */
export function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/** How long a current or latest run took. `@tade/core`'s `runElapsed`. */
export function runElapsed(run, now, stateSince) {
  const end = run.until ?? now ?? stateSince
  return end === null || end === undefined ? null : Math.max(0, end - run.since)
}

/** What a task has worked, from ended turns plus the turn under way. `@tade/core`'s. */
export function workedElapsed(worked, now) {
  if (worked === null || worked === undefined) return null
  const current = worked.since === null ? 0 : Math.max(0, now - worked.since)
  const ms = Math.max(0, worked.ms) + current
  return ms > 0 ? ms : null
}

/** A run's elapsed time as an agent row draws it. `@tade/core`'s `runDuration`. */
export function runDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
  return `${Math.floor(hours / 24)}d ${String(hours % 24).padStart(2, '0')}h`
}

/** Every token the task used, on the first line; never a plan's share or a label. */
export function agentTokens(spend) {
  return spend === null || spend === undefined || spend.tokens <= 0
    ? ''
    : `${tokensSaid(spend.tokens)} tok`
}

/** Worked time and any key-paid money, on the second line. */
export function agentCost(spend, elapsed = null, floor = false) {
  const time = elapsed === null ? '' : `${floor ? '≥' : ''}${runDuration(elapsed)}`
  if (spend === null || spend === undefined || spend.usd <= 0) return time
  const kinds = [spend.usdExact > 0, spend.usdEstimated > 0, spend.usdListed > 0].filter(
    Boolean,
  ).length
  const mark = kinds > 1 ? '~' : spend.usdEstimated > 0 ? '~' : spend.usdListed > 0 ? '≈' : ''
  const money = `${mark}${spend.usd >= 100 ? `$${Math.round(spend.usd)}` : `$${spend.usd.toFixed(2)}`}`
  return [time, money].filter(Boolean).join(' · ')
}

/** What a plan's own estimate is worth. `@tade/core`'s `onPlanOf`. */
export function onPlanOf(spend) {
  if (spend.usdOnPlan <= 0) return 'none'
  return spend.tokensOnPlanUnrated > 0 ? 'partly' : 'listed'
}

/**
 * Money, as it is drawn.
 *
 * `{ said, mark, why }`: the figure, the mark that qualifies it, and the word a
 * reader needs when the figure is a dash. `hasCost` is what tells *free* apart
 * from *nobody wrote it down*, and it is the whole reason this returns a word
 * for the dash rather than an empty string.
 *
 * `why` is **two words**, because it goes in a column beside a figure at 360px.
 */
export function money(spend) {
  // **Two dashes, not one.** Nobody wrote it down and nought are different
  // mornings, and a page that drew them the same way would tell somebody
  // their work cost nothing.
  if (spend === null || spend === undefined || !spend.hasCost) {
    return { said: '—', mark: '', why: 'not recorded' }
  }
  const mark = spend.usdEstimated > 0 ? '~' : ''
  return { said: `${mark}$${spend.usd.toFixed(2)}`, mark, why: '' }
}

/**
 * What a subscription's turns would have cost at list, or null for nothing to
 * say.
 *
 * **In no total**, which is the caller's job to honour. `≥` whenever some
 * of those tokens ran on a model no rate here knows, because the figure is then
 * a floor.
 */
export function onPlan(spend) {
  if (spend === null || spend === undefined) return null
  const kind = onPlanOf(spend)
  if (kind === 'none') return null
  const floor = kind === 'partly'
  return {
    said: `${floor ? '≥' : ''}$${spend.usdOnPlan.toFixed(2)}`,
    floor,
    why: 'on a plan · not in the total',
  }
}

/**
 * The age of a moment, and **the moment it is an age at**.
 *
 * `asOf` is the clock to count against: the device's own while the stream is
 * live, and **the server's last word when it is not**. So an unreachable page
 * draws `8m at 11:04` and keeps drawing it, instead of counting a dead
 * snapshot up towards an hour.
 *
 * Null in, null out: a task that has never moved has no age, and `0s` would be
 * a claim that it moved just now.
 */
export function ageSaid(at, asOf, frozen = false) {
  if (at === null || at === undefined || at === '') return null
  const was = Date.parse(at)
  if (Number.isNaN(was)) return null
  const said = duration(Math.max(0, asOf - was))
  return frozen ? `${said} at ${clockOf(new Date(asOf).toISOString())}` : said
}

/**
 * The time of day out of an ISO moment, in the reader's own zone.
 *
 * **The instant is the server's** — it came off the snapshot — so a phone with
 * a wrong clock still shows the right time here, and only the parenthesis in
 * the freshness line is computed from the device's own clock. A phone in
 * another timezone shows that instant as its own wall clock, which is the
 * correct reading of the same moment.
 */
export function clockOf(at) {
  const when = new Date(at)
  if (Number.isNaN(when.getTime())) return '—'
  const two = (n) => String(n).padStart(2, '0')
  return `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`
}

/** The same, to the minute, for a row that has no room for seconds. */
export function shortClockOf(at) {
  return clockOf(at).slice(0, 5)
}

/**
 * A moment as a person reads it on this device: how far off while it is
 * within the hour (`in 4 min`, `10 min ago`), then as the rest of the page
 * says one (`next/work.js` `momentSaid`) — the time today on this device's own
 * clock, the day as well on any other (`16:20 on Thu 3 Dec`). `now` is this
 * device's clock. Not a moment, it is left as it was.
 */
export function whenSaid(at, now) {
  const was = Date.parse(at)
  if (Number.isNaN(was)) return at
  const off = was - now
  const minutes = Math.round(Math.abs(off) / 60_000)
  if (minutes < 1) return off > 0 ? 'in a moment' : 'just now'
  if (minutes < 60) return off > 0 ? `in ${minutes} min` : `${minutes} min ago`
  const clock = shortClockOf(new Date(was).toISOString())
  if (new Date(was).toDateString() === new Date(now).toDateString()) return clock
  const day = new Date(was).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
  const year = new Date(was).getFullYear()
  return `${clock} on ${day}${year === new Date(now).getFullYear() ? '' : ` ${year}`}`
}

/** A moment a machine wrote in its words: ISO 8601 in UTC, which no person should have to read. */
const INSTANT = /\b\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z\b/g

/**
 * Words with each moment written in them read out for this device
 * (`whenSaid`): the plain screens' words come from a machine that may be in
 * another zone, so it writes instants and the device says them.
 */
export function momentsIn(words, now) {
  return typeof words === 'string' && words.includes('T')
    ? words.replace(INSTANT, (at) => whenSaid(at, now))
    : words
}

/**
 * What a sign-in is called, as the window's strip and Spend page and
 * `tade_limits` call it (`@tade/core`'s `planLabel`): `your own sign-in` for the
 * own one, `@personal` for an added account or the name its own was given —
 * never the harness, which is Tade's business and not the person's.
 *
 * A sign-in with no name of its own would read as one twice beside another:
 * there each unnamed one past the first is told apart by its place,
 * `your own sign-in #2` — which says nothing the rows do not, how many there are
 * and the order they arrive in (`plansKeyed`).
 */
export function signInLabel(row, rows) {
  const account = row.account?.words ?? null
  if (account !== null) return `@${account}`
  const unnamed = rows.filter(
    (one) => one.harness === row.harness && (one.account?.words ?? null) === null,
  )
  const at = unnamed.findIndex((one) => one.id === row.id)
  return unnamed.length < 2 || at <= 0 ? OWN : `${OWN} #${at + 1}`
}

/** The own sign-in, unnamed: as `@tade/core`'s `OWN_SIGN_IN_SAID` says it. */
const OWN = 'your own sign-in'
