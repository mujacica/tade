// What the foot bar says: one account at a time, each of its limits a bar and
// a share, stepped through with ‹ ›, and what today came to — every turn
// `≈ at list`, subscriptions included, beside what keys were actually billed.
// What a share means in words is the screen reader's and the card's
// (`foot-card.js`). Pure, so `test/desk-foot.test.ts` holds it.

import { duration } from '../figures.js'
import { byText, projectsOf } from '../store.js'
import { PLAN_TIGHT, PLAN_WARM, pressureOf } from './folds.js'
import { untilSaid } from './words.js'

/** A share used, in words: whether it is close to its limit is never the colour's alone to say. */
const usedSpoken = (limit, used) =>
  `${limit.remembered ? 'at least ' : ''}${used}% used${
    used >= 100
      ? ', full'
      : used >= PLAN_TIGHT
        ? ', nearly full'
        : used >= PLAN_WARM
          ? ', filling up'
          : ''
  }`

/** An account with nothing reported: a plan's is still to come, a key may have none. */
const quietSpoken = (limit) =>
  limit.pays === 'per-token' ? 'no limits reported' : 'no limits reported yet'

/**
 * Every account once, with all its limits together, the fullest first and one
 * that has reported nothing last — there as `—`, and never as 0%. `said` is
 * what the bar's label shows (`≥` where a remembered share is a floor),
 * `spoken` the words a screen reader is told.
 */
export function accountsSaid(limits, now) {
  const fullest = (one) => Math.max(-1, ...one.windows.map((window) => window.used))
  return [...limits]
    .sort(
      (a, b) =>
        Number(a.why !== null) - Number(b.why !== null) ||
        fullest(b) - fullest(a) ||
        byText(a.name, b.name),
    )
    .map((one) => ({
      key: one.key,
      name: one.name,
      known: one.why === null,
      why: one.why ?? '',
      parts:
        one.why !== null
          ? [
              {
                label: '',
                used: null,
                said: '—',
                spoken: quietSpoken(one),
                tone: 'quiet',
                resets: '',
              },
            ]
          : [
              ...one.windows.map((window) => ({
                label: window.label,
                used: window.used,
                said: `${one.remembered ? '≥' : ''}${window.used}%`,
                spoken: usedSpoken(one, window.used),
                tone: pressureOf(window.used),
                resets: untilSaid(window.resetsAt, now).replace('starts again', 'resets'),
              })),
              ...one.reset.map((window) => ({
                label: window.label,
                used: null,
                said: '—',
                spoken: 'has reset',
                tone: 'quiet',
                resets: 'not reported since',
              })),
            ],
    }))
}

/**
 * The account in view: the one chosen while it is still there, else the first
 * (the fullest), and `by` steps round from it either way. Null with none.
 */
export function accountIn(accounts, key, by = 0) {
  const n = accounts.length
  if (n === 0) return null
  const at = Math.max(
    0,
    accounts.findIndex((one) => one.key === key),
  )
  return accounts[(((at + by) % n) + n) % n]
}

/** One account in words, for whoever cannot see its bars: each limit and when it resets. */
export function accountSpoken(one) {
  const parts = one.parts.map((part) =>
    [`${part.label} ${part.spoken}`.trim(), part.resets].filter(Boolean).join(', '),
  )
  return `${one.name}: ${parts.join('; ')}`
}

/**
 * Which of the foot's pieces have room, as booleans in their DOM order. Every
 * piece is measured whole; a lower `priority` gives way first, and `fixed`
 * pieces (the spacer) are never given up. `shown: false` is a piece with no
 * answer, or one put away because the page is not connected. The gap is counted
 * between every two pieces left, including a zero-width spacer, so neighbours
 * never touch. If even the most important piece is wider than the room, it goes
 * whole too rather than being cut or overlapping the next one.
 */
export function footFits(pieces, room, gap = 0) {
  const kept = pieces.map((one) => one.shown !== false)
  const needed = () =>
    pieces.reduce((sum, one, at) => sum + (kept[at] ? one.width : 0), 0) +
    Math.max(0, kept.filter(Boolean).length - 1) * gap
  while (needed() > room) {
    let give = -1
    for (let at = 0; at < pieces.length; at++) {
      const one = pieces[at]
      if (!kept[at] || one.fixed === true) continue
      if (give < 0 || one.priority < pieces[give].priority) give = at
    }
    if (give < 0) break
    kept[give] = false
  }
  return kept
}

const ZERO = {
  usd: 0,
  usdExact: 0,
  usdEstimated: 0,
  usdListed: 0,
  usdAtList: 0,
  usdOnPlan: 0,
  tokens: 0,
  tokensOnPlan: 0,
  tokensUnpriced: 0,
  tokensOnPlanUnrated: 0,
  tokensAtListUnrated: 0,
  hasCost: false,
}

/**
 * The machine-wide fold the terminal reads. Only an older Tade, which sends no
 * such fold, sums its open project rows; that fallback is a floor where a
 * project has not said its day. Null where nothing has said anything.
 */
export function todayOf(store) {
  const apiKeys = Array.isArray(store.apiKeys) ? store.apiKeys : []
  if (store.spendToday !== undefined) {
    if (store.spendToday === null)
      return apiKeys.length === 0 ? null : { spend: { ...ZERO }, floor: false, apiKeys }
    return { spend: store.spendToday, floor: false, apiKeys }
  }
  const days = projectsOf(store).map((row) => row.desk?.today ?? null)
  const said = days.filter((one) => one !== null)
  if (said.length === 0 && apiKeys.length === 0) return null
  const sum = { ...ZERO }
  for (const one of said)
    for (const key of Object.keys(ZERO))
      sum[key] = key === 'hasCost' ? sum.hasCost || one.hasCost : sum[key] + (one[key] ?? 0)
  return { spend: sum, floor: said.length < days.length, apiKeys }
}

/**
 * Today in words: `≈$41.20 at list` for every turn, subscriptions included,
 * then `$2.84 billed` for what keys cost. A plan-only day is `$0.00 billed`;
 * a day with no work has no figure. The first API key follows in its own words.
 */
export function todaySaid(today) {
  if (today === null) return { list: '', billed: '' }
  const at = today.floor ? '≥' : ''
  const spend = today.spend
  const total = spend.usdAtList
  const list =
    typeof total === 'number' && total > 0
      ? `${at}${spend.tokensAtListUnrated > 0 ? '≥' : ''}≈$${total.toFixed(2)} at list`
      : ''
  const worked = spend.hasCost || spend.tokens > 0 || list !== ''
  let billed = ''
  if (worked) {
    const kinds = [spend.usdExact > 0, spend.usdEstimated > 0, spend.usdListed > 0].filter(
      Boolean,
    ).length
    const mark = kinds > 1 ? '~' : spend.usdEstimated > 0 ? '~' : spend.usdListed > 0 ? '≈' : ''
    const unpriced = spend.tokensUnpriced > (spend.tokensOnPlan ?? 0)
    // A plan-only day prints the nought it recorded, never one written here.
    const paid = !spend.hasCost && unpriced ? '—' : `${mark}$${spend.usd.toFixed(2)}`
    billed = `${at}${paid} billed`
  }
  const keys = apiKeysSaid(today.apiKeys)
    .map((one) => one.said)
    .join(' · ')
  return { list, billed: [billed, keys].filter((one) => one !== '').join(' · ') }
}

/** One line for a key actually set and used; the provider's own reading stays on Usage. */
export function apiKeysSaid(rows, most = 1) {
  return (Array.isArray(rows) ? rows : []).slice(0, most).map((one) => ({
    key: one.id,
    said: `${one.provider} · ${one.tokens} · ${one.today} today · ${one.week} 7d`,
    tone: one.problem === null ? 'quiet' : 'need',
  }))
}

/**
 * What a foot line is, said where somebody rests on it: Jev's figures are
 * counts with their words already (`jev 3 read · 1 flagged $0.12`), and the
 * card says what each counts and whose page the press opens.
 */
const EXTENSION_TIPS = {
  jev: 'Jev today: changes it read · findings it flagged · what reading them cost. Opens its page',
  resources: "Tade's own share of the machine: processors · memory · disk free. Opens its page",
}

/**
 * What the extensions keep in the window's foot, as it says them: Jev's reviews
 * and what they cost today (`jev 3 read · 1 flagged $0.12`), Tade's own share of
 * the machine, and whatever else is turned on — each line its extension's own,
 * with a card saying what it is (`tip`), and the press opens its page. A line
 * with nothing in it is left out.
 */
export function extensionsSaid(foot) {
  return (Array.isArray(foot) ? foot : [])
    .filter((one) => typeof one?.text === 'string' && one.text.trim() !== '')
    .map((one) => ({
      key: one.extension,
      said: one.text,
      tip: EXTENSION_TIPS[one.extension] ?? `${one.extension}: opens its page`,
      tone: one.tone === 'bad' ? 'fail' : one.tone === 'warning' ? 'need' : 'quiet',
    }))
}

/**
 * The orchestrator's background jobs, counted as the window's strip counts them
 * (`⧗ 2 in background`, `@tade/core`'s `jobsCountSaid`), and each with its age
 * for the card and the conversation. Null with none running: never a nought.
 */
export function backgroundSaid(jobs, now) {
  const running = Array.isArray(jobs) ? jobs : []
  if (running.length === 0) return null
  const each = running.map((one) => {
    const at = Date.parse(one.at)
    const age = Number.isNaN(at) ? '' : duration(now - at)
    return { id: one.id, what: one.what || one.id, kind: one.kind, age }
  })
  const listed = each
    .map((one) => [one.what, one.kind, one.age].filter(Boolean).join(' · '))
    .join('; ')
  return {
    said: `⧗ ${running.length} in background`,
    tip: `Running in the background, the orchestrator told when each ends: ${listed}`,
    each,
  }
}

const GB = 1024 ** 3

/** Bytes as `12 GB` or `512 MB`. */
export function bytesSaid(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

/** The machine's last readings, free disk always among them; a figure not read is left out. */
export function machineSaid(host) {
  if (!host) return null
  const parts = []
  if (typeof host.cpu === 'number') parts.push(`cpu ${Math.round(host.cpu)}%`)
  const memory = host.memory
  const share = memory?.total > 0 ? Math.round((memory.used / memory.total) * 100) : 0
  if (memory?.total > 0) parts.push(`mem ${share}%`)
  const disk = host.disk
  if (disk) parts.push(`disk ${bytesSaid(disk.free)} free`)
  if (parts.length === 0) return null
  const tight = host.cpu >= 90 || share >= 90 || (disk && disk.free * 10 < disk.total)
  return { said: parts.join(' · '), tone: tight ? 'need' : 'quiet' }
}

/** No connection word while live; a warning otherwise. */
export function liveSaid(how, fresh, clock) {
  if (how === 'live') return ''
  const at = fresh === null ? null : clock(fresh.at)
  if (how === 'stale') return at === null ? 'Old snapshot' : `Old snapshot, as of ${at}`
  if (how === 'connecting') return 'Connecting…'
  return at === null ? 'Not connected' : `Not connected since ${at}`
}
