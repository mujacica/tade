import {
  USAGE_BARS_MOST,
  USAGE_BY,
  USAGE_PLANS_MOST,
  USAGE_ROWS_MOST,
  type UsageBy,
  UsageSaid,
  type UsageWindow,
  usageAsked,
} from '@tade/protocol/usage'
import type { WebUsageReads } from '@tade/web/reads'
import {
  SPEND_BY,
  SPEND_WINDOWS,
  type SpendBy,
  type SpendView,
  type SpendWindow,
} from '../spend.ts'

// What the agents used and what it cost over a window, as `tade/1` reads it
// (`usage`, `@tade/protocol`'s `usage.ts`): **the Spend panel's own fold** — the
// very `spendView` away's Usage page draws its board from (`usageNow`) — said in
// the protocol's words. Nothing is counted here: every figure is the fold's, and
// the three kinds of money, a plan's list-price figure and its shares stay apart
// as the fold keeps them.

/** The protocol's names for the panel's windows: `7d` is the panel's `week`. */
const WINDOWS: Readonly<Record<UsageWindow, SpendWindow>> = {
  today: 'today',
  open: 'window',
  '7d': 'week',
  '30d': 'month',
  all: 'all',
}

/** The protocol's `usage` read over the Spend panel's fold: null where the journal is not read yet. */
export function usageReads(
  read: (window: SpendWindow, by: SpendBy) => SpendView | null,
): WebUsageReads {
  return {
    async read(query, most) {
      const asked = usageAsked({ task: 'here', query, n: null })
      if (asked === null) return null
      const said = usageSaid(asked.window, asked.by, read(WINDOWS[asked.window], asked.by))
      return JSON.stringify(fitted(said, most))
    },
  }
}

/** The tabs, in the panel's own words, under the protocol's names. */
function tabs(): Pick<UsageSaid, 'windows' | 'bys'> {
  const named = Object.entries(WINDOWS) as [UsageWindow, SpendWindow][]
  return {
    windows: named.map(([id, panel]) => ({
      id,
      label: SPEND_WINDOWS.find((one) => one.id === panel)?.label ?? id,
    })),
    bys: USAGE_BY.map((id) => ({
      id,
      label: SPEND_BY.find((one) => one.id === id)?.label ?? id,
    })),
  }
}

const nonneg = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0)
const share = (n: number): number => Math.min(1, nonneg(n))

/** One fold as the protocol says it: the panel's figures, within its caps. */
export function usageSaid(window: UsageWindow, by: UsageBy, view: SpendView | null): UsageSaid {
  const over = SPEND_WINDOWS.find((one) => one.id === WINDOWS[window])?.over ?? ''
  if (view === null)
    return { ...nothing(window, by, over), why: 'Tade has not read its journal yet' }
  const runtime = (one: SpendView['runtime']) => ({
    ms: nonneg(one.ms),
    runs: Math.trunc(nonneg(one.runs)),
    running: one.running,
    workingMs: nonneg(one.workingMs),
    workingUnknown: Math.trunc(nonneg(one.workingUnknown)),
  })
  const rows = view.rows.slice(0, USAGE_ROWS_MOST).map((one) => ({
    label: one.label.slice(0, 300),
    kind: one.kind,
    model: one.model?.slice(0, 300) ?? null,
    tokens: nonneg(one.tokens),
    usd: nonneg(one.usd),
    usdExact: nonneg(one.usdExact),
    usdEstimated: nonneg(one.usdEstimated),
    usdListed: nonneg(one.usdListed),
    priced: one.priced,
    usdOnPlan: nonneg(one.usdOnPlan),
    onPlan: one.onPlan,
    runtime: one.runtime === null ? null : runtime(one.runtime),
    share: share(one.share),
  }))
  const bars = (all: SpendView['days']) =>
    all
      .slice(-USAGE_BARS_MOST)
      .map((one) => ({ at: Math.trunc(nonneg(one.at)), tokens: nonneg(one.tokens) }))
  const out: UsageSaid = {
    window,
    by,
    ...tabs(),
    over,
    tokens: nonneg(view.tokens),
    usd: nonneg(view.usd),
    usdExact: nonneg(view.usdExact),
    usdEstimated: nonneg(view.usdEstimated),
    usdListed: nonneg(view.usdListed),
    priced: view.priced,
    hasCost: view.hasCost,
    tokensUnpriced: nonneg(view.tokensUnpriced),
    usdOnPlan: nonneg(view.usdOnPlan),
    onPlan: view.onPlan,
    usdAtList: nonneg(view.usdAtList),
    listPrice: view.listPrice,
    tokensAtListUnrated: nonneg(view.tokensAtListUnrated),
    runtime: runtime(view.runtime),
    rows,
    more: view.rows.length - rows.length,
    split: {
      cacheRead: nonneg(view.split.cacheRead),
      cacheWrite: nonneg(view.split.cacheWrite),
      output: nonneg(view.split.output),
      input: nonneg(view.split.input),
      unsplit: nonneg(view.split.unsplit),
      fromCache: view.split.fromCache === null ? null : share(view.split.fromCache),
    },
    days: bars(view.days),
    hours: bars(view.hours).slice(-48),
    led:
      view.led === null
        ? null
        : {
            labels: view.led.labels.slice(0, 20).map((one) => one.slice(0, 300)),
            share: share(view.led.share),
          },
    activity: { ...view.activity, longestTurnMs: view.activity.longestTurnMs },
    plans: view.plan.slice(0, USAGE_PLANS_MOST).map((one) => ({
      label: one.label.slice(0, 300),
      windows: one.windows.slice(0, 8).map((each) => ({
        label: each.label.slice(0, 80),
        used: nonneg(each.used),
        resetsIn: each.resetsIn === null ? null : nonneg(each.resetsIn),
      })),
      saidAgo: one.saidAgo === null ? null : nonneg(one.saidAgo),
      remembered: one.remembered === true,
      reset: (one.reset ?? [])
        .slice(0, 8)
        .map((each) => ({ label: each.label.slice(0, 80), ago: nonneg(each.ago) })),
      cannotTell: one.cannotTell?.slice(0, 300) ?? null,
      usdOnPlan: nonneg(one.usdOnPlan),
    })),
    keys: view.apiKeys.slice(0, USAGE_PLANS_MOST).map((one) => ({
      id: one.id.slice(0, 200),
      provider: one.provider.slice(0, 80),
      label: one.label.slice(0, 300),
      tokens: one.tokens.slice(0, 80),
      today: one.today.slice(0, 80),
      week: one.week.slice(0, 80),
      reported: one.reported?.slice(0, 80) ?? null,
      creditRemaining: one.creditRemaining?.slice(0, 80) ?? null,
      limit: one.limit?.slice(0, 80) ?? null,
      limitRemaining: one.limitRemaining?.slice(0, 80) ?? null,
      problem: one.problem?.slice(0, 300) ?? null,
    })),
    budgets: view.budgets.slice(0, USAGE_ROWS_MOST).map((one) => ({
      project: one.project.slice(0, 200),
      usd: nonneg(one.usd),
      tokens: nonneg(one.tokens),
      budget:
        one.budget === null
          ? null
          : {
              usdPerDay: one.budget.usd_per_day ?? null,
              tokensPerDay: one.budget.tokens_per_day ?? null,
            },
      share: one.share === null ? null : nonneg(one.share),
      verdict: one.verdict,
    })),
    why: null,
  }
  const checked = UsageSaid.safeParse(out)
  // Something the fold holds that the protocol cannot carry: said, never sent half-checked.
  return checked.success
    ? checked.data
    : { ...nothing(window, by, over), why: 'what the agents used could not be said to a device' }
}

/** The answer that says nothing, beside why: never a `$0.00`, since `hasCost` is false. */
function nothing(window: UsageWindow, by: UsageBy, over: string): UsageSaid {
  const none = { ms: 0, runs: 0, running: false, workingMs: 0, workingUnknown: 0 }
  return {
    window,
    by,
    ...tabs(),
    over,
    tokens: 0,
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
    usdListed: 0,
    priced: 'none',
    hasCost: false,
    tokensUnpriced: 0,
    usdOnPlan: 0,
    onPlan: 'none',
    usdAtList: 0,
    listPrice: 'none',
    tokensAtListUnrated: 0,
    runtime: none,
    rows: [],
    more: 0,
    split: { cacheRead: 0, cacheWrite: 0, output: 0, input: 0, unsplit: 0, fromCache: null },
    days: [],
    hours: [],
    led: null,
    activity: {
      turns: 0,
      longestTurnMs: null,
      turnsTimed: 0,
      failedTurns: 0,
      stoppedTurns: 0,
      agents: 0,
      compactions: 0,
      questions: 0,
      messages: 0,
      commits: 0,
      added: 0,
      removed: 0,
    },
    plans: [],
    keys: [],
    budgets: [],
    why: null,
  }
}

/** The smallest rows and the oldest bars go first, until the answer fits a frame. */
function fitted(said: UsageSaid, most: number): UsageSaid {
  const size = (one: UsageSaid) =>
    new TextEncoder().encode(JSON.stringify(JSON.stringify(one))).length
  let out = said
  while (size(out) > most && out.rows.length > 0) {
    const keep = Math.floor(out.rows.length / 2)
    out = { ...out, rows: out.rows.slice(0, keep), more: out.more + out.rows.length - keep }
  }
  while (size(out) > most && out.days.length > 0)
    out = { ...out, days: out.days.slice(Math.ceil(out.days.length / 2)) }
  return out
}
