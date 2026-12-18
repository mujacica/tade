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
