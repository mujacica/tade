import { answersFor, duration, pricesFrom, type Runtime } from '@tade/core'
import {
  type PlainPage,
  type PlainRow,
  type PlainWanted,
  partOf,
  plainNone,
  plainPaged,
  rowOf,
} from '@tade/web'
import { projects } from '../model.ts'
import {
  type ApiKeyRow,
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
    ...plainPaged(
      [
        // How much room is left comes first: on a plan that is the real question.
        partOf('plans', 'Plans', {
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
        partOf('total', 'Total', { rows: [totalRow(view)] }),
        partOf('rows', 'By what', {
          said: view.rows.length === 0 ? `Nothing ${over}.` : '',
          rows: view.rows.map((one) => spendRow(one)),
        }),
        partOf('budgets', 'Budgets today', {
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

const dollarsOf = (usd: number): string => `$${usd < 10 ? usd.toFixed(2) : Math.round(usd)}`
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
