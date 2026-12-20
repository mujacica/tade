import { noRuntime, noSpend, type PlanSource, planStandings, spendFrom } from '@tade/core/pure'
import { spendPanel } from '../../../src/panels/spend/state.ts'
import { apiKeyRows, spendView } from '../../../src/spend.ts'
import { base, frame, NOW, ran, type Scenario, usage } from './fixtures.ts'

// What the agents cost: by task and by model, priced and estimated kept apart.

/**
 * A morning's spend, the one the design was drawn with — and one model reached
 * three ways, which is what the last three groupings are for.
 *
 * `claude-opus-5` on a Claude Code subscription, `anthropic/claude-opus-5`
 * through an API key and `openrouter/anthropic/claude-opus-5` through a router
 * are the same weights reached three ways. The name is the only thing that
 * tells them apart, which is why the name column may never be cut without
 * saying so.
 *
 * The subscription's line still carries the dollars an older Tade wrote onto
 * it, because a journal is append-only and every journal has them. They are
 * not money and are in no total: what that agent used up is its plan's
 * windows, in the list below — and what the same tokens would have cost at the
 * published rate is the figure beside them, which is neither of those two and
 * is nobody's bill.
 */
const spent = [
  usage(null, 'openrouter/anthropic/claude-opus-5', 412_000, 0.58, {
    harness: 'durable',
    provider: 'openrouter',
    priced: 'exact',
  }),
  usage('checkout/stripe-v15', 'claude-opus-5', 880_000, 1.26, {
    harness: 'durable',
    provider: 'claude-code',
    plan: true,
    priced: 'estimate',
    // How they divide, which is the whole of what the estimate beside the plan
    // is made of: at the input rate alone this morning would be a fifth of what
    // it was, and most of an agent's day is the cheap kind.
    parts: { input: 80_000, output: 120_000, cacheRead: 680_000 },
  }),
  usage('checkout/refunds', 'anthropic/claude-opus-5', 460_000, 0.62, {
    harness: 'durable',
    provider: 'anthropic',
    priced: 'exact',
  }),
  usage('search/pagination', 'anthropic/claude-sonnet-5', 148_000, 0.2, {
    harness: 'durable',
    provider: 'anthropic',
    priced: 'exact',
  }),
  // A turn on a model nobody priced, on an API key, so the work was billed per
  // token and nobody who ran it will say what it cost. Tade prices it off the
  // published rate for the model and marks it `≈` — its own claim, never a
  // bill, and never added to one in silence.
  usage('search/reindex', 'gpt-5.3-codex', 620_000, 0, {
    harness: 'durable',
    account: 'work',
    priced: 'none',
    parts: { input: 60_000, output: 20_000, cacheRead: 540_000 },
  }),
]

/**
 * What every sign-in there is says about its plan: the list the strip's toggle
 * moves along, and what somebody is told when one of them is nearly gone.
 *
 * Pi Durable's own sign-in, a Claude Code plan with most of a five-hour window
 * gone; a second one the orchestrator runs as, nearly out for the week — which
 * is what the strip has a name and a toggle for rather than one bar; and a
 * work account on a key, which the `search` project runs as and which says
 * nothing about a plan because it is paid per token.
 */
const plans: PlanSource[] = [
  {
    harness: 'durable',
    account: null,
    can: 'while-working',
    pays: 'plan',
    why: 'hears a Claude Code plan’s windows with every answer, so there is nothing to say until one of its agents has replied',
    said: {
      at: NOW - 6 * 60_000,
      windows: [
        { label: '5h', used: 78, resetsAt: NOW + 4_920_000 },
        { label: '7d', used: 31, resetsAt: NOW + 3 * 86_400_000 },
      ],
    },
    uses: { newAgents: true, projects: [] },
  },
  // A second sign-in, which the orchestrator runs as: the two must read as two,
  // on every surface that names them.
  {
    harness: 'durable',
    account: 'personal',
    can: 'while-working',
    pays: 'plan',
    why: 'hears a Claude Code plan’s windows with every answer, so there is nothing to say until one of its agents has replied',
    said: {
      at: NOW - 22 * 60_000,
      windows: [{ label: '7d', used: 93, resetsAt: NOW + 86_400_000 }],
    },
    uses: { newAgents: false, projects: [], orchestrator: true },
  },
  {
    harness: 'durable',
    account: 'work',
    can: 'while-working',
    pays: 'per-token',
    why: 'hears a Claude Code plan’s windows with every answer, so there is nothing to say until one of its agents has replied',
    said: null,
    uses: { newAgents: false, projects: ['search'] },
  },
]

/**
 * What the strip says this morning cost, for the two screens that also draw
 * the page. The same morning as `spent` and the same total: a strip and a page
 * on one screen saying two different things about one figure is the bug both
 * of them exist to prevent. Only here, because only here is the page open —
 * every other screen keeps the base fixture's simpler morning.
 */
const strip = {
  tokens: 2_520_000,
  usd: 1.88,
  hasCost: true,
  // And what the subscription's share of it would have cost at list price: the
  // same figure the page works out from the same events, because a strip and a
  // page disagreeing about one number is the bug both of them prevent.
  usdOnPlan: 3.74,
  onPlan: 'listed' as const,
  byTask: {
    'checkout/stripe-v15': { tokens: 880_000, usd: 0 },
    'checkout/refunds': { tokens: 460_000, usd: 0.62 },
    'search/pagination': { tokens: 148_000, usd: 0.2 },
    'search/reindex': { tokens: 620_000, usd: 0.48 },
  },
  runtime: { ...noRuntime(), ms: 7_500_000, runs: 3, running: true, workingMs: 3_100_000 },
}

/** One OpenRouter key beside the plans: this journal's fold and OpenRouter's own reading. */
const openrouter = spendFrom(spent, { since: 0 }).byProvider.openrouter ?? noSpend()
const keyFold = [
  {
    provider: 'openrouter',
    credential: { kind: 'env-key' as const, variable: 'OPENROUTER_API_KEY' },
    today: openrouter,
    week: openrouter,
    reportedUsd: 12.5,
    creditRemaining: 46,
    limit: 50,
    limitRemaining: 20,
    reportedAt: NOW,
    problem: null,
  },
]
const apiKeys = apiKeyRows(keyFold)

/**
 * The same morning on a subscription: every token counted, every hour counted,
 * and no money anywhere — which is what a harness whose own sign-in is a plan
 * reports, and the day the strip used to draw as `today` with an empty slot in
 * front of it.
 */
const unpriced = {
  tokens: 2_520_000,
  usd: 0,
  hasCost: false,
  // Nobody is billed a plan per turn, and the morning still had a list price:
  // the one dollar figure a subscription's day has, marked as somebody else's
  // arithmetic and standing in no total.
  usdOnPlan: 11.4,
  onPlan: 'listed' as const,
  byTask: {
    'checkout/stripe-v15': { tokens: 880_000, usd: 0 },
    'checkout/refunds': { tokens: 460_000, usd: 0 },
    'search/pagination': { tokens: 148_000, usd: 0 },
    'search/reindex': { tokens: 620_000, usd: 0 },
  },
  runtime: strip.runtime,
}

export const SPEND_SCREENS: Scenario[] = [
  {
    name: 'spend',
    about:
      'The Spend panel: the orchestrator and every agent today, each project against its budget, how much of each subscription is left, and an OpenRouter key’s Tade spend beside OpenRouter’s own figure.',
    state: { ...base(), panel: spendPanel() },
    frame: frame({
      spend: strip,
      plan: planStandings(plans, NOW),
      apiKeys,
      spendView: spendView(spent, {
        window: 'today',
        by: 'agent',
        now: NOW,
        openedAt: NOW - 3_600_000,
        projects: ['checkout', 'search', 'infra'],
        budgets: { checkout: { usd_per_day: 5 } },
        runs: ran,
        plan: plans,
        apiKeys: keyFold,
      }),
    }),
  },

  {
    name: 'spend-by-model',
    about:
      'The Spend panel grouped by model, where the same model reached three ways — a Claude Code ' +
      'subscription, an API key and a router — is one row under the model\u2019s own name, and the ' +
      'groupings beside it are what tell the three bills apart.',
    state: { ...base(), panel: { ...spendPanel(), by: 'model' as const } },
    frame: frame({
      spend: strip,
      plan: planStandings(plans, NOW),
      apiKeys,
      spendView: spendView(spent, {
        window: 'today',
        by: 'model',
        now: NOW,
        openedAt: NOW - 3_600_000,
        projects: ['checkout', 'search', 'infra'],
        budgets: { checkout: { usd_per_day: 5 } },
        runs: ran,
        plan: plans,
        apiKeys: keyFold,
      }),
    }),
  },
  {
    name: 'a-day-nobody-priced',
    about:
      'A morning on a subscription: the tokens and the hours are there and the money is not, so the ' +
      'strip never draws $0.00, which reads as free. What is left of the plan is the figure that ' +
      'means anything here, beside what the morning would have cost at list price, which is ' +
      'nobody\u2019s bill; with no rate for its turns either, it draws no cost at all.',
    state: base(),
    frame: frame({ spend: unpriced, plan: planStandings(plans, NOW) }),
  },
]
