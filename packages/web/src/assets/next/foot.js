// What the foot bar says: every account once with how much of each limit is
// used and when it resets, or how many have no room, and what today came to — every turn `≈ at list`, subscriptions included, beside what keys
// were actually billed. Pure, so `test/desk-foot.test.ts` holds it.

import { byText, projectsOf } from '../store.js'
import { PLAN_TIGHT, PLAN_WARM, pressureOf } from './folds.js'
import { untilSaid } from './words.js'

/** A share used, in words: whether it is close to its limit is never the colour's alone to say. */
const usedSaid = (limit, used) =>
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
const quietSaid = (limit) =>
  limit.pays === 'per-token' ? 'no limits reported' : 'no limits reported yet'

/**
 * Every account once, with all its limits together, the fullest first and one
 * that has reported nothing last — there, and never as 0%.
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
          ? [{ label: '', used: null, said: quietSaid(one), tone: 'quiet', resets: '' }]
          : [
              ...one.windows.map((window) => ({
                label: window.label,
                used: window.used,
                said: usedSaid(one, window.used),
                tone: pressureOf(window.used),
                resets: untilSaid(window.resetsAt, now).replace('starts again', 'resets'),
              })),
              ...one.reset.map((window) => ({
                label: window.label,
                used: null,
                said: 'has reset',
                tone: 'quiet',
                resets: 'not reported since',
              })),
            ],
    }))
}

/** The foot's type is mono: 0.6 of its 13px. And what the sheet draws between its words. */
const CH = 7.8
const GAP = 12

/**
 * What the foot has room for, in pixels: as many accounts as fit, then when
 * each one's limits reset, given to the fullest first. `more` is
 * how many have no room, which the foot says.
 */
export function footFits(accounts, room) {
  const sum = (parts, of) => parts.reduce((all, one) => all + of(one), 0)
  const base = (one) =>
    Math.min(200, one.name.length * CH) +
    sum(one.parts, (part) => GAP + (part.label.length + 1 + part.said.length) * CH) +
    GAP
  let shown = accounts.length
  let left = room - sum(accounts, base)
  while (left < 0 && shown > 0) {
    shown -= 1
    left = room - sum(accounts.slice(0, shown), base) - 17 * CH - GAP
  }
  const given = (cost) => {
    const fits = cost > 0 && cost <= left
    if (fits) left -= cost
    return fits
  }
  const rows = accounts.slice(0, shown)
  const times = rows.map((one) =>
    given(sum(one.parts, (part) => (part.resets === '' ? 0 : part.resets.length + 2) * CH)),
  )
  return {
    shown: rows.map((one, at) => ({ ...one, times: times[at] })),
    more: accounts.length - shown,
  }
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
 * What the extensions keep in the window's foot, as it says them: Jev's reviews
 * and what they cost today (`jev 3/1 $0.12`), Tade's own share of the machine,
 * and whatever else is turned on — each line its extension's own, and the
 * press opens its page. A line with nothing in it is left out.
 */
export function extensionsSaid(foot) {
  return (Array.isArray(foot) ? foot : [])
    .filter((one) => typeof one?.text === 'string' && one.text.trim() !== '')
    .map((one) => ({
      key: one.extension,
      said: one.text,
      tone: one.tone === 'bad' ? 'fail' : one.tone === 'warning' ? 'need' : 'quiet',
    }))
}

const GB = 1024 ** 3

/** Bytes as `12 GB` or `512 MB`. */
export function bytesSaid(bytes) {
  if (!Number.isFinite(bytes)) return ''
  if (bytes >= GB) return `${(bytes / GB).toFixed(bytes >= 10 * GB ? 0 : 1)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

/** The machine's last readings; a figure not read is left out. */
export function machineSaid(host) {
  if (!host) return null
  const parts = []
  if (typeof host.cpu === 'number') parts.push(`cpu ${Math.round(host.cpu)}%`)
  const memory = host.memory
  const share = memory?.total > 0 ? Math.round((memory.used / memory.total) * 100) : null
  if (share !== null) parts.push(`mem ${share}%`)
  const disk = host.disk
  if (disk) parts.push(`disk ${bytesSaid(disk.free)} free`)
  if (parts.length === 0) return null
  // Under a tenth free, as the resources strip warns.
  const tight = (host.cpu ?? 0) >= 90 || (share ?? 0) >= 90 || (disk && disk.free * 10 < disk.total)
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
