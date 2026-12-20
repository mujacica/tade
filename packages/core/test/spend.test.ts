import { describe, expect, it } from 'vitest'
import { checkBudget } from '../src/budget.ts'
import type { TadeEvent } from '../src/events.ts'
import { estimateUsd, type ModelPrice, PRICES_TAKEN, priceFor, pricesFrom } from '../src/prices.ts'
import {
  keySpendFrom,
  listPriceOf,
  modelDetail,
  modelIdentity,
  modelIn,
  modelLastRunOn,
  modelsSaid,
  noSpend,
  onPlanOf,
  pricedOf,
  runFactsFrom,
  spendFrom,
  startOfToday,
  UNRECORDED,
} from '../src/spend.ts'

// Money is the one thing here that is not derived from git, so the rule is
// that no two kinds of it are ever added in silence: what a provider billed,
// what a harness guessed and what a published rate makes of the tokens are
// three claims, and a bucket says which of them it holds.

const NOW = Date.parse('2026-09-13T12:00:00Z')

const usage = (over: Partial<TadeEvent> & { detail?: Record<string, unknown> } = {}): TadeEvent =>
  ({
    seq: 1,
    ts: '2026-09-13T11:00:00.000Z',
    type: 'usage',
    urgency: 'routine',
    task: 'checkout/refunds',
    lane: null,
    run: 'r1',
    ...over,
    detail: {
      model: 'claude-opus-5',
      input: 100,
      output: 50,
      tokens: 150,
      usd: 0.25,
      ...over.detail,
    },
  }) as TadeEvent

describe('spendFrom', () => {
  it('has spent nothing when nothing has run', () => {
    expect(spendFrom([], { since: 0 }).total).toEqual(noSpend())
  })

  it('adds up tokens and money, by project and by model', () => {
    const report = spendFrom(
      [
        usage(),
        usage({ task: 'checkout/stripe-v15' }),
        usage({
          task: 'search/pagination',
          detail: { model: 'deepseek-v3', usd: 0.01, tokens: 20 },
        }),
      ],
      { since: 0 },
    )
    expect(report.total.usd).toBeCloseTo(0.51)
    expect(report.byProject.checkout?.usd).toBeCloseTo(0.5)
    expect(report.byProject.search?.usd).toBeCloseTo(0.01)
    expect(report.byModel['claude-opus-5']?.tokens).toBe(300)
  })

  it('ignores anything before the window', () => {
    const old = usage({ ts: '2026-09-12T11:00:00.000Z' })
    expect(spendFrom([old], { since: startOfToday(NOW) }).total.tokens).toBe(0)
  })

  it('ignores events that are not about spending', () => {
    const other = { ...usage(), type: 'tool_call' } as TadeEvent
    expect(spendFrom([other], { since: 0 }).total.tokens).toBe(0)
  })

  it('tells free apart from unpriced', () => {
    // A subscription reports tokens and no money. That is not zero spend, it
    // is unknown spend, and a dollar budget cannot police it.
    const subscription = spendFrom([usage({ detail: { usd: 0, tokens: 900 } })], { since: 0 })
    expect(subscription.total.hasCost).toBe(false)
    expect(subscription.total.tokens).toBe(900)
    expect(spendFrom([usage()], { since: 0 }).total.hasCost).toBe(true)
  })
})

describe('startOfToday', () => {
  it('is local midnight, which is what today means to a person', () => {
    const start = startOfToday(NOW)
    const date = new Date(start)
    expect(date.getHours()).toBe(0)
    expect(date.getMinutes()).toBe(0)
    expect(start).toBeLessThanOrEqual(NOW)
  })
})

// How it was reached, which is what tells one model's three rows apart.
//
// `claude-opus-5` on a subscription, `anthropic/claude-opus-5` through an API
// key and `openrouter/anthropic/claude-opus-5` through a router are the same
// weights and three different bills. The harness, the sign-in and the provider
// are what say which — and every one of them is read off what somebody wrote
// down, never off the model's name.
describe('what a run was', () => {
  const started = (over: Partial<TadeEvent> & { detail?: Record<string, unknown> }): TadeEvent =>
    ({
      seq: 1,
      ts: '2026-09-13T10:00:00.000Z',
      type: 'run_started',
      urgency: 'notable',
      task: 'checkout/refunds',
      lane: null,
      run: 'r1',
      ...over,
      detail: { ...over.detail },
    }) as TadeEvent

  it('files spend by the harness, the sign-in and the provider the event carries', () => {
    const report = spendFrom(
      [
        usage({
          run: 'r1',
          detail: { harness: 'claude-code', account: 'work', provider: 'anthropic', usd: 1 },
        }),
        usage({ run: 'r2', detail: { harness: 'pi', provider: 'openrouter', usd: 2 } }),
      ],
      { since: 0 },
    )
    expect(report.byHarness['claude-code']?.usd).toBe(1)
    expect(report.byHarness.pi?.usd).toBe(2)
    // A sign-in is the harness alone for its own, `harness@account` for an
    // account's — the same spelling its adapter is filed under.
    expect(Object.keys(report.byAccount).sort()).toEqual(['claude-code@work', 'pi'])
    expect(report.byProvider.anthropic?.usd).toBe(1)
    expect(report.byProvider.openrouter?.usd).toBe(2)
  })

  it('reads it off the run that opened it, for usage that predates carrying its own', () => {
    const runs = runFactsFrom([
      started({ run: 'r1', detail: { adapter: 'claude-code', account: 'work' } }),
    ])
    const report = spendFrom([usage({ run: 'r1', detail: { usd: 3 } })], { since: 0, runs })
    expect(report.byHarness['claude-code']?.usd).toBe(3)
    expect(report.byAccount['claude-code@work']?.usd).toBe(3)
  })

  it('never reads the provider out of the model name', () => {
    // `anthropic/claude-opus-5` reached through OpenRouter is a real route on
    // a real machine. Guessing from the name would file this under Anthropic
    // and look certain about it, so the answer is that nobody said.
    const report = spendFrom(
      [usage({ run: 'r9', detail: { model: 'anthropic/claude-opus-5', usd: 1 } })],
      { since: 0 },
    )
    expect(Object.keys(report.byProvider)).toEqual([UNRECORDED])
    expect(report.byProvider.anthropic).toBeUndefined()
  })

  it('says nothing recorded rather than inventing a harness called unknown', () => {
    const report = spendFrom([usage({ run: null, detail: { usd: 1 } })], { since: 0 })
    expect(report.byHarness[UNRECORDED]?.usd).toBe(1)
    expect(report.byModel['claude-opus-5']?.usd).toBe(1)
    // And a usage event with no model at all goes in the same kind of bucket,
    // never under a model called `unknown`.
    const none = spendFrom([usage({ detail: { model: undefined, usd: 1 } })], { since: 0 })
    expect(none.byModel[UNRECORDED]?.usd).toBe(1)
  })

  it('reports which run was on which model, for runtime to be timed by', () => {
    const said = modelsSaid([
      usage({ run: 'r1', detail: { model: 'claude-opus-5' } }),
      usage({ run: 'r2', detail: { model: 'gpt-5' } }),
    ])
    expect(said.get('r1')).toBe('claude-opus-5')
    expect(said.get('r2')).toBe('gpt-5')
  })
})

// Priced and estimated money are both real dollars, both go in the total, and
// neither goes in silently.
describe('priced or guessed', () => {
  it('keeps what was priced apart from what was estimated', () => {
    const report = spendFrom(
      [
        usage({ detail: { usd: 1.5, priced: 'exact' } }),
        usage({ detail: { usd: 0.5, priced: 'estimate' } }),
      ],
      { since: 0 },
    )
    expect(report.total.usd).toBe(2)
    expect(report.total.usdExact).toBe(1.5)
    expect(report.total.usdEstimated).toBe(0.5)
    expect(pricedOf(report.total)).toBe('mixed')
  })

  it('counts money nobody vouched for as an estimate', () => {
    // A harness that never said is not a harness that priced it: money with
    // no word beside it is money nobody stands behind.
    const report = spendFrom([usage({ detail: { usd: 2 } })], { since: 0 })
    expect(pricedOf(report.total)).toBe('estimate')
    expect(report.total.usdEstimated).toBe(2)
  })

  it('is no kind of money at all when nothing reported any', () => {
    // A subscription reports tokens and no price. Zero dollars from one is not
    // free, and an estimate of nothing is not an estimate.
    const report = spendFrom([usage({ detail: { usd: 0, priced: 'estimate' } })], { since: 0 })
    expect(pricedOf(report.total)).toBe('none')
    expect(report.total.hasCost).toBe(false)
  })
})

// A journal is years long and holds what every Tade that ever wrote it
// believed. What a harness *is* — the provider it reaches, whether its money
// is money — is a fact about the harness and not about any one line, so it is
// the same answer for a line written today and a line written last spring.
describe('what a reader may believe about a harness', () => {
  /**
   * The shape of the journal this was reported from: one Claude Code agent on
   * a subscription and one pi agent through a router, the same model spelled
   * each harness's own way, and a route that had written `openrouter` onto
   * every line of both because the config said so.
   */
  const BOTH: TadeEvent[] = [
    usage({
      run: 'r1',
      task: 'tade/spend',
      detail: {
        model: 'claude-opus-5',
        modelId: 'anthropic/claude-opus-5',
        harness: 'claude-code',
        provider: 'openrouter',
        priced: 'estimate',
        tokens: 900_000,
        usd: 954.51,
      },
    }),
    usage({
      run: 'r2',
      task: 'tade/queue',
      detail: {
        model: 'claude-opus-5',
        modelId: 'openrouter/anthropic/claude-opus-5',
        harness: 'pi',
        provider: 'openrouter',
        priced: 'exact',
        tokens: 140_000,
        usd: 78.23,
      },
    }),
  ]

  it('files the money and the tokens where each belongs', () => {
    const report = spendFrom(BOTH, { since: 0 })
    // The plan's turns are tokens and no money; pi's are money it priced.
    expect(report.total.usd).toBe(78.23)
    expect(report.total.usdExact).toBe(78.23)
    expect(report.total.usdEstimated).toBe(0)
    expect(report.total.tokens).toBe(1_040_000)
    expect(pricedOf(report.total)).toBe('exact')
    expect(report.byHarness['claude-code']?.usd).toBe(0)
    expect(report.byHarness['claude-code']?.tokens).toBe(900_000)
    expect(report.byHarness.pi?.usd).toBe(78.23)
    // Both spellings are one model, and its hours and its money are one row.
    expect(Object.keys(report.byModel)).toEqual(['claude-opus-5'])
  })

  it('does not believe a router beside a harness that cannot reach one', () => {
    const report = spendFrom(BOTH, { since: 0 })
    // Claude Code reaches Anthropic through its own sign-in and no router, so
    // the tokens of that agent are Anthropic's whatever the route wished; pi
    // is the harness that really routes, and its line stands as recorded.
    expect(report.byProvider.anthropic?.tokens).toBe(900_000)
    expect(report.byProvider.anthropic?.usd).toBe(0)
    expect(report.byProvider.openrouter?.usd).toBe(78.23)
    expect(report.byProvider.openrouter?.tokens).toBe(140_000)
  })

  it('leaves a harness it does not know exactly as it was recorded', () => {
    // A journal written by a newer Tade, or by one with a harness this one
    // does not run: nothing is invented, and nothing is taken away.
    const report = spendFrom(
      [usage({ detail: { harness: 'something-else', provider: 'a-router', usd: 4 } })],
      { since: 0 },
    )
    expect(report.byProvider['a-router']?.usd).toBe(4)
  })

  it('keeps how much effort nobody could price, so a total can say what it misses', () => {
    // The finding this is here for: Codex declares `usd: 'none'` and reports
    // tokens and never a dollar, so a total beside a harness that does price
    // comes out looking complete with one agent's cost missing from it.
    const report = spendFrom(
      [
        ...BOTH,
        usage({
          run: 'r3',
          task: 'tade/codex-work',
          detail: { harness: 'codex', tokens: 300_000, usd: 0, priced: 'estimate' },
        }),
      ],
      { since: 0 },
    )
    // 900k of Claude Code's plan and 300k of Codex's: effort in the total
    // that no figure of money in it covers.
    expect(report.total.tokensUnpriced).toBe(1_200_000)
    expect(report.total.tokens).toBe(1_340_000)
    expect(report.total.usd).toBe(78.23)
    // And the money in it is still exactly the money somebody was billed, so
    // this only ever adds what to say and never changes what is counted.
    expect(pricedOf(report.total)).toBe('exact')
    expect(report.byHarness.codex?.tokensUnpriced).toBe(300_000)
    expect(report.byHarness.pi?.tokensUnpriced).toBe(0)
  })

  it('counts an account billed per token as priced effort, plan or no plan', () => {
    // The flag follows `isMoney` and nothing else: a sign-in added beside a
    // subscription may be billed per token, and its tokens are covered by the
    // dollars beside them.
    const report = spendFrom(
      [usage({ detail: { harness: 'codex', account: 'billed', tokens: 500, usd: 2 } })],
      { since: 0 },
    )
    expect(report.total.tokensUnpriced).toBe(0)
  })

  it('leaves an account beside a subscription its own money', () => {
    // A sign-in added beside the harness's own may be billed per token, and
    // the harness's own plan says nothing about it.
    const report = spendFrom(
      [
        usage({
          detail: { harness: 'claude-code', account: 'billed', usd: 3, priced: 'estimate' },
        }),
      ],
      { since: 0 },
    )
    expect(report.byAccount['claude-code@billed']?.usd).toBe(3)
    expect(pricedOf(report.total)).toBe('estimate')
  })

  it('reads an account written down as a subscription as a plan, the way the PLAN list does', () => {
    // A second Claude Code plan beside the first. It was read as money because
    // it was an account, so its turns were priced at list and drawn as bills
    // under the first plan's tokens: the same work, two claims.
    const turn = (account: string) =>
      usage({
        detail: {
          harness: 'claude-code',
          account,
          model: 'claude-opus-5',
          input: 1_000_000,
          output: 0,
          tokens: 1_000_000,
          usd: 0,
          priced: 'none',
        },
      })
    const accounts = {
      personal: { kind: 'subscription' },
      metered: { kind: 'api-key' },
    } as const
    const report = spendFrom([turn('personal'), turn('metered'), turn('gone')], {
      since: 0,
      accounts,
    })
    const plan = report.byAccount['claude-code@personal']
    expect(plan?.usd).toBe(0)
    expect(plan?.hasCost).toBe(false)
    expect(plan?.usdOnPlan).toBeGreaterThan(0)
    // Billed per token, and priced here off the published rate.
    expect(report.byAccount['claude-code@metered']?.usdListed).toBeGreaterThan(0)
    // One the reader was told nothing about keeps its money: dropping a bill
    // is the worse mistake.
    expect(report.byAccount['claude-code@gone']?.usdListed).toBeGreaterThan(0)
    // And so does every account, where nobody handed the reader the config.
    const told = spendFrom([turn('personal')], { since: 0 })
    expect(told.total.usdListed).toBeGreaterThan(0)
  })
})

// One model has as many spellings as there are ways of reaching it, and the
// journal is full of all of them: the one this was written from had
// `claude-opus-5` 9,846 times, `openrouter/anthropic/claude-opus-5` 5,858,
// `anthropic/claude-opus-5` 256 and `openrouter/moonshotai/kimi-k2.6` 12 —
// two models, spelled four ways, drawn as four rows.
describe('one name for one model', () => {
  it('reads the model out of every spelling of it', () => {
    for (const said of [
      'claude-opus-5',
      'anthropic/claude-opus-5',
      'openrouter/anthropic/claude-opus-5',
    ]) {
      expect(modelIdentity(said).name).toBe('claude-opus-5')
    }
    expect(modelIdentity('openrouter/moonshotai/kimi-k2.6').name).toBe('kimi-k2.6')
  })

  it('keeps the spelling that reaches it again, which is not its name', () => {
    // Handed back to a harness to start an agent on: a bare `claude-opus-5` is
    // offered by several providers and pi refuses to guess between them.
    const found = modelIdentity('anthropic/claude-opus-5', 'openrouter')
    expect(found.id).toBe('anthropic/claude-opus-5')
    expect(found.provider).toBe('openrouter')
  })

  it('never reads the provider out of the name', () => {
    // `anthropic/claude-opus-5` reached through OpenRouter is a real route on
    // a real machine, and a guess would file that spend under Anthropic.
    expect(modelIdentity('anthropic/claude-opus-5').provider).toBe(UNRECORDED)
  })

  it('says nothing recorded rather than inventing a model of that name', () => {
    for (const said of [undefined, null, '', '   ', 42, 'anthropic/']) {
      expect(modelIdentity(said).name).toBe(UNRECORDED)
    }
  })

  it('writes the name, and the spelling only where they differ', () => {
    expect(modelDetail('claude-opus-5')).toEqual({ model: 'claude-opus-5' })
    expect(modelDetail('openrouter/anthropic/claude-opus-5')).toEqual({
      model: 'claude-opus-5',
      modelId: 'openrouter/anthropic/claude-opus-5',
    })
    // Absent, not null: a key holding nothing reads as a model called nothing.
    expect(modelDetail(null)).toEqual({})
  })

  it('reads an event written either way', () => {
    // A journal is years long: the old events hold the whole spelling under
    // `model`, and the new ones hold the name there and the spelling beside it.
    expect(modelIn(usage({ detail: { model: 'openrouter/anthropic/claude-opus-5' } })).name).toBe(
      'claude-opus-5',
    )
    const now = usage({
      detail: { model: 'claude-opus-5', modelId: 'openrouter/anthropic/claude-opus-5' },
    })
    expect(modelIn(now).name).toBe('claude-opus-5')
    expect(modelIn(now).id).toBe('openrouter/anthropic/claude-opus-5')
  })

  it('adds every spelling of one model into one row', () => {
    const report = spendFrom(
      [
        usage({ detail: { model: 'claude-opus-5', tokens: 100, usd: 1 } }),
        usage({ detail: { model: 'anthropic/claude-opus-5', tokens: 100, usd: 1 } }),
        usage({ detail: { model: 'openrouter/anthropic/claude-opus-5', tokens: 100, usd: 1 } }),
        usage({ detail: { model: 'openrouter/moonshotai/kimi-k2.6', tokens: 10, usd: 0.1 } }),
      ],
      { since: 0 },
    )
    expect(Object.keys(report.byModel).sort()).toEqual(['claude-opus-5', 'kimi-k2.6'])
    expect(report.byModel['claude-opus-5']?.tokens).toBe(300)
    expect(report.byModel['claude-opus-5']?.usd).toBeCloseTo(3)
  })

  it('gives back the last model one harness ran a task on, and never another’s', () => {
    const events = [
      usage({ type: 'run_model', detail: { model: 'kimi-k2.6', harness: 'pi' } }),
      usage({
        type: 'run_model',
        detail: {
          model: 'claude-opus-5',
          modelId: 'anthropic/claude-opus-5',
          harness: 'claude-code',
        },
      }),
    ]
    // The spelling that reaches it again, which is what a harness is handed.
    expect(modelLastRunOn(events, 'checkout/refunds', 'claude-code')).toBe(
      'anthropic/claude-opus-5',
    )
    // Moved back to pi, it is pi's last model — a Claude Code alias would be
    // a name pi never heard of, which is an agent that exits before reading
    // a word.
    expect(modelLastRunOn(events, 'checkout/refunds', 'pi')).toBe('kimi-k2.6')
    // Another task's model is not this one's, and nothing said is nothing.
    expect(modelLastRunOn(events, 'checkout/search', 'pi')).toBeUndefined()
    expect(
      modelLastRunOn([usage({ detail: { model: '', harness: 'pi' } })], 'checkout/refunds', 'pi'),
    ).toBeUndefined()
  })

  it('takes a line written before runs said which harness they were in', () => {
    // Nothing else can be done with it, and it is what the journal has.
    const old = [usage({ detail: { model: 'openrouter/anthropic/claude-opus-5' } })]
    expect(modelLastRunOn(old, 'checkout/refunds', 'pi')).toBe('openrouter/anthropic/claude-opus-5')
  })

  it('folds what a run said it was on, however the run said it', () => {
    const said = modelsSaid([
      usage({ run: 'r1', detail: { model: 'openrouter/anthropic/claude-opus-5' } }),
      usage({ run: 'r2', type: 'run_model', detail: { model: 'kimi-k2.6' } }),
      // Nothing said is not a model called nothing: it leaves no entry at all.
      usage({ run: 'r3', detail: { model: '' } }),
    ])
    expect(said.get('r1')).toBe('claude-opus-5')
    expect(said.get('r2')).toBe('kimi-k2.6')
    expect(said.has('r3')).toBe(false)
  })
})

// What the harnesses will not price, Tade prices — and what has no per-token
// cost at all it may never price. The three rules below are the whole of it.
describe('pricing what a harness will not', () => {
  /** A Codex turn on an API key: billed per token, and Codex prices nothing. */
  const codex = (detail: Record<string, unknown> = {}): TadeEvent =>
    usage({
      run: 'r9',
      task: 'checkout/refunds',
      detail: {
        model: 'gpt-5.3-codex',
        harness: 'codex',
        account: 'work',
        priced: 'none',
        input: 1_000_000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 1_000_000,
        usd: 0,
        ...detail,
      },
    })

  it('prices a run whose harness reports nothing, from its tokens and its model', () => {
    const report = spendFrom([codex()], { since: 0 })
    // A million input tokens of gpt-5.3-codex at $1.75 per million.
    expect(report.total.usd).toBeCloseTo(1.75, 6)
    expect(report.total.usdListed).toBeCloseTo(1.75, 6)
    expect(report.total.usdExact).toBe(0)
    expect(report.total.usdEstimated).toBe(0)
    expect(pricedOf(report.total)).toBe('listed')
    // And it is no longer effort the money figure says nothing about.
    expect(report.total.tokensUnpriced).toBe(0)
    expect(report.total.hasCost).toBe(true)
  })

  it('charges each kind of token at its own rate', () => {
    // A cache read is a tenth of input, which is most of an agent's day: at
    // the input rate this run would be ten times the bill it is.
    const report = spendFrom([codex({ input: 0, cacheRead: 1_000_000, tokens: 1_000_000 })], {
      since: 0,
    })
    expect(report.total.usd).toBeCloseTo(0.175, 6)
  })

  it('leaves a model nothing has a rate for unknown, rather than inventing one', () => {
    const report = spendFrom([codex({ model: 'some-model-nobody-published' })], { since: 0 })
    expect(report.total.usd).toBe(0)
    expect(report.total.usdListed).toBe(0)
    expect(pricedOf(report.total)).toBe('none')
    expect(report.total.hasCost).toBe(false)
    // The tokens are still effort no figure of money covers, and say so.
    expect(report.total.tokensUnpriced).toBe(1_000_000)
  })

  /** Claude Code on its own sign-in: a plan, so a flat fee and no price per turn. */
  const onPlan = (detail: Record<string, unknown> = {}): TadeEvent =>
    usage({
      run: 'r8',
      detail: {
        model: 'claude-opus-5',
        harness: 'claude-code',
        priced: 'none',
        input: 10_000_000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 10_000_000,
        usd: 0,
        ...detail,
      },
    })

  it('never turns a subscription’s turns into money', () => {
    // $954 of list price standing in a total beside $78 somebody was billed is
    // the figure this rule exists to refuse. The tokens stay, the money does
    // not, and no figure a budget or a total reads may move.
    const report = spendFrom([onPlan()], { since: 0 })
    expect(report.total.usd).toBe(0)
    expect(report.total.usdExact).toBe(0)
    expect(report.total.usdEstimated).toBe(0)
    expect(report.total.usdListed).toBe(0)
    expect(pricedOf(report.total)).toBe('none')
    expect(report.total.hasCost).toBe(false)
    // And the money figure still covers none of those tokens, because the
    // estimate below is not money.
    expect(report.total.tokensUnpriced).toBe(10_000_000)
  })

  it('tells a plan’s turns from money nobody could price', () => {
    // Both leave their tokens in `tokensUnpriced`, and only one of them is a
    // bill: what is left past `tokensOnPlan` was spent, and nobody can say how
    // much — which is what decides whether the strip's day says `—` or nothing.
    const report = spendFrom([onPlan(), codex({ model: 'some-model-nobody-published' })], {
      since: 0,
    })
    expect(report.total.tokensUnpriced).toBe(11_000_000)
    expect(report.total.tokensOnPlan).toBe(10_000_000)
    expect(spendFrom([codex()], { since: 0 }).total.tokensOnPlan).toBe(0)
  })

  it('estimates a subscription’s turns beside the money, from its tokens', () => {
    // Ten million input tokens of claude-opus-5 at $5 per million. Nobody is
    // billed it; it is what `ccusage` would say the morning came to.
    const report = spendFrom([onPlan()], { since: 0 })
    expect(report.total.usdOnPlan).toBeCloseTo(50, 6)
    expect(report.total.usdAtList).toBeCloseTo(50, 6)
    expect(onPlanOf(report.total)).toBe('listed')
    expect(listPriceOf(report.total)).toBe('listed')
    // In every bucket the tokens went to, so the page can ask by sign-in.
    expect(report.byHarness['claude-code']?.usdOnPlan).toBeCloseTo(50, 6)
    expect(report.byAccount['claude-code']?.usdOnPlan).toBeCloseTo(50, 6)
    expect(report.byTask['checkout/refunds']?.usdOnPlan).toBeCloseTo(50, 6)
  })

  it('estimates a Codex subscription’s turns the same way', () => {
    // Codex declares it prices nothing on any account, and on its own sign-in
    // a plan pays: the same two answers as Claude Code, for the same reasons.
    // Written the way Codex writes one — no `account` key at all, which is what
    // its own sign-in looks like in the journal.
    const report = spendFrom(
      [
        onPlan({
          model: 'gpt-5.3-codex',
          harness: 'codex',
          input: 1_000_000,
          output: 0,
          cacheRead: 0,
          tokens: 1_000_000,
        }),
      ],
      { since: 0 },
    )
    expect(report.total.usd).toBe(0)
    expect(report.total.hasCost).toBe(false)
    expect(report.total.usdOnPlan).toBeCloseTo(1.75, 6)
    expect(onPlanOf(report.total)).toBe('listed')
  })

  it('leaves a turn unpriced where its prompt may have been past its rate’s length', () => {
    // A million tokens of prompt on Haiku 5.5 may have been one request over
    // 100,000 or twenty under it, a factor of five apart.
    const report = spendFrom([codex({ model: 'claude-haiku-5-5' })], { since: 0 })
    expect(report.total.usd).toBe(0)
    expect(report.total.usdListed).toBe(0)
    expect(report.total.tokensUnpriced).toBe(1_000_000)
    // And a plan's turn of it is what its list-price figure is missing.
    const plan = spendFrom([onPlan({ model: 'claude-haiku-5-5' })], { since: 0 })
    expect(plan.total.usdOnPlan).toBe(0)
    expect(plan.total.tokensOnPlanUnrated).toBe(10_000_000)
  })

  it('prices a Grok plan’s turn at xAI’s list rate apart from any money, and never as $0.00', () => {
    // Grok stamps no price on a SuperGrok or X Premium plan's turn — a missing
    // cost is unknown, not free — so its own sign-in is a plan, like Claude
    // Code's and Codex's.
    const report = spendFrom(
      [
        onPlan({
          model: 'grok-4.6',
          harness: 'grok',
          input: 100_000,
          output: 10_000,
          cacheRead: 50_000,
          cacheWrite: 0,
          tokens: 160_000,
        }),
      ],
      { since: 0 },
    )
    expect(report.total.usd).toBe(0)
    expect(report.total.hasCost).toBe(false)
    // $2 a million in, $6 out, $0.50 for a cache read.
    expect(report.total.usdOnPlan).toBeCloseTo((100_000 * 2 + 10_000 * 6 + 50_000 * 0.5) / 1e6, 9)
    expect(onPlanOf(report.total)).toBe('listed')
  })

  it('leaves a Grok turn whose prompts reached 200,000 tokens unrated, since every token may have cost double', () => {
    const report = spendFrom(
      [onPlan({ model: 'grok-4.6', harness: 'grok', input: 150_000, cacheRead: 50_000 })],
      { since: 0 },
    )
    expect(report.total.usdOnPlan).toBe(0)
    expect(report.total.tokensOnPlanUnrated).toBeGreaterThan(0)
  })

  it('reads an OpenCode turn a plan paid for as a plan’s, whatever its account, and never as $0.00', () => {
    // OpenCode routes: one sign-in reaches a ChatGPT plan and an API key side
    // by side, and records a plan's turn as costing nothing. The turn says
    // which it was (`plan`), so its nought is a plan paying, not a bill of nought.
    const turn = (detail: Record<string, unknown>) =>
      usage({
        detail: {
          harness: 'opencode',
          priced: 'estimate',
          model: 'gpt-5.5',
          provider: 'openai',
          input: 100_000,
          output: 10_000,
          cacheRead: 0,
          cacheWrite: 0,
          tokens: 110_000,
          usd: 0,
          ...detail,
        },
      })
    const planned = spendFrom([turn({ plan: true })], { since: 0 })
    expect(planned.total.usd).toBe(0)
    expect(planned.total.hasCost).toBe(false)
    expect(planned.total.tokensOnPlan).toBe(110_000)
    expect(planned.total.tokensUnpriced).toBe(110_000)
    // Beside it, a turn on a key is the harness's own estimate, money.
    const mixed = spendFrom(
      [turn({ plan: true }), turn({ plan: false, model: 'claude-sonnet-5', usd: 0.3 })],
      { since: 0 },
    )
    expect(mixed.total.usd).toBeCloseTo(0.3, 9)
    expect(mixed.total.usdEstimated).toBeCloseTo(0.3, 9)
    expect(mixed.total.tokensOnPlan).toBe(110_000)
    // And the turn's word outranks what the account was written down as:
    // a key's turn on an account called a subscription is still money.
    const said = spendFrom([turn({ plan: false, account: 'oc', usd: 0.2 })], {
      since: 0,
      accounts: { oc: { kind: 'subscription' } },
    })
    expect(said.total.usd).toBeCloseTo(0.2, 9)
    expect(said.total.tokensOnPlan).toBe(0)
  })

  it('counts a Durable key line that predates plan:false as money on a subscription account', () => {
    // Durable has always written plan:true for a subscription turn, but used
    // to omit the flag for a key turn. The account also reaches Claude plans,
    // so reading the omission as the account's plan erased the OpenRouter bill.
    const report = spendFrom(
      [
        usage({
          detail: {
            harness: 'durable',
            account: 'personal',
            provider: 'openrouter',
            priced: 'estimate',
            model: 'claude-sonnet-5',
            input: 1_000_000,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            tokens: 1_000_000,
            usd: 0.3,
          },
        }),
      ],
      { since: 0, accounts: { personal: { kind: 'subscription' } } },
    )
    expect(report.total.usd).toBeCloseTo(0.3, 9)
    expect(report.total.usdEstimated).toBeCloseTo(0.3, 9)
    expect(report.total.tokensOnPlan).toBe(0)
    expect(report.total.usdOnPlan).toBe(0)
    expect(report.total.usdAtList).toBeCloseTo(2, 9)
  })

  it('folds every turn at list beside the key-paid bill, including plan turns in list only', () => {
    const keyed = usage({
      detail: {
        harness: 'durable',
        account: 'personal',
        provider: 'openrouter',
        plan: false,
        priced: 'estimate',
        model: 'claude-sonnet-5',
        input: 1_000_000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 1_000_000,
        usd: 0.3,
      },
    })
    const report = spendFrom([onPlan(), keyed], {
      since: 0,
      accounts: { personal: { kind: 'subscription' } },
    })
    // Ten million Opus input tokens at $5 and one million Sonnet at $2.
    expect(report.total.usdAtList).toBeCloseTo(52, 9)
    expect(report.total.usdOnPlan).toBeCloseTo(50, 9)
    expect(report.total.usd).toBeCloseTo(0.3, 9)
    expect(listPriceOf(report.total)).toBe('listed')
    const planOnly = spendFrom([onPlan()], { since: 0 }).total
    expect(planOnly.usd).toBe(0)
    expect(planOnly.usdAtList).toBeCloseTo(50, 9)
  })

  it('keeps what Grok priced itself on an API key as money, exactly', () => {
    const report = spendFrom(
      [usage({ detail: { harness: 'grok', account: 'xai', priced: 'exact', usd: 0.42 } })],
      { since: 0, accounts: { xai: { kind: 'api-key' } } },
    )
    expect(report.total.usd).toBeCloseTo(0.42, 9)
    expect(report.total.usdExact).toBeCloseTo(0.42, 9)
    expect(report.total.usdOnPlan).toBe(0)
  })

  it('leaves an API-key run’s own figure alone, and estimates nothing beside it', () => {
    // Claude Code against an API key declares `estimate`: somebody is billed,
    // the harness is the thing that knows, and a second figure beside its own
    // would be two answers to one question.
    const report = spendFrom(
      [usage({ detail: { harness: 'claude-code', account: 'work', priced: 'estimate', usd: 3 } })],
      { since: 0 },
    )
    expect(report.total.usd).toBe(3)
    expect(report.total.usdEstimated).toBe(3)
    expect(report.total.usdOnPlan).toBe(0)
    expect(onPlanOf(report.total)).toBe('none')
  })

  it('draws a plan’s estimate as a floor where some of its turns had no rate', () => {
    const report = spendFrom(
      [onPlan(), onPlan({ model: 'some-model-nobody-published', tokens: 40_000 })],
      { since: 0 },
    )
    expect(report.total.usdOnPlan).toBeCloseTo(50, 6)
    expect(report.total.tokensOnPlanUnrated).toBe(40_000)
    expect(report.total.tokensAtListUnrated).toBe(40_000)
    expect(onPlanOf(report.total)).toBe('partly')
    expect(listPriceOf(report.total)).toBe('partly')
  })

  it('cannot price a plan’s turn that recorded no tokens by kind, and says so', () => {
    // A journal is years long, and a line written before usage carried input,
    // output and cache counts has a total and nothing to charge at four rates.
    // Guessing one rate for all of them is where a plausible figure comes from.
    const report = spendFrom([onPlan({ input: undefined, output: undefined, tokens: 1_000 })], {
      since: 0,
    })
    expect(report.total.usdOnPlan).toBe(0)
    expect(onPlanOf(report.total)).toBe('none')
    expect(report.total.tokensOnPlanUnrated).toBe(1_000)
  })

  it('keeps a plan’s estimate out of a dollar budget', () => {
    // The one figure a budget may never read: refusing an agent over money
    // nobody is charged is a stop nobody can argue with.
    const spend = spendFrom([onPlan()], { since: 0 }).total
    expect(checkBudget(spend, { usd_per_day: 10 }).verdict).toBe('ok')
  })

  it('takes a price somebody wrote down for a plan’s model too', () => {
    const report = spendFrom([onPlan()], {
      since: 0,
      prices: pricesFrom({ 'claude-opus-5': { input: 1, output: 5 } }),
    })
    expect(report.total.usdOnPlan).toBeCloseTo(10, 6)
  })

  it('never prices over a harness that priced it itself', () => {
    // pi says `exact`, so what pi said is the figure — a second one beside it
    // would be two answers to one question.
    const report = spendFrom(
      [
        usage({
          detail: { model: 'claude-opus-5', harness: 'pi', priced: 'exact', usd: 0.25 },
        }),
      ],
      { since: 0 },
    )
    expect(report.total.usd).toBe(0.25)
    expect(report.total.usdListed).toBe(0)
    expect(pricedOf(report.total)).toBe('exact')
  })

  it('reads an old line by what its harness is, not by what it failed to say', () => {
    // Written before `priced` rode on every usage event. Codex has never been
    // able to price a turn, and that is true of its old lines too.
    const report = spendFrom([codex({ priced: undefined })], { since: 0 })
    expect(report.total.usdListed).toBeCloseTo(1.75, 6)
  })

  it('takes a price somebody wrote down over the one Tade ships', () => {
    const report = spendFrom([codex()], {
      since: 0,
      prices: pricesFrom({ 'gpt-5.3-codex': { input: 0.5, output: 4 } }),
    })
    expect(report.total.usd).toBeCloseTo(0.5, 6)
  })

  it('says three kinds of money apart, and calls a bucket of more than one mixed', () => {
    const report = spendFrom(
      [
        usage({ run: 'r1', detail: { usd: 1, priced: 'exact' } }),
        usage({ run: 'r2', detail: { usd: 0.5, priced: 'estimate' } }),
        codex({ run: 'r9' }),
      ],
      { since: 0 },
    )
    expect(report.total.usdExact).toBe(1)
    expect(report.total.usdEstimated).toBe(0.5)
    expect(report.total.usdListed).toBeCloseTo(1.75, 6)
    expect(pricedOf(report.total)).toBe('mixed')
  })
})

describe('API-key spend', () => {
  const daysAgo = (days: number): string => {
    const at = new Date(NOW)
    at.setDate(at.getDate() - days)
    return at.toISOString()
  }
  const keyed = (provider: string, days: number, usd: number, over: Record<string, unknown> = {}) =>
    usage({
      ts: daysAgo(days),
      detail: {
        harness: 'durable',
        provider,
        plan: false,
        priced: 'exact',
        tokens: 100,
        usd,
        ...over,
      },
    })

  it('folds only a key actually set and paid for something, with plan usage left out', () => {
    const rows = keySpendFrom(
      [
        keyed('openrouter', 0, 1.25),
        keyed('openrouter', 0, 50, { plan: true, tokens: 500 }),
        keyed('openrouter', 6, 2.75),
        keyed('openrouter', 7, 99),
        keyed('anthropic', 0, 0.5),
        keyed('free-router', 0, 0),
        keyed('claude-code', 0, 50, { plan: true, tokens: 500 }),
      ],
      [
        {
          provider: 'openrouter',
          credential: { kind: 'env-key', variable: 'OPENROUTER_API_KEY' },
          reportedUsd: 12.5,
          creditRemaining: 46,
          limit: 50,
          limitRemaining: 20,
          reportedAt: NOW,
          problem: null,
        },
        {
          provider: 'mistral',
          credential: { kind: 'api-key' },
          reportedUsd: null,
          creditRemaining: null,
          limit: null,
          limitRemaining: null,
          reportedAt: null,
          problem: null,
        },
      ],
      { now: NOW },
    )
    const openrouter = rows.find((one) => one.provider === 'openrouter')
    expect(openrouter?.today.usd).toBe(1.25)
    expect(openrouter?.today.tokens).toBe(600)
    expect(openrouter?.today.tokensOnPlan).toBe(500)
    expect(openrouter?.week.usd).toBe(4)
    expect(openrouter?.reportedUsd).toBe(12.5)
    expect(openrouter?.creditRemaining).toBe(46)
    expect(openrouter?.credential).toEqual({
      kind: 'env-key',
      variable: 'OPENROUTER_API_KEY',
    })
    // No current key, no row — even with journal spend. A set key with no
    // key-paid use is not a row either, and plan-priced dollars are not key money.
    expect(rows.map((one) => one.provider)).toEqual(['openrouter'])
  })
})

describe('the price table', () => {
  it('carries the day it was taken, so a figure off it can be checked', () => {
    expect(PRICES_TAKEN).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('reads a snapshot stamp as the model it is a build of', () => {
    expect(priceFor('claude-haiku-4-5-20251001')).toEqual(priceFor('claude-haiku-4-5'))
    expect(priceFor('claude-opus-4-6@2025-11-01')).toEqual(priceFor('claude-opus-4-6'))
  })

  it('reads a router’s dotted Claude version as the one Anthropic prices, and nobody else’s', () => {
    // OpenRouter's spelling, through `modelIdentity`, as the egress proxy files it.
    expect(priceFor('claude-sonnet-5.5')).toEqual(priceFor('claude-sonnet-5-5'))
    expect(priceFor('claude-haiku-5.5')).not.toBeNull()
    expect(priceFor('Claude-Opus-4.6-20251101')).toEqual(priceFor('claude-opus-4-6'))
    // Other providers' dots are their names, and keep the prices they had.
    expect(priceFor('gpt-5.3-codex')?.input).toBe(1.75)
    expect(priceFor('grok-4.7')?.input).toBe(2)
    expect(priceFor('gpt-5-3-codex')).toBeNull()
    // A price somebody wrote the router's way answers for the model too.
    const said = pricesFrom({ 'claude-sonnet-9.1': { input: 1, output: 2 } })
    expect(priceFor('claude-sonnet-9-1', said)).toEqual(priceFor('claude-sonnet-9.1', said))
    expect(priceFor('claude-sonnet-9-1', said)?.input).toBe(1)
  })

  it('never shortens a name towards a cheaper neighbour', () => {
    // `gpt-5-mini` is its own model at its own rate: filed under `gpt-5` it
    // would be charged five times over.
    expect(priceFor('gpt-5-mini')?.input).not.toBe(priceFor('gpt-5')?.input)
    expect(priceFor('claude-opus')).toBeNull()
    expect(priceFor('')).toBeNull()
  })

  it('fills in a cache rate nobody wrote down with the input rate', () => {
    // Two figures is what somebody writing down a price actually knows, and
    // filling the other two with nought prices most of an agent's day free.
    const table = pricesFrom({ 'my-model': { input: 3, output: 15 } })
    expect(table['my-model']).toEqual({
      input: 3,
      output: 15,
      cacheRead: 3,
      cacheWrite: 3,
    })
  })

  it('prices the model the orchestrator runs on as its page states', () => {
    // A cache hit on it is a twentieth of input, not the tenth `claude()` assumes.
    expect(priceFor('claude-opus-5-5')).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    })
  })

  it('prices the current Claude models as the page states them', () => {
    expect(priceFor('claude-fable-5-2')).toEqual({
      input: 8,
      output: 40,
      cacheRead: 0.2,
      cacheWrite: 10,
    })
    expect(priceFor('claude-mythos-5-2')).toEqual(priceFor('claude-fable-5-2'))
    expect(priceFor('claude-mythos-5')).toEqual(priceFor('claude-fable-5'))
    // A cache hit on Sonnet 5.5 is a twentieth of input, as on Opus 5.5.
    expect(priceFor('claude-sonnet-5-5')).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
    })
  })

  it('prices a Haiku 5.5 turn only where none of its requests can have been the dearer kind', () => {
    // Over 100,000 tokens of prompt a request costs five times as much, and a
    // turn is many requests added up, so only a turn whose prompts came to no
    // more than that is sure to have been charged the cheaper rate.
    const price = priceFor('claude-haiku-5-5') as ModelPrice
    const under = { input: 40_000, output: 1_000_000, cacheRead: 50_000, cacheWrite: 10_000 }
    expect(estimateUsd(under, price)).toBeCloseTo(
      (40_000 * 0.1 + 1_000_000 * 0.5 + 50_000 * 0.01 + 10_000 * 0.125) / 1_000_000,
      9,
    )
    expect(estimateUsd({ ...under, cacheRead: 50_001 }, price)).toBeNull()
  })

  it('prices xAI’s Grok models as its page states them, a cache write at the input rate', () => {
    expect(priceFor('grok-4.6')).toEqual({
      input: 2,
      output: 6,
      cacheRead: 0.5,
      cacheWrite: 2,
      promptsUpTo: 199_999,
    })
    expect(priceFor('grok-4.7')).toEqual(priceFor('grok-4.6'))
    expect(priceFor('grok-4.5')?.cacheRead).toBe(0.3)
    expect(priceFor('grok-build-0.1')).toBeNull()
  })

  it('costs nothing for no tokens', () => {
    const price = priceFor('claude-opus-5')
    expect(price).not.toBeNull()
    expect(
      estimateUsd({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, price as ModelPrice),
    ).toBe(0)
  })
})
