import { z } from 'zod'

// What the agents used and what it cost over a window, as `tade/1` reads it (`place.ts`'s `usage`
// read, `usage`): **the Spend panel's own fold** (`@tade/app`'s `spendView`, which away's Usage
// page draws as its board — `web-plain-usage.ts`'s `usageNow`), said in the protocol's words, so a
// phone's usage card and the window's Spend panel are one function of one journal. Nothing is
// counted here.
//
// **Typed, not a generic page**: a device draws tiles, a chart, a ranking and a plan's bars
// natively, with its own tabs for the window and the grouping.
//
// **Three kinds of money are never added in silence**: what a catalog priced, what a harness
// guessed and what a rate here made each come apart (`usdExact`, `usdEstimated`, `usdListed`) with
// `priced` saying which the total is; `hasCost` false is a total nobody could say — drawn `—`,
// never `$0.00`. What a plan's turns would have cost at list (`usdOnPlan`) and every turn at list
// (`usdAtList`) are in no total, and a plan's share of a window is not money at all.
//
// **Asked by name**: `task` is `here` and the query `window=…&by=…`, either left out for the
// window's own first tab (`7d`, `agent`).

/** The windows a `usage` read answers, as the Spend panel's tabs: today, since Tade opened, 7 days, 30 days, all. */
export const USAGE_WINDOWS = ['today', 'open', '7d', '30d', 'all'] as const
export type UsageWindow = (typeof USAGE_WINDOWS)[number]

/** How each is grouped, as the panel's own tabs: by agent, project, model, sign-in or provider. */
export const USAGE_BY = ['agent', 'project', 'model', 'account', 'provider'] as const
export type UsageBy = (typeof USAGE_BY)[number]

/** The most rows one answer carries, the biggest first; `more` counts the rest. */
export const USAGE_ROWS_MOST = 200
/** The most bars of a chart: a year of days, the newest kept. */
export const USAGE_BARS_MOST = 366
/** The most plans and keys one answer lists. */
export const USAGE_PLANS_MOST = 40

const Words = (most: number) => z.string().max(most)
const Count = z.int().min(0).max(Number.MAX_SAFE_INTEGER)
/** Dollars, and tokens counted as numbers: never negative. */
const Amount = z.number().min(0)
/** Which kind of money a figure is (`core`'s `Priced`). */
const Priced = z.enum(['exact', 'estimate', 'listed', 'mixed', 'none'])
/** Whether a rate covered all of a figure's turns, some of them, or there are none (`OnPlan`, `ListPrice`). */
const Covered = z.enum(['none', 'listed', 'partly'])

/** An agent's time in the window: wall clock, and of it the time inside a turn (`Runtime`). */
export const UsageRuntime = z.strictObject({
  ms: Amount,
  runs: Count,
  running: z.boolean(),
  /** Of `ms`, inside a turn, counted over the runs that could say. */
  workingMs: Amount,
  /** How many runs could not say, so `workingMs` leaves them out rather than counting them nought. */
  workingUnknown: Count,
})

/** One row of the ranking: an agent, a project, a model, a sign-in or a provider. */
export const UsageRow = z.strictObject({
  label: Words(300),
  kind: z.enum([
    'orchestrator',
    'chat',
    'task',
    'project',
    'model',
    'harness',
    'account',
    'provider',
  ]),
  model: Words(300).nullable(),
  tokens: Amount,
  usd: Amount,
  usdExact: Amount,
  usdEstimated: Amount,
  usdListed: Amount,
  priced: Priced,
  /** What its turns would have cost at list where a plan paid: nobody's bill, in no total. */
  usdOnPlan: Amount,
  onPlan: Covered,
  /** How long it ran in the window; null for the orchestrator, which has no run of its own. */
  runtime: UsageRuntime.nullable(),
  /** Its tokens as a share of every token in the window, 0 to 1. */
  share: z.number().min(0).max(1),
})
export type UsageRow = z.infer<typeof UsageRow>

/** One bar: the moment its span starts, in milliseconds, and the tokens in it. */
const Bar = z.strictObject({ at: Count, tokens: Amount })

/** Each sign-in's plan now — whichever window the rest says — as shares, never money. */
export const UsagePlan = z.strictObject({
  label: Words(300),
  windows: z
    .array(z.strictObject({ label: Words(80), used: Amount, resetsIn: Amount.nullable() }))
    .max(8),
  /** How long ago the harness said it, in milliseconds; null where nothing can be said. */
  saidAgo: Amount.nullable(),
  /** Read back out of the journal rather than told now: each share is at least what was used then. */
  remembered: z.boolean(),
  /** The windows that started over since, and how long ago each did, in milliseconds. */
  reset: z.array(z.strictObject({ label: Words(80), ago: Amount })).max(8),
  /** Why there is nothing to show, in the harness's words. */
  cannotTell: Words(300).nullable(),
  usdOnPlan: Amount,
})

/** A key beside the plans, in its own list and in no plan or money total: its figures as words. */
export const UsageKey = z.strictObject({
  id: Words(200),
  provider: Words(80),
  label: Words(300),
  tokens: Words(80),
  today: Words(80),
  week: Words(80),
  reported: Words(80).nullable(),
  creditRemaining: Words(80).nullable(),
  limit: Words(80).nullable(),
  limitRemaining: Words(80).nullable(),
  problem: Words(300).nullable(),
})

/** A project's budget against today's spend. */
export const UsageBudget = z.strictObject({
  project: Words(200),
  usd: Amount,
  tokens: Amount,
  budget: z
    .strictObject({ usdPerDay: Amount.nullable(), tokensPerDay: Amount.nullable() })
    .nullable(),
  /** How much of the tightest limit is used, 0 and beyond; null without a budget. */
  share: Amount.nullable(),
  verdict: z.enum(['ok', 'warn', 'over']),
})

/** A `usage` read's answer: the window and grouping asked, and the Spend panel's fold over them. */
export const UsageSaid = z.strictObject({
  window: z.enum(USAGE_WINDOWS),
  by: z.enum(USAGE_BY),
  /** The tabs, in the window's own words: `7 days`, `Agent`. */
  windows: z.array(z.strictObject({ id: z.enum(USAGE_WINDOWS), label: Words(40) })),
  bys: z.array(z.strictObject({ id: z.enum(USAGE_BY), label: Words(40) })),
  /** The window in words, as a sentence ends: `in 7 days`. */
  over: Words(80),
  tokens: Amount,
  usd: Amount,
  usdExact: Amount,
  usdEstimated: Amount,
  usdListed: Amount,
  priced: Priced,
  /** Whether any price was reported; false is a total nobody could say, never nought. */
  hasCost: z.boolean(),
  /** Of `tokens`, what no dollar here covers. */
  tokensUnpriced: Amount,
  usdOnPlan: Amount,
  onPlan: Covered,
  usdAtList: Amount,
  listPrice: Covered,
  tokensAtListUnrated: Amount,
  runtime: UsageRuntime,
  rows: z.array(UsageRow).max(USAGE_ROWS_MOST),
  /** Rows past these, the smallest. */
  more: Count,
  split: z.strictObject({
    cacheRead: Amount,
    cacheWrite: Amount,
    output: Amount,
    input: Amount,
    unsplit: Amount,
    /** Of the tokens broken down by kind, the share read from cache; null where none was. */
    fromCache: z.number().min(0).max(1).nullable(),
  }),
  /** Tokens per day across the window, oldest first, and per hour of today. */
  days: z.array(Bar).max(USAGE_BARS_MOST),
  hours: z.array(Bar).max(48),
  /** The fewest biggest rows that make up most of the tokens; null where nothing ran. */
  led: z
    .strictObject({ labels: z.array(Words(300)).max(20), share: z.number().min(0).max(1) })
    .nullable(),
  /** What the agents did in the window. */
  activity: z.strictObject({
    turns: Count,
    longestTurnMs: Amount.nullable(),
    turnsTimed: Count,
    failedTurns: Count,
    stoppedTurns: Count,
    agents: Count,
    compactions: Count,
    questions: Count,
    messages: Count,
    commits: Count,
    added: Count,
    removed: Count,
  }),
  plans: z.array(UsagePlan).max(USAGE_PLANS_MOST),
  keys: z.array(UsageKey).max(USAGE_PLANS_MOST),
  budgets: z.array(UsageBudget).max(USAGE_ROWS_MOST),
  /** Why there is nothing, in words — Tade has not read its journal yet; null where the fold is the answer. */
  why: Words(300).nullable(),
})
export type UsageSaid = z.infer<typeof UsageSaid>

/** What a `usage` read asks, or null where it asks for nothing the panel has: `here`, and `window`/`by`. */
export function usageAsked(ask: {
  task: string
  query: string
  n: number | null
}): { window: UsageWindow; by: UsageBy } | null {
  if (ask.task !== 'here' || ask.n !== null) return null
  const query = new URLSearchParams(ask.query)
  if (
    [...query.keys()].some(
      (key) => (key !== 'window' && key !== 'by') || query.getAll(key).length > 1,
    )
  )
    return null
  const window = query.get('window') ?? '7d'
  const by = query.get('by') ?? 'agent'
  if (!(USAGE_WINDOWS as readonly string[]).includes(window)) return null
  if (!(USAGE_BY as readonly string[]).includes(by)) return null
  return { window: window as UsageWindow, by: by as UsageBy }
}
