// What the foot bar says, as the window's foot says it (`view/foot.ts`): the
// plan window with the least room and when it starts again, and what today
// came to — every turn `≈ at list`, subscriptions included, beside what keys
// were actually billed. Pure, so `test/desk-foot.test.ts` holds it.

import { projectsOf } from '../store.js'
import { pressureOf, shareSaid } from './folds.js'
import { untilSaid } from './words.js'

/**
 * The windows the foot draws, tightest first: every running window of every
 * sign-in that could say, with whose it is. A sign-in that could not say is
 * left out here — Usage says why — and so is a window that started over.
 */
export function meteredOf(limits, now, most = 2) {
  return limits
    .filter((one) => one.why === null)
    .flatMap((one) =>
      one.windows.map((window) => ({
        key: `${one.key}|${window.label}`,
        name: one.name,
        label: window.label,
        used: window.used,
        said: shareSaid(one, window.used),
        tone: pressureOf(window.used),
        resets: untilSaid(window.resetsAt, now).replace(/^starts again /, ''),
      })),
    )
    .sort((a, b) => b.used - a.used || (a.key < b.key ? -1 : 1))
    .slice(0, most)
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
