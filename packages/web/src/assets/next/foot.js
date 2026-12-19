// What the foot bar says, as the window's foot says it (`view/foot.ts`): the
// plan window with the least room and when it starts again, and what today
// came to — a plan's turns `≈ at list`, never added to what somebody was
// billed. Pure, so `test/desk-foot.test.ts` holds it.

import { money, onPlan } from '../figures.js'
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
  usdOnPlan: 0,
  tokens: 0,
  tokensUnpriced: 0,
  tokensOnPlanUnrated: 0,
  hasCost: false,
}

/**
 * Today across every open project: each kind of figure added to its own kind,
 * never one into another, and `floor` where a project has not said its day yet,
 * so the sum is at least that. Null where no project has said anything.
 */
export function todayOf(store) {
  const days = projectsOf(store).map((row) => row.desk?.today ?? null)
  const said = days.filter((one) => one !== null)
  if (said.length === 0) return null
  const sum = { ...ZERO }
  for (const one of said)
    for (const key of Object.keys(ZERO))
      sum[key] = key === 'hasCost' ? sum.hasCost || one.hasCost : sum[key] + (one[key] ?? 0)
  return { spend: sum, floor: said.length < days.length }
}

/**
 * Today in words: `≈$41.20 at list` for what plans paid for, `$2.84 billed`
 * for what somebody was charged, both where there are both. Nothing where the
 * day has no figure — never `$0.00`.
 */
export function todaySaid(today) {
  if (today === null) return { list: '', billed: '' }
  const at = today.floor ? '≥' : ''
  const plan = onPlan(today.spend)
  const list = plan === null ? '' : `${at}≈${plan.said.replace('≥', '')} at list`
  const paid = money(today.spend)
  const billed = today.spend.usd > 0 && paid.said !== '—' ? `${at}${paid.said} billed` : ''
  return { list, billed }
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

/**
 * The whole machine, as its watch last looked (`host`): how busy its
 * processors are and how much of its memory is used, `cpu 23% · mem 71%`.
 * Nothing where it has not looked — never a nought for a figure nobody read.
 */
export function machineSaid(host) {
  if (host === null || host === undefined) return null
  const parts = []
  if (typeof host.cpu === 'number') parts.push(`cpu ${Math.round(host.cpu)}%`)
  const memory = host.memory
  const share =
    memory !== null && memory !== undefined && memory.total > 0
      ? Math.round((memory.used / memory.total) * 100)
      : null
  if (share !== null) parts.push(`mem ${share}%`)
  if (parts.length === 0) return null
  const tight = (host.cpu ?? 0) >= 90 || (share ?? 0) >= 90
  return { said: parts.join(' · '), tone: tight ? 'need' : 'quiet' }
}
