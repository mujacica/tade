import {
  answersFor,
  duration,
  MONEY_MARK,
  type PlanPressure,
  planPressure,
  pricesFrom,
  type Runtime,
  workedOf,
} from '@tade/core'
import {
  type PlainPage,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  rowOf,
  type Tone,
  type UsageBoard,
  type UsageRanked,
} from '@tade/web'
import { projects } from '../model.ts'
import {
  type ApiKeyRow,
  type PlanRow,
  SPEND_BY,
  SPEND_WINDOWS,
  type SpendBy,
  type SpendRow,
  type SpendView,
  type SpendWindow,
  spendView,
} from '../spend.ts'
import type { Wiring } from './context.ts'

// What the agents used and what it cost, for a page: the Spend panel's own fold
// and nothing counted here. Money somebody is billed, money a harness guessed
// and money priced here from tokens each say which they are, and a plan's share
// is never added to any of them.

/** The same fold the Spend panel draws, or null until the journal has been read. */
export function usageNow(wire: Wiring, window: SpendWindow, by: SpendBy): SpendView | null {
  const live = wire.live
  if (!live || live.spendToday() === null) return null
  const { config, client } = wire.opts
  return spendView(live.spending.events, {
    window,
    by,
    now: wire.now(),
    openedAt: wire.openedAt,
    projects: projects(wire.state),
    runs: live.runs,
    activity: live.activity,
    plan: client.planUsage(),
    prices: pricesFrom(config.prices),
    accounts: config.accounts,
    apiKeys: live.apiKeySpend() ?? [],
    budgets: Object.fromEntries(
      Object.keys(config.projects).map((name) => [name, answersFor(config, name).budget]),
    ),
  })
}

/** What `workers.swap` says, as the plans are drawn against it. */
export type UsageSwap = { readonly enabled: boolean; readonly at: number }

export function usagePage(
  wanted: PlainWanted,
  read: (window: SpendWindow, by: SpendBy) => SpendView | null,
  swap: UsageSwap = { enabled: true, at: 90 },
): PlainPage {
  const [w, b] = wanted.at.split('/')
  const window = SPEND_WINDOWS.find((one) => one.id === w)?.id ?? 'today'
  const by = SPEND_BY.find((one) => one.id === b)?.id ?? 'agent'
  const view = read(window, by)
  const page = {
    ...plainNone('usage', view === null ? 'early' : null),
    at: `${window}/${by}`,
    tabs: SPEND_WINDOWS.map((one) => ({
      at: `${one.id}/${by}`,
      words: one.label,
      on: one.id === window,
    })),
    by: SPEND_BY.map((one) => ({
      at: `${window}/${one.id}`,
      words: one.label,
      on: one.id === by,
    })),
  }
  if (view === null) return page
  const over = SPEND_WINDOWS.find((one) => one.id === window)?.over ?? ''
  return {
    ...page,
    // The board is the page (`usage-board.js`): tiles, the chart, the ranking,
    // the token split, what the agents did and the at-list card. The parts
    // under it are what a board has no room for — plans in full, keys, the
    // total in words, budgets — and every row of the ranking for a reader.
    usage: usageBoard(view, window, swap),
    ...plainPaged(
      [
        // How much room is left comes first: on a plan that is the real question.
        partOf('plans', 'Plans', {
          folded: true,
          // Where work moves off a plan (`workers.swap`), and the same mark
          // on a window that has reached it.
          said:
            view.plan.length === 0
              ? 'No plan reported.'
              : swap.enabled
                ? `Work moves to another of your accounts at ${swap.at}% of a window.`
                : 'Swapping accounts is off: work stays on its account.',
          rows: [...view.plan]
            .sort((a, b) => Number(a.cannotTell !== null) - Number(b.cannotTell !== null))
            .map((one) =>
              rowOf(one.label, one.label, {
                said: one.cannotTell ?? '',
                tone: one.cannotTell === null ? '' : 'quiet',
                facts: one.windows.map((each) => ({
                  name: each.label,
                  words: `${Math.round(each.used)}% used${
                    each.resetsIn === null ? '' : `, again in ${duration(each.resetsIn)}`
                  }`,
                  tone: each.used >= swap.at ? ('bad' as const) : ('' as const),
                })),
              }),
            ),
        }),
        ...(view.apiKeys?.length
          ? [
              partOf('api-keys', 'API keys', {
                rows: view.apiKeys.map((one) => apiKeyRow(one)),
              }),
            ]
          : []),
        partOf('total', 'Total', { rows: [totalRow(view)], folded: true }),
        partOf('rows', 'By what', {
          folded: true,
          said: view.rows.length === 0 ? `Nothing ${over}.` : '',
          rows: view.rows.map((one) => spendRow(one)),
        }),
        partOf('budgets', 'Budgets today', {
          folded: true,
          rows: view.budgets
            .filter((one) => one.budget !== null || one.usd > 0 || one.tokens > 0)
            .map((one) =>
              rowOf(one.project, one.project, {
                said:
                  one.budget === null ? 'No budget' : `${dollarsOf(one.usd)} of ${limitOf(one)}`,
                tone: one.share !== null && one.share >= 1 ? 'bad' : '',
                facts: [{ name: 'Tokens', words: tokensOf(one.tokens), tone: '' }],
              }),
            ),
        }),
      ],
      wanted.from,
    ),
  }
}

/** One key's Tade spend beside its provider's own figures, in separate facts and no total. */
function apiKeyRow(one: ApiKeyRow): PlainRow {
  return rowOf(one.id, one.label, {
    said: `${one.provider} · ${one.tokens} · ${one.today} today · ${one.week} in 7 days${one.problem ? ` · ${one.problem}` : ''}`,
    tone: one.problem === null ? '' : 'quiet',
    facts: [
      ...(one.reported === null
        ? []
        : [
            {
              name: `${one.provider} reported`,
              words: `${one.reported} used through this key`,
              tone: '' as const,
            },
          ]),
      ...(one.creditRemaining === null
        ? []
        : [{ name: 'Credit left', words: one.creditRemaining, tone: '' as const }]),
      ...(one.limit === null ? [] : [{ name: 'Key limit', words: one.limit, tone: '' as const }]),
      ...(one.limitRemaining === null
        ? []
        : [{ name: 'Key left', words: one.limitRemaining, tone: '' as const }]),
    ],
  })
}

/**
 * The headline: the money, and beside it what the plans' turns would have cost
 * at list price, said as what it is and never added to it — so a week run on
 * plans reads `≈$54 at list price · on plans, not billed` rather than `—`.
 */
function totalRow(view: SpendView): PlainRow {
  const money = moneyOf(view)
  const plan =
    view.usdOnPlan > 0
      ? `${view.onPlan === 'partly' ? '≥' : '≈'}${dollarsOf(view.usdOnPlan)} at list price · on plans, not billed`
      : ''
  const said = [money === '—' && plan !== '' ? '' : money, plan].filter((one) => one !== '')
  return rowOf('total', said.join(' · '), {
    facts: [
      { name: 'Tokens', words: tokensOf(view.tokens), tone: '' },
      { name: 'Working', words: timeOf(view.runtime), tone: '' },
      ...(view.tokensUnpriced > 0
        ? [
            {
              name: 'With no price',
              words: `${tokensOf(view.tokensUnpriced)} tokens`,
              tone: '' as const,
            },
          ]
        : []),
    ],
  })
}

function spendRow(one: SpendRow): PlainRow {
  return rowOf(one.label, one.label, {
    said: moneyOf({ ...one, hasCost: one.usd > 0 || one.priced !== 'none' }),
    facts: [
      { name: 'Tokens', words: tokensOf(one.tokens), tone: '' },
      ...(one.model === null ? [] : [{ name: 'Model', words: one.model, tone: '' as const }]),
      ...(one.runtime === null
        ? []
        : [{ name: 'Working', words: timeOf(one.runtime), tone: '' as const }]),
      ...(one.usdOnPlan > 0
        ? [
            {
              name: 'On a plan, not billed',
              words: `≈${dollarsOf(one.usdOnPlan)} at list price`,
              tone: '' as const,
            },
          ]
        : []),
    ],
  })
}

/** Money with which claim it is: billed, guessed by the harness, or priced here. */
function moneyOf(of: {
  usd: number
  usdExact: number
  usdEstimated: number
  usdListed: number
  hasCost: boolean
}): string {
  if (!of.hasCost && of.usd === 0) return '—'
  const parts = [
    of.usdExact > 0 ? `${dollarsOf(of.usdExact)} billed` : '',
    of.usdEstimated > 0 ? `${dollarsOf(of.usdEstimated)} guessed by the harness` : '',
    of.usdListed > 0 ? `${dollarsOf(of.usdListed)} priced by Tade` : '',
  ].filter((one) => one !== '')
  if (parts.length === 0) return '—'
  return parts.length === 1 ? (parts[0] as string) : `${dollarsOf(of.usd)}: ${parts.join(', ')}`
}

const dollarsOf = (usd: number): string =>
  `$${usd < 10 ? usd.toFixed(2) : Math.round(usd).toLocaleString('en-US')}`
const tokensOf = (n: number): string =>
  n < 1_000
    ? `${n}`
    : n < 1_000_000
      ? `${(n / 1_000).toFixed(n < 10_000 ? 1 : 0)}k`
      : `${(n / 1_000_000).toFixed(1)}M`
const timeOf = (runtime: Runtime): string =>
  runtime.ms > 0 ? `${duration(runtime.ms)}${runtime.running ? ', still going' : ''}` : '—'
const limitOf = (one: SpendView['budgets'][number]): string =>
  one.budget?.usd_per_day !== undefined
    ? `${dollarsOf(one.budget.usd_per_day)} a day`
    : `${tokensOf(one.budget?.tokens_per_day ?? 0)} tokens a day`

/** How many ranked rows a board draws before the rest are added up under Show all. */
const RANKED_SHOWN = 6
/** Bars a chart draws at most: past it a bar is a run of days added together. */
const CHART_BARS = 31

/** What the grouping's rows are, in the heading over them. */
const RANKED_BY: Readonly<Record<SpendBy, string>> = {
  agent: 'agent',
  project: 'project',
  model: 'model',
  harness: 'harness',
  account: 'sign-in',
  provider: 'provider',
}

/**
 * The board: everything a page draws in figures, each already said. Only what
 * the fold has — a tile with nothing to count is left out rather than drawn as
 * nought — and money said apart from what the same turns would have cost at
 * list price, which nobody is billed and which is in no total.
 */
export function usageBoard(view: SpendView, window: SpendWindow, swap: UsageSwap): UsageBoard {
  const over = SPEND_WINDOWS.find((one) => one.id === window)?.over ?? ''
  const nothing = view.tokens === 0 && view.rows.length === 0 ? `Nothing ${over}.` : ''
  return {
    nothing,
    tiles: tilesOf(view),
    plans: plansOf(view.plan),
    swap:
      view.plan.length === 0
        ? ''
        : swap.enabled
          ? `Moves to another account at ${swap.at}%`
          : 'Stays on its account',
    chart: chartOf(view),
    ranked: rankedOf(view),
    split: splitOf(view),
    agents: agentsOf(view),
    cost: costOf(view),
  }
}

function tilesOf(view: SpendView): UsageBoard['tiles'] {
  const tiles: UsageBoard['tiles'] = []
  const cache = view.split.fromCache
  tiles.push({
    key: 'tokens',
    figure: big(view.tokens),
    word: 'Tokens',
    more: cache === null ? '' : `${percent(cache)} from cache`,
  })
  const ran = view.runtime
  if (ran.runs > 0) {
    const worked = workedOf(ran)
    tiles.push({
      key: 'time',
      figure:
        worked === 'unrecorded'
          ? duration(ran.ms)
          : `${worked === 'partly' ? '≥' : ''}${duration(ran.workingMs)}`,
      word: worked === 'unrecorded' ? 'Agents open' : 'Agents working',
      more: `${duration(ran.ms)} open · ${ran.runs} ${ran.runs === 1 ? 'run' : 'runs'}`,
    })
  }
  const did = view.activity
  if (did.messages > 0)
    tiles.push({
      key: 'said',
      figure: grouped(did.messages),
      word: 'Your messages',
      more: 'Said to Tade',
    })
  if (did.agents > 0)
    tiles.push({
      key: 'agents',
      figure: grouped(did.agents),
      word: did.agents === 1 ? 'Agent' : 'Agents',
      more: `${grouped(did.turns)} ${did.turns === 1 ? 'turn' : 'turns'}`,
    })
  if (did.commits > 0)
    tiles.push({
      key: 'commits',
      figure: grouped(did.commits),
      word: did.commits === 1 ? 'Commit' : 'Commits',
      more: `+${compact(did.added)} −${compact(did.removed)}`,
    })
  return tiles
}

/**
 * Each sign-in's plan in a few words: its windows, the fullest toned. One that
 * could not tell is a quiet `?` with its reason kept for whoever asks, never a
 * paragraph on the page. Always now, whichever range is open.
 */
function plansOf(plan: readonly PlanRow[]): UsageBoard['plans'] {
  return [...plan]
    .sort((a, b) => Number(b.windows.length > 0) - Number(a.windows.length > 0))
    .map((one) => {
      if (one.windows.length === 0)
        return {
          key: one.label,
          name: one.label,
          said: '?',
          tone: 'quiet',
          why: one.cannotTell ?? '',
        }
      const most = Math.max(...one.windows.map((each) => each.used))
      const said = one.windows
        .map(
          (each) =>
            `${each.label} ${one.remembered ? '≥' : ''}${Math.round(each.used)}%${
              each.resetsIn === null ? '' : ` · resets in ${duration(each.resetsIn)}`
            }`,
        )
        .join(', ')
      return { key: one.label, name: one.label, said, tone: PRESSED[planPressure(most)], why: '' }
    })
}

const PRESSED: Readonly<Record<PlanPressure, Tone>> = { fine: 'good', warm: 'warn', tight: 'bad' }

/** Tokens per day — per hour inside one day — on a scale whose top is a round figure. */
function chartOf(view: SpendView): UsageBoard['chart'] {
  const hourly = view.hours.length > 0 && view.hours.length <= 24
  const bars = groupBars(hourly ? view.hours : view.days, CHART_BARS)
  const most = Math.max(0, ...bars.map((one) => one.tokens))
  const top = roundUp(most)
  const first = bars[0]
  const last = bars.at(-1)
  const days = (bars.length > 0 && bars.length <= 7) || hourly
  return {
    title: hourly ? 'Tokens per hour' : 'Tokens per day',
    said:
      first === undefined || last === undefined
        ? ''
        : hourly
          ? dateOf(first.at)
          : first.at === last.at
            ? dateOf(first.at)
            : `${dateOf(first.at)} – ${dateOf(last.at)}`,
    axis: top > 0 ? [big(top), big(top / 2), '0'] : [],
    bars: bars.map((one) => ({
      key: String(one.at),
      label: hourly ? hourOf(one.at) : days ? dayOf(one.at) : String(new Date(one.at).getDate()),
      figure: one.tokens > 0 ? big(one.tokens) : '',
      share: top > 0 ? one.tokens / top : 0,
    })),
  }
}

/** Where it went, biggest first, each against the biggest; the tail added up. */
function rankedOf(view: SpendView): UsageBoard['ranked'] {
  const sorted = [...view.rows].sort((a, b) => b.tokens - a.tokens)
  const top = Math.max(0, ...sorted.map((one) => one.share))
  const rows = sorted.map((one) => rankedRow(one, top))
  const shown = rows.length > RANKED_SHOWN + 1 ? RANKED_SHOWN : rows.length
  const rest = sorted.slice(shown)
  const restShare = rest.reduce((sum, one) => sum + one.share, 0)
  const names = view.led?.labels ?? []
  const led =
    view.led === null
      ? ''
      : `${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`} accounted for ${percent(view.led.share)} of tokens.`
  return {
    title: `Tokens by ${RANKED_BY[view.by]}`,
    led,
    rows,
    shown,
    other:
      rest.length === 0
        ? null
        : {
            key: 'other',
            name: `${rest.length} more`,
            model: '',
            // The tail can hold more than any one row. Cap it rather than let
            // it cover the figures or change the shown rows' scale under Show all.
            bar: top > 0 ? Math.min(1, restShare / top) : 0,
            figure: big(rest.reduce((sum, one) => sum + one.tokens, 0)),
            percent: percent(restShare),
            cost: '',
            tone: 'quiet',
          },
  }
}

function rankedRow(one: SpendRow, top: number): UsageRanked {
  // Money where there is any, and where a plan paid, what its turns would
  // have cost at list price — marked `≈` and quieter, because nobody is billed it.
  const listed = one.priced === 'none' && one.onPlan !== 'none'
  return {
    key: one.label,
    name: one.label,
    model: one.model ?? '',
    bar: top > 0 ? one.share / top : 0,
    figure: big(one.tokens),
    percent: percent(one.share),
    cost:
      one.priced !== 'none'
        ? `${MONEY_MARK[one.priced]}${dollarsOf(one.usd)}`
        : listed
          ? `${one.onPlan === 'partly' ? '≥' : ''}≈${dollarsOf(one.usdOnPlan)} at list`
          : '—',
    tone: one.priced === 'exact' ? '' : 'quiet',
  }
}

/** The tokens by kind, each with its share of those broken down. */
function splitOf(view: SpendView): UsageBoard['split'] {
  const split = view.split
  const kinds: [string, number][] = [
    ['Read from cache', split.cacheRead],
    ['Written to cache', split.cacheWrite],
    ['Output', split.output],
    ['New input', split.input],
  ]
  if (split.unsplit > 0) kinds.push(['Not broken down', split.unsplit])
  const total = kinds.reduce((sum, one) => sum + one[1], 0)
  if (total <= 0) return []
  return kinds.map(([name, n]) => ({ name, figure: big(n), share: n / total }))
}

/** What the agents did, a word and its figure; a figure nothing recorded is left out. */
function agentsOf(view: SpendView): UsageBoard['agents'] {
  const did = view.activity
  const facts: UsageBoard['agents'] = [{ name: 'Turns', figure: grouped(did.turns) }]
  if (did.longestTurnMs !== null)
    facts.push({ name: 'Longest turn', figure: duration(did.longestTurnMs) })
  if (did.turns > 0) {
    facts.push({
      name: 'Failed turns',
      figure: `${grouped(did.failedTurns)} · ${percent(did.failedTurns / did.turns)}`,
    })
    facts.push({ name: 'Stopped turns', figure: grouped(did.stoppedTurns) })
  }
  facts.push({ name: 'Context compactions', figure: grouped(did.compactions) })
  facts.push({ name: 'Questions for you', figure: grouped(did.questions) })
  return facts
}

/**
 * Every turn at list price, whoever paid — the figure people go to `ccusage`
 * for — with the money under it, each claim apart. A floor (`≥`) where some
 * turns had no rate, and those tokens said as tokens with no price.
 */
function costOf(view: SpendView): UsageBoard['cost'] {
  const figure =
    view.listPrice === 'none'
      ? '—'
      : `${view.listPrice === 'partly' ? '≥' : ''}≈${dollarsOf(view.usdAtList)}`
  const lines: UsageBoard['cost']['lines'] = [
    ...(view.usdExact > 0
      ? [{ name: 'Billed', figure: dollarsOf(view.usdExact), tone: '' as const }]
      : []),
    ...(view.usdEstimated > 0
      ? [
          {
            name: 'Guessed by the harness',
            figure: `~${dollarsOf(view.usdEstimated)}`,
            tone: 'quiet' as const,
          },
        ]
      : []),
    ...(view.usdListed > 0
      ? [
          {
            name: 'Priced by Tade',
            figure: `≈${dollarsOf(view.usdListed)}`,
            tone: 'quiet' as const,
          },
        ]
      : []),
  ]
  if (lines.length === 0) lines.push({ name: 'Billed', figure: '—', tone: 'quiet' })
  const unrated = view.tokensAtListUnrated
  return {
    name: 'At list price',
    figure,
    said: [
      'Known rates only, and not billed: plans pay a flat fee.',
      unrated > 0 ? `${big(unrated)} tokens with no price.` : '',
    ]
      .filter((one) => one !== '')
      .join(' '),
    lines,
  }
}

/** Bars added together a run at a time, so there are no more than `most`. */
function groupBars(
  bars: readonly { at: number; tokens: number }[],
  most: number,
): { at: number; tokens: number }[] {
  if (bars.length <= most) return [...bars]
  const size = Math.ceil(bars.length / most)
  const out: { at: number; tokens: number }[] = []
  for (let at = 0; at < bars.length; at += size) {
    const some = bars.slice(at, at + size)
    out.push({ at: some[0]?.at ?? 0, tokens: some.reduce((sum, one) => sum + one.tokens, 0) })
  }
  return out
}

/** The least of 1, 2, 2.5 and 5 times a power of ten at or over `n`: a scale's top. */
function roundUp(n: number): number {
  if (n <= 0) return 0
  const power = 10 ** Math.floor(Math.log10(n))
  for (const step of [1, 2, 2.5, 5, 10]) if (n <= step * power) return step * power
  return 10 * power
}

/** A share as a percent: whole where it is big, one place where small, never `0%` for some. */
function percent(share: number): string {
  if (share <= 0) return '0%'
  const at = share * 100
  if (at >= 10) return `${Math.round(at)}%`
  if (at >= 0.1) return `${at.toFixed(1)}%`
  return '<0.1%'
}

/** Tokens in their largest unit, to two places: `66.10B`, `403.22M`, `12.4k`. */
function big(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
  return String(Math.round(n))
}

const grouped = (n: number): string => Math.round(n).toLocaleString('en-US')
const compact = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : grouped(n)

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayOf = (at: number): string => {
  const date = new Date(at)
  return `${DAYS[date.getDay()]} ${date.getDate()}`
}
const dateOf = (at: number): string => {
  const date = new Date(at)
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`
}
const hourOf = (at: number): string => String(new Date(at).getHours()).padStart(2, '0')
