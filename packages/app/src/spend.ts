import type {
  AccountKinds,
  Budget,
  BudgetVerdict,
  KeySpend,
  ListPrice,
  OnPlan,
  PlanChoice,
  PlanSource,
  PlanStanding,
  Priced,
  PriceTable,
  Runtime,
  RuntimeReport,
  SignInUse,
  Spend,
  SpendReport,
  TadeEvent,
  TightestPlan,
} from '@tade/core'
import { type Activity, ActivityFold, activityFolded } from '@tade/core/activity'
import {
  accountBucket,
  CHATS,
  checkBudget,
  HERE,
  isChatTask,
  keySpendFrom,
  listPriceOf,
  MONEY_MARK,
  modelIn,
  modelsSaid,
  noSpend,
  onPlanOf,
  planName,
  planShown,
  planStandings,
  pricedOf,
  printable,
  RuntimeFold,
  resetsIn,
  runsFoldedFrom,
  spendFrom,
  startOfToday,
  UNRECORDED,
} from '@tade/core/pure'
import type { PlanSlotChoice } from './model.ts'
import { payerOf, providerName } from './panels/models/state.ts'
import { tokens as tokenCount } from './view/text.ts'

// What the window says about money and time, as data.
//
// The journal's `usage` events are the only record of spend, and `spendFrom`
// already adds them up by task, project, model, harness, sign-in and provider.
// Its `run_started` and `run_exited` events are the only record of how long
// anything ran, and `runtimeFrom` adds those up the same six ways. This
// decides the rest: what "this window", "7 days" and "All time" mean, which
// row is the orchestrator's, which model each agent ran on, and how every
// project stands against its daily budget.
//
// An agent that ran and reported no money still gets a row: the question the
// panel answers is where the effort went, and unpriced effort is still effort.
// Where the work was billed per token and the harness declared it prices
// nothing, the fold prices it from a published rate and the row carries the
// mark that says so. What is left over — a plan's flat fee, a model no rate
// knows — is counted in `tokensUnpriced`, and the rows it belongs to say so
// themselves: a total that quietly leaves an agent's cost out is worse than one
// that shows where it went.
//
// And what a plan's turns would have cost at that same published rate is its
// own figure (`usdOnPlan`), in none of the money above and in no total: per
// row, so the cost of a morning on a subscription is beside the agent that
// spent it, and beside each sign-in's own plan bar. It was a caveat on a line
// of its own above the table, which is the one place it was no use — a figure
// somebody has to attribute by hand is a figure they go to `ccusage` for.

/**
 * How far back the page is looking, out to the whole journal.
 *
 * `all` is the journal itself: the events are append-only and every one of
 * them is still there, so "as far back as we go" is a real answer rather than
 * a cap somebody picked. Ordered as they are read — the nearest first — because
 * ← and → step along this list.
 */
export type SpendWindow = 'today' | 'window' | 'week' | 'month' | 'all'

/**
 * The six ways of asking where it went.
 *
 * `claude-opus-5` on a subscription, `anthropic/claude-opus-5` through an API
 * key and `openrouter/anthropic/claude-opus-5` through a router are the same
 * weights reached three ways, so Model is **one** row for all three
 * (`modelIdentity`) and the last three facets are what tell the three ways
 * apart. Which is the whole point of having them: what cost what, whose key
 * paid and which plan it ate are facts about the route, and were never
 * readable off the string.
 */
export type SpendBy = 'agent' | 'project' | 'model' | 'harness' | 'account' | 'provider'

/**
 * The ranges the page can be read over, and what an empty one is called.
 *
 * `over` is there because "nothing here" has to say *where* it looked: with
 * one range the word could be left out, and with five `Nothing in this window.`
 * is the answer to four different questions — one of which is a range called
 * This window.
 */
export const SPEND_WINDOWS: readonly { id: SpendWindow; label: string; over: string }[] = [
  { id: 'today', label: 'Today', over: 'today' },
  { id: 'window', label: 'This window', over: 'since Tade opened' },
  { id: 'week', label: '7 days', over: 'in 7 days' },
  { id: 'month', label: '30 days', over: 'in 30 days' },
  { id: 'all', label: 'All time', over: 'in the journal' },
]

export const SPEND_BY: readonly { id: SpendBy; label: string }[] = [
  { id: 'agent', label: 'Agent' },
  { id: 'project', label: 'Project' },
  { id: 'model', label: 'Model' },
  // No Harness tab: there is one, and it is Tade's business, not the person's.
  // `byHarness` is still folded, for `tade spend --json` and the record.
  { id: 'account', label: 'Sign-in' },
  { id: 'provider', label: 'Provider' },
]

export interface SpendRow {
  label: string
  /**
   * The orchestrator, a chat, a task, a project, a model, a harness, a
   * sign-in or a provider. A chat is its own kind because it is neither: no
   * project is its, and no task either.
   */
  kind: 'orchestrator' | 'chat' | 'task' | 'project' | 'model' | 'harness' | 'account' | 'provider'
  /** What it mostly ran on, where that means anything. */
  model: string | null
  tokens: number
  usd: number
  /** Of `usd`, what a harness priced against its own catalog. */
  usdExact: number
  /** Of `usd`, what a harness could only estimate. */
  usdEstimated: number
  /** Of `usd`, what Tade priced itself from the tokens and a published rate. */
  usdListed: number
  /** Which of those this row's money is, so no column adds them in silence. */
  priced: Priced
  /**
   * What this row's turns would have cost at list price where a plan paid for
   * them — the figure `ccusage` prints, and nobody's bill.
   *
   * In none of the money above and in no total on the page. It is drawn in the
   * COST column, quietly and marked as Tade's own arithmetic, where there is no
   * money at all to draw there: a row that reads `—` on a morning an agent
   * worked all the way through is the hole this figure was worked out to fill,
   * and leaving it out of the table was leaving it where nobody could see
   * whose it was.
   */
  usdOnPlan: number
  /** Whether a rate covered all of those turns, only some, or there are none. */
  onPlan: OnPlan
  /** How long it ran in this window. Null for the orchestrator, which has no run of its own. */
  runtime: Runtime | null
  /** Its tokens as a share of every token in the range, 0 to 1: what a ranking draws beside it. */
  share: number
}

/**
 * How one account's plan stands, as the panel draws it: shares of windows and
 * how long until each comes back, or the harness's own sentence for why there
 * is nothing to say. Never money, and in no total on the page.
 */
export interface PlanRow {
  /** `claude-code`, `codex @work`. */
  label: string
  /** The windows still running. Empty when nothing can be said. */
  windows: readonly { label: string; used: number; resetsIn: number | null }[]
  /** How long ago the harness said it. Null when nothing can be said. */
  saidAgo: number | null
  /**
   * Read back out of the journal rather than held by a harness now
   * (`PlanStanding.remembered`): each share is at least what was used then.
   */
  remembered?: boolean
  /** The windows that started over since the reading, and how long ago each did. */
  reset?: readonly { label: string; ago: number }[]
  /** Why there is nothing to show, in the harness's words. Null when there is. */
  cannotTell: string | null
  /**
   * What this sign-in's turns in the window the page is showing would have cost
   * at list price. Nought where nothing ran on it, or where it is billed per
   * token — there the money columns above have already said what it cost.
   *
   * Beside the bar as well as in the table, because this is the one figure a
   * plan has that looks like money and is not one: here it sits in the list
   * that is already not money, under a heading that says so.
   */
  usdOnPlan: number
  /** Whether a rate covered all of its turns, or only some. */
  onPlan: OnPlan
  /**
   * Who runs as it: whether new agents do, and which projects name it as
   * theirs (`signInUse`). Null where whoever gathered the sign-ins could not
   * say — never read as nobody.
   */
  uses: SignInUse | null
  /**
   * Whose subscription it is (`PlanSource.identity`), so another machine's
   * plan signed in as the same is drawn as this one rather than as another.
   * Null where nobody has asked who it is.
   */
  identity: string | null
}

/** One API key as every surface draws it: Tade's figures and the provider's, never added. */
export interface ApiKeyRow {
  id: string
  /** The provider's own name, for the figure it reported. */
  provider: string
  /** `OpenRouter key (saved)` or `OpenRouter key from OPENROUTER_API_KEY`; never the key. */
  label: string
  /** Today's key-paid tokens, with the plan's tokens taken out. */
  tokens: string
  /** Marked with who worked the figure out, as every other Tade money figure is. */
  today: string
  week: string
  /** The provider's own spend through the key, where it offers that figure. */
  reported: string | null
  creditRemaining: string | null
  limit: string | null
  limitRemaining: string | null
  problem: string | null
}

/** Provider readings and journal folds as rows, with a provider that answered first in a strip. */
export function apiKeyRows(rows: readonly KeySpend[]): ApiKeyRow[] {
  return rows
    .filter((one) => one.credential !== null)
    .map((one): ApiKeyRow => {
      const name = providerName(one.provider)
      const payer = one.credential
        ? payerOf(one.provider, {
            paid: one.credential.kind,
            variable: one.credential.variable ?? null,
          })
        : null
      return {
        id: printable(one.provider),
        provider: printable(name),
        label: printable(payer?.said ?? `${name} key`),
        tokens: tokenCount(Math.max(0, one.today.tokens - one.today.tokensOnPlan)),
        today: keyMoney(one.today),
        week: keyMoney(one.week),
        reported: usdSaid(one.reportedUsd),
        creditRemaining: usdSaid(one.creditRemaining),
        limit: usdSaid(one.limit),
        limitRemaining: usdSaid(one.limitRemaining),
        problem: one.problem === null ? null : printable(one.problem),
      }
    })
    .sort(
      (a, b) =>
        Number(b.reported !== null) - Number(a.reported !== null) || a.label.localeCompare(b.label),
    )
}

/** One entry in the footer's plan slot: a subscription's windows or a key's money. */
export type PlanSlot = { kind: 'plan'; plan: TightestPlan } | { kind: 'key'; key: ApiKeyRow }

/**
 * The plan-slot entry to draw. Subscriptions keep their existing default and
 * fallback (`planShown`, which with `now` passes over a stale reading); keys follow them in the rotation, and the first key is the default
 * only when no subscription has anything true to say.
 */
export function planSlotShown(
  standings: readonly PlanStanding[],
  keys: readonly ApiKeyRow[],
  chosen: PlanSlotChoice | null,
  now?: number,
): PlanSlot | null {
  if (chosen && 'apiKey' in chosen) {
    const key = keys.find((one) => one.id === chosen.apiKey)
    if (key) return { kind: 'key', key }
  }
  const planChoice = chosen && !('apiKey' in chosen) ? chosen : null
  const plan = planShown(standings, planChoice, now)
  if (plan) return { kind: 'plan', plan }
  const key = keys[0]
  return key ? { kind: 'key', key } : null
}

/**
 * The next entry in the same rotation, subscriptions first and keys after
 * them. The list is cyclic, so the last key returns to the first subscription;
 * entries with nothing true to say are skipped just as `nextPlan` skips them.
 */
export function nextPlanSlot(
  standings: readonly PlanStanding[],
  keys: readonly ApiKeyRow[],
  chosen: PlanSlotChoice | null,
  now?: number,
): PlanSlotChoice | null {
  const plans = standings.filter((one) => planShown([one], null) !== null)
  const entries: PlanSlotChoice[] = [
    ...plans.map((one): PlanChoice => ({ harness: one.harness, account: one.account })),
    ...keys.map((one) => ({ apiKey: one.id })),
  ]
  if (entries.length < 2) return null
  const showing = planSlotShown(standings, keys, chosen, now)
  const at =
    showing?.kind === 'key'
      ? plans.length + keys.findIndex((one) => one.id === showing.key.id)
      : showing?.kind === 'plan'
        ? plans.findIndex(
            (one) => one.harness === showing.plan.harness && one.account === showing.plan.account,
          )
        : -1
  return entries[(at + 1) % entries.length] ?? null
}

/** Tade's money with its claim marked; no reported price is a dash, never $0.00. */
function keyMoney(spend: Spend): string {
  const priced = pricedOf(spend)
  return priced === 'none' ? '—' : `${MONEY_MARK[priced]}${usd(spend.usd)}`
}

/** A provider's own exact figure, or null where it did not offer one. */
function usdSaid(value: number | null): string | null {
  return value === null ? null : usd(value)
}

function usd(value: number): string {
  return value >= 100 ? `$${Math.round(value)}` : `$${value.toFixed(2)}`
}

export interface BudgetRow {
  project: string
  /** Spent today, which is what a daily budget is measured against. */
  usd: number
  tokens: number
  budget: Budget | null
  /** How much of the tightest limit is used, 0 to 1 and beyond. Null without a budget. */
  share: number | null
  verdict: BudgetVerdict
}

export interface SpendView {
  window: SpendWindow
  by: SpendBy
  tokens: number
  usd: number
  /** Of `usd`, what a catalog priced, what a harness guessed, and what a rate here made. */
  usdExact: number
  usdEstimated: number
  usdListed: number
  /** Which of those the total is. Said as a word beside it, never left to be assumed. */
  priced: Priced
  /**
   * Of `tokens`, what no dollar here covers — a plan's flat fee, a model no
   * rate knows.
   *
   * Kept beside the money it is missing from, the way the three kinds of dollar
   * are. The page says it on the rows rather than as a count above the table: a
   * plan's row carries what its turns would have cost (`SpendRow.usdOnPlan`),
   * and a row nothing could price at all still reads `—`, which is where the
   * rest of this is.
   */
  tokensUnpriced: number
  /**
   * What the turns a plan paid for would have cost at list price, and not a
   * bill: nobody is charged it, and it is in none of the figures above.
   *
   * Kept for the rows and the plan list to be read against, and added to
   * neither of the totals: a figure nobody is charged counted where the money
   * goes is the one thing this page may never draw. Where it is said at the
   * head (the away view's Usage), it is said beside the money as what it is —
   * `≈$54 at list price · on plans, not billed`.
   */
  usdOnPlan: number
  /** Whether a rate covered all of a plan's turns, some of them, or there are none. */
  onPlan: OnPlan
  /** Whether any price was reported. Subscription providers report none. */
  hasCost: boolean
  /** Every agent's time in this window added up: two running at once count as two. */
  runtime: Runtime
  rows: SpendRow[]
  /**
   * How much of each account's plan is used now. Not money and never added to
   * it: a subscription has no price per turn, so the figures here are shares
   * of a window and belong to no total on this page.
   *
   * Always now, whichever window the rest of the panel is showing — a plan is
   * what is left today, and there is no such thing as last Tuesday's.
   */
  plan: readonly PlanRow[]
  /** API keys beside plans, in their own list and in no plan or money total. */
  apiKeys: readonly ApiKeyRow[]
  budgets: BudgetRow[]
  /**
   * Every turn in the range at list price, whether a key or a plan paid —
   * the strip's `≈… at list`, over the page's range. A counterfactual, never
   * money: in no total above and in no budget, and said as `at list`.
   */
  usdAtList: number
  /** Whether a rate covered every turn, only some (`≥`), or there is no figure. */
  listPrice: ListPrice
  /** Of `tokens`, those no rate covered, so `usdAtList` is a floor: said as tokens with no price. */
  tokensAtListUnrated: number
  /** The tokens, by kind: what was read from cache, written to it, said back and sent new. */
  split: TokenSplit
  /** Tokens per day across the range, a bar each, oldest first (`perDay`). */
  days: readonly TokensAt[]
  /** Tokens per hour of today, oldest first: the range's own hours where it is today or the window. */
  hours: readonly TokensAt[]
  /** The fewest biggest rows that make up most of the tokens (`ledBy`). Null where nothing ran. */
  led: Led | null
  /** What the agents did in the range: turns, the longest, failures, questions, commits. */
  activity: Activity
}

/**
 * The tokens of a range by kind, as the usage lines wrote them.
 *
 * `unsplit` is what a line counted in its total and broke down by no kind —
 * every line written before usage carried the four counts — so the four never
 * quietly come up short of the total beside them.
 */
export interface TokenSplit {
  cacheRead: number
  cacheWrite: number
  output: number
  /** New input: prompt tokens not read from cache. */
  input: number
  unsplit: number
  /**
   * Of the tokens broken down by kind, the share read from cache, 0 to 1.
   * Null where nothing was broken down, which is unknown rather than nought.
   */
  fromCache: number | null
}

/** One bar of a chart: the moment its span starts, and the tokens used in it. */
export interface TokensAt {
  at: number
  tokens: number
}

/** `checkout and search accounted for 96%`: which rows, and how much of every token they hold. */
export interface Led {
  labels: readonly string[]
  share: number
}

const DAY = 86_400_000

/**
 * When a range starts: midnight, when Tade opened, or so many midnights ago.
 *
 * Counted in midnights rather than in rolling hours, so a range's first day is
 * a whole day: `7 days` is this one and the six before it, the way somebody
 * asking for a week means it. `all` is nought — everything the journal holds,
 * which is as far back as anything here goes.
 */
export function sinceOf(window: SpendWindow, now: number, openedAt: number): number {
  if (window === 'window') return openedAt
  if (window === 'all') return 0
  if (window === 'month') return startOfToday(now) - 29 * DAY
  if (window === 'week') return startOfToday(now) - 6 * DAY
  return startOfToday(now)
}

export function spendView(
  events: readonly TadeEvent[],
  opts: {
    window: SpendWindow
    by: SpendBy
    now: number
    openedAt: number
    projects: readonly string[]
    budgets: Readonly<Record<string, Budget | undefined>>
    /**
     * Where runtime is read from, when the run events are not in `events`
     * themselves: the lines, or a window's fold of them (`Live.runs`).
     */
    runs?: readonly TadeEvent[] | RuntimeFold
    /** What each harness account can say about its plan, and what it last said. */
    plan?: readonly PlanSource[]
    /** Prices per model beyond the ones Tade ships, as `config.prices` holds them. */
    prices?: PriceTable
    /** How each added account is paid for, as `config.accounts` says (`isMoney`). */
    accounts?: AccountKinds
    /** What an account a line names is called now (`renamesFrom`). */
    renamed?: (name: string | null) => string | null
    /** Each key's journal fold and cached provider reading, from `Live.apiKeySpend`. */
    apiKeys?: readonly KeySpend[]
    /**
     * Where the counts of what the agents did are read from, when those lines
     * are not in `events` themselves: the lines, or a window's fold of them
     * (`Live.activity`).
     */
    activity?: readonly TadeEvent[] | ActivityFold
  },
): SpendView {
  const since = sinceOf(opts.window, opts.now, opts.openedAt)
  const usage = events.filter((event) => event.type === 'usage' && Date.parse(event.ts) >= since)
  const runs = opts.runs instanceof RuntimeFold ? opts.runs : runsFoldedFrom(opts.runs ?? events)
  // Runs are read unwindowed on both sides: what a run *was* does not depend
  // on which window you are looking at, and a run that began before this one
  // and is still going is time spent inside it.
  // Built once and asked three times: the panel redraws four times a second,
  // and rebuilding it per question is a pass over the whole journal each time.
  const facts = runs.facts
  const report = spendFrom(usage, {
    since,
    runs: facts,
    prices: opts.prices,
    accounts: opts.accounts,
    ...(opts.renamed ? { renamed: opts.renamed } : {}),
  })
  const models = lastModels(usage)
  // What each run turned out to be on, so the hours and the dollars of one
  // agent land on one row. A route asks for `anthropic/claude-opus-5` and
  // Claude Code answers `claude-opus-5`; timed by the ask and priced by the
  // answer, one agent was drawn as two models that never ran together.
  const ran = runs.report({ since, now: opts.now, said: modelsSaid(events) })

  let rows: SpendRow[]
  if (opts.by === 'project') {
    // Two of these buckets are not projects and must not be drawn as one.
    // `elsewhere` is what a figure with no task at all files under, which is
    // the orchestrator's own turns; `here` (and the older `chats`) is the
    // reserved first segment every thread agent's and chat's id carries, so
    // what the agents nobody opened a project for cost has its own row and no
    // repository's name on it.
    rows = keysOf(report.byProject, ran.byProject).map((project) =>
      rowOf({
        label: project === 'elsewhere' ? 'orchestrator' : project,
        kind:
          project === 'elsewhere'
            ? 'orchestrator'
            : project === HERE || project === CHATS
              ? 'chat'
              : 'project',
        spend: report.byProject[project],
        runtime: ran.byProject[project] ?? null,
      }),
    )
  } else if (opts.by in HOW) {
    const facet = HOW[opts.by as keyof typeof HOW]
    const spent = report[facet.spend]
    const timed = ran[facet.ran]
    rows = keysOf(spent, timed).map((key) =>
      rowOf({
        label: key === UNRECORDED ? 'not recorded' : facet.name(key, opts.plan ?? []),
        kind: facet.kind,
        // The name column *is* the thing here, so a second column of the
        // model says nothing and takes the room the first one needs.
        model: null,
        spend: spent[key],
        runtime: timed[key] ?? null,
      }),
    )
  } else {
    const orchestrator = spendFrom(
      usage.filter((event) => event.task === null && event.detail.by === 'orchestrator'),
      { since, runs: facts, prices: opts.prices, accounts: opts.accounts },
    ).total
    rows = [
      ...(orchestrator.tokens > 0 || orchestrator.usd > 0
        ? [
            rowOf({
              label: 'orchestrator',
              kind: 'orchestrator',
              model: models.get(null) ?? null,
              spend: orchestrator,
              // The orchestrator runs for exactly as long as the window is
              // open, which is not agent time and is not measured here.
              runtime: null,
            }),
          ]
        : []),
      ...keysOf(report.byTask, ran.byTask).map((task) =>
        rowOf({
          label: task,
          // Its id either way, because that is what steers and stops it —
          // only what kind of thing the row is about differs.
          kind: isChatTask(task) ? 'chat' : 'task',
          model: models.get(task) ?? null,
          spend: report.byTask[task],
          runtime: ran.byTask[task] ?? null,
        }),
      ),
    ]
  }
  // Biggest first: the question a spend list answers is where it went.
  rows.sort(
    (a, b) =>
      b.usd - a.usd ||
      b.tokens - a.tokens ||
      (b.runtime?.ms ?? 0) - (a.runtime?.ms ?? 0) ||
      a.label.localeCompare(b.label),
  )

  const today = spendFrom(
    events.filter((event) => event.type === 'usage'),
    { since: startOfToday(opts.now), runs: facts, prices: opts.prices, accounts: opts.accounts },
  )
  const budgets = opts.projects.map((project): BudgetRow => {
    const spent = today.byProject[project] ?? noSpend()
    const budget = opts.budgets[project] ?? null
    return {
      project,
      usd: spent.usd,
      tokens: spent.tokens,
      budget,
      share: budget ? shareOf(spent, budget) : null,
      verdict: budget ? checkBudget(spent, budget).verdict : 'ok',
    }
  })

  const total = report.total
  for (const row of rows) row.share = total.tokens > 0 ? row.tokens / total.tokens : 0
  // Turns are run lines, so where those came separately the turns did too.
  const activity =
    opts.activity instanceof ActivityFold
      ? opts.activity
      : activityFolded(
          opts.activity ?? (Array.isArray(opts.runs) ? [...events, ...opts.runs] : events),
        )

  return {
    window: opts.window,
    by: opts.by,
    tokens: report.total.tokens,
    usd: report.total.usd,
    usdExact: report.total.usdExact,
    usdEstimated: report.total.usdEstimated,
    usdListed: report.total.usdListed,
    tokensUnpriced: report.total.tokensUnpriced,
    usdOnPlan: report.total.usdOnPlan,
    onPlan: onPlanOf(report.total),
    priced: pricedOf(report.total),
    hasCost: report.total.hasCost,
    runtime: ran.total,
    rows,
    plan: planRows(opts.plan ?? [], opts.now, report),
    apiKeys: apiKeyRows(
      opts.apiKeys ??
        keySpendFrom(events, [], {
          now: opts.now,
          runs: facts,
          prices: opts.prices,
          accounts: opts.accounts,
        }),
    ),
    budgets,
    usdAtList: total.usdAtList,
    listPrice: listPriceOf(total),
    tokensAtListUnrated: total.tokensAtListUnrated,
    split: splitOf(total),
    days: perDay(usage, since, opts.now),
    hours: perHour(
      usage,
      opts.window === 'today' || opts.window === 'window' ? since : null,
      opts.now,
    ),
    led: ledBy(rows),
    activity: activity.report({ since }),
  }
}

/** A range's tokens by kind, and what share of those broken down was read from cache. */
export function splitOf(spend: Spend): TokenSplit {
  const split = spend.cacheRead + spend.cacheWrite + spend.output + spend.input
  return {
    cacheRead: spend.cacheRead,
    cacheWrite: spend.cacheWrite,
    output: spend.output,
    input: spend.input,
    unsplit: Math.max(0, spend.tokens - split),
    fromCache: split > 0 ? spend.cacheRead / split : null,
  }
}

/**
 * Tokens per local day, from the first midnight of the range to today, every
 * day a bar whether or not anything ran — a gap is a day nothing did, and a
 * chart that leaves it out puts Friday beside Monday. `all` starts on the
 * first day the journal used any.
 *
 * Days are counted in midnights, as the ranges are (`sinceOf`), so a day
 * across a change of clocks is the 23 or 25 hours it was.
 */
export function perDay(
  usage: readonly TadeEvent[],
  since: number,
  now: number,
): readonly TokensAt[] {
  const first = since > 0 ? since : Math.min(now, ...usage.map((event) => Date.parse(event.ts)))
  const days: TokensAt[] = []
  for (let at = startOfToday(first); at <= now; at = nextDay(at)) days.push({ at, tokens: 0 })
  return bucketed(days, usage, since)
}

/**
 * Tokens per hour, from `since` — the hour it falls in — to the hour `now` is
 * in. Empty where `since` is null: a range of days is drawn a day a bar.
 */
export function perHour(
  usage: readonly TadeEvent[],
  since: number | null,
  now: number,
): readonly TokensAt[] {
  if (since === null) return []
  const hours: TokensAt[] = []
  const hour = 3_600_000
  for (let at = Math.floor(since / hour) * hour; at <= now; at += hour) {
    hours.push({ at, tokens: 0 })
  }
  return bucketed(hours, usage, since)
}

/** Each usage line's tokens added to the bar whose span holds it: the last that starts at or before it. */
function bucketed(bars: TokensAt[], usage: readonly TadeEvent[], since: number): TokensAt[] {
  for (const event of usage) {
    const at = Date.parse(event.ts)
    if (!(at >= since) || bars.length === 0) continue
    const tokens = event.detail.tokens
    if (typeof tokens !== 'number' || !Number.isFinite(tokens)) continue
    let lo = 0
    let hi = bars.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if ((bars[mid]?.at ?? 0) <= at) lo = mid
      else hi = mid - 1
    }
    const bar = bars[lo]
    if (bar && bar.at <= at) bar.tokens += tokens
  }
  return bars
}

/** The next local midnight after one. */
function nextDay(midnight: number): number {
  const date = new Date(midnight)
  date.setDate(date.getDate() + 1)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/**
 * The fewest of the biggest rows — three at most — that hold three quarters of
 * the tokens, and how much they hold: `checkout and search accounted for 96%`.
 * Null where nothing used a token, where three rows are not most of it, or
 * where they are every row there is — at which point naming them says nothing
 * the ranking under it does not.
 */
export function ledBy(rows: readonly SpendRow[]): Led | null {
  const ranked = [...rows].filter((row) => row.tokens > 0).sort((a, b) => b.tokens - a.tokens)
  let share = 0
  const labels: string[] = []
  for (const row of ranked.slice(0, 3)) {
    labels.push(row.label)
    share += row.share
    if (share >= 0.75) return labels.length < ranked.length ? { labels, share } : null
  }
  return null
}

/**
 * The facets that are one bucket each: which bucket, and what a key is called.
 *
 * Together rather than as four branches of the same shape, because they *are*
 * the same shape. A key nobody recorded is `not recorded` and nothing else:
 * the page is figures and the names of things, and a sentence under a row
 * explaining an empty bucket is read four hundred times and wanted once.
 */
const HOW = {
  model: { spend: 'byModel', ran: 'byModel', kind: 'model', name: (key: string) => key },
  harness: { spend: 'byHarness', ran: 'byHarness', kind: 'harness', name: (key: string) => key },
  account: {
    spend: 'byAccount',
    ran: 'byAccount',
    kind: 'account',
    // The same spelling the plan list uses, so what the Spend page calls a
    // sign-in and what Settings calls one are one name.
    name: (key: string, plan: readonly PlanSource[]) => signIn(key, plan),
  },
  provider: {
    spend: 'byProvider',
    ran: 'byProvider',
    kind: 'provider',
    name: (key: string) => key,
  },
} as const satisfies Record<
  string,
  {
    spend: keyof SpendReport
    ran: keyof RuntimeReport
    kind: SpendRow['kind']
    /** What a key is called; `plan` is every sign-in's source, for the name its own was given. */
    name: (key: string, plan: readonly PlanSource[]) => string
  }
>

/** One row, with the money taken apart the one way it may never be put together in silence. */
function rowOf(of: {
  label: string
  kind: SpendRow['kind']
  model?: string | null
  spend: Spend | undefined
  runtime: Runtime | null
}): SpendRow {
  const spend = of.spend ?? noSpend()
  return {
    label: of.label,
    kind: of.kind,
    model: of.model ?? null,
    tokens: spend.tokens,
    usd: spend.usd,
    usdExact: spend.usdExact,
    usdEstimated: spend.usdEstimated,
    usdListed: spend.usdListed,
    priced: pricedOf(spend),
    usdOnPlan: spend.usdOnPlan,
    onPlan: onPlanOf(spend),
    runtime: of.runtime,
    // Filled in once every row is made and the total is known.
    share: 0,
  }
}

/**
 * A sign-in as a person reads it: the same spelling the plan list uses, the
 * harness's own by the name its plan source carries where somebody gave one.
 */
function signIn(key: string, plan: readonly PlanSource[]): string {
  const at = key.indexOf('@')
  if (at !== -1) return planName({ account: key.slice(at + 1) })
  const own = plan.find((one) => one.harness === key && one.account === null)?.ownName
  return planName({ account: null, ownName: own ?? null })
}

/**
 * What each account's plan standing looks like on the page: the standing
 * itself is `planStandings`' to decide, and this only turns the moments in it
 * into the lengths of time a person reads.
 */
function planRows(sources: readonly PlanSource[], now: number, report: SpendReport): PlanRow[] {
  return planStandings(sources, now).map((standing) => {
    // Its own turns, found the way the Spend table finds a sign-in's row: one
    // spelling for both, so what the bar says and what the table says about the
    // same sign-in can never be two different agents' work.
    const bucket = accountBucket({
      harness: standing.harness,
      account: standing.account,
      provider: UNRECORDED,
    })
    const spent = report.byAccount[bucket] ?? noSpend()
    return {
      label: planName(standing),
      windows: standing.windows.map((window) => ({
        label: window.label,
        used: window.used,
        resetsIn: resetsIn(window, now),
      })),
      saidAgo: standing.at === null ? null : Math.max(0, now - standing.at),
      ...(standing.remembered ? { remembered: true } : {}),
      ...(standing.reset
        ? {
            reset: standing.reset.map((one) => ({
              label: one.label,
              ago: Math.max(0, now - one.resetAt),
            })),
          }
        : {}),
      cannotTell: standing.cannotTell,
      usdOnPlan: spent.usdOnPlan,
      onPlan: onPlanOf(spent),
      uses: standing.uses ?? null,
      identity: standing.identity ?? null,
    }
  })
}

/** Every bucket either side knows about, in the order money found them. */
function keysOf(spend: Record<string, unknown>, ran: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(spend), ...Object.keys(ran)])]
}

/** The tightest limit decides, as it does when an agent is refused. */
function shareOf(spent: { tokens: number; usd: number }, budget: Budget): number | null {
  const shares: number[] = []
  if (budget.usd_per_day && budget.usd_per_day > 0) shares.push(spent.usd / budget.usd_per_day)
  if (budget.tokens_per_day && budget.tokens_per_day > 0) {
    shares.push(spent.tokens / budget.tokens_per_day)
  }
  return shares.length === 0 ? null : Math.max(...shares)
}

/**
 * The model each task last reported, and the orchestrator's under `null` — by
 * the model's own name, which is the name its row in the Model view has.
 */
function lastModels(usage: readonly TadeEvent[]): Map<string | null, string> {
  const models = new Map<string | null, string>()
  for (const event of usage) {
    const { name } = modelIn(event)
    if (name === UNRECORDED) continue
    if (event.task) models.set(event.task, name)
    else if (event.detail.by === 'orchestrator') models.set(null, name)
  }
  return models
}
