import type { AccountKind } from './endpoint.ts'
import type { TadeEvent } from './events.ts'
import { estimateUsd, type PriceTable, priceFor, type Tokens } from './prices.ts'

// What the agents have cost, and whether that is more than you meant.
//
// The numbers come from the harness, which prices each message against its own
// model catalog — the only thing that knows what was actually charged.
//
// Where a harness declares it cannot price a turn at all and the work was
// still billed per token, Tade prices it itself from the tokens and the model
// (`prices.ts`) rather than leaving a hole in the money column — the hole is
// why people go and run `ccusage`. Three kinds of dollar, and they are never
// added in silence: priced by the harness (`usdExact`), guessed by the harness
// (`usdEstimated`), and worked out here from a published rate (`usdListed`). A
// total may still add all three — a person asking what the morning cost wants
// one number — but `pricedOf` is the word every surface says which it is with.
//
// A subscription reports tokens and no money at all, and what a harness on one
// once guessed a turn would have cost is not money either (`isMoney`). That is
// not zero spend, it is unknown spend, and a dollar budget cannot police it —
// so a token budget exists too, and `hasCost` says which you are looking at.
//
// **What a plan's turns would have cost is a fourth figure** (`usdOnPlan`), and
// it is in none of the three above. A flat fee has no per-token cost, so this
// is not money and never becomes money: it is what those same tokens would have
// come to at the published rate — the figure `ccusage` gives, and the one
// people leave to go and run it for. Kept rather than left out, because the two
// answer different questions — what did this cost, and what did it use up of
// the plan — and kept apart, because a counterfactual added to a bill puts $954
// nobody was charged beside $78 somebody was.
//
// **Every turn at list** (`usdAtList`) is the separate counterfactual total the
// terminal and Away feet draw beside key-paid money: subscriptions included,
// but still never money or a budget. `tokensAtListUnrated` marks it as a floor.
//
// How much of a bucket's effort no dollar covers is kept beside the money
// (`tokensUnpriced`), because a bucket holding both reads as a complete figure
// with one agent's cost missing from it, and every surface that totals money
// has to be able to say so. A plan's tokens are in that figure and stay in it:
// the estimate above is not money, so the money beside them still covers none
// of them. What a plan has *left* is the other thing entirely: `PlanWindow`,
// its own list, in no total here.
//
// The same dollar is added to several buckets — the project, the task, the
// model, the harness it ran in, the sign-in it ran as, the provider it was
// reached through — because those are the six ways of asking one question, and
// three rows that are the same model reached three ways is exactly the
// confusion the last three exist to answer.

/**
 * The bucket for something nothing recorded: a run with no model, usage from
 * before harnesses wrote down which one they were.
 *
 * Empty, because no real name is: not a model called "unknown", not a harness
 * called "unknown". Surfaces draw it as *not recorded*, which is what it is.
 */
export const UNRECORDED = ''

/**
 * What a model is called, and how it was reached.
 *
 * One model has as many spellings as there are ways of reaching it. Claude
 * Code reports `claude-opus-5`; a route configured against an API key asks for
 * `anthropic/claude-opus-5`; pi reaching the same weights through OpenRouter
 * says `openrouter/anthropic/claude-opus-5`. Added up by the string, one agent
 * becomes three rows — which is what the Spend page was doing, with the hours
 * of an agent in one row and its money in another.
 *
 * So the model is the **last segment and nothing else**: everything in front
 * of it is routing — the provider, and the namespace that provider files the
 * model under. The routing is not thrown away, it is the other two fields; and
 * the provider is never read out of the name, because `anthropic/claude-opus-5`
 * reached through OpenRouter is a real route on a real machine and a guess
 * would file that spend under Anthropic and look certain about it.
 */
export interface ModelIdentity {
  /** The model itself, as its maker names it: `claude-opus-5`, `kimi-k2.6`. */
  name: string
  /** The spelling that reaches it again: `anthropic/claude-opus-5` to OpenRouter. */
  id: string
  /** The provider it was reached through, where anybody wrote one down. */
  provider: string
}

/**
 * A model, however it was spelled, as the one identity everything files it
 * under. Pure and total: anything that is not a name at all is `UNRECORDED`,
 * which is drawn as *not recorded* rather than as a model of that name.
 */
export function modelIdentity(said: unknown, provider?: unknown): ModelIdentity {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  const id = text(said)
  const route = text(provider)
  // The last segment exactly as it falls out, so `anthropic/` is a namespace
  // with nothing after it — not recorded — rather than a model called
  // `anthropic`. A doubled slash inside one is still only routing.
  const name = id.split('/').at(-1) ?? ''
  return { name: name || UNRECORDED, id: name ? id : UNRECORDED, provider: route }
}

/**
 * What one event says it ran on. `modelId` first, which is the spelling that
 * reaches the model again, then `model`, which is its own name — and in a
 * journal written before those were two fields, the whole spelling.
 */
export function modelIn(event: TadeEvent): ModelIdentity {
  const id = event.detail.modelId
  const said = typeof id === 'string' && id !== '' ? id : event.detail.model
  return modelIdentity(said, event.detail.provider)
}

/**
 * A model as journal detail, written the same way by everything that writes
 * one: the model's own name, and — only where they differ — the spelling that
 * reaches it again. Nothing at all for nothing said, because absent is what
 * *not recorded* looks like and a key holding `null` reads as a model.
 */
export function modelDetail(said: unknown): Record<string, unknown> {
  const { name, id } = modelIdentity(said)
  if (name === UNRECORDED) return {}
  return { model: name, ...(id === name ? {} : { modelId: id }) }
}

/**
 * How the money in a bucket was arrived at: priced against the harness's own
 * catalog, estimated by the harness, worked out here from a published rate
 * (`listed`), more than one of those, or no money reported at all.
 */
export type Priced = 'exact' | 'estimate' | 'listed' | 'mixed' | 'none'

export interface Spend {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  tokens: number
  usd: number
  /** Of `usd`, what a harness priced against its own catalog. */
  usdExact: number
  /** Of `usd`, what a harness could only estimate. */
  usdEstimated: number
  /**
   * Of `usd`, what Tade worked out from the tokens and a published rate,
   * because the harness that spent it declared it prices nothing.
   */
  usdListed: number
  /**
   * What every turn would have cost at a published rate, whether a key or a
   * plan paid for it. This is a counterfactual total, never money billed.
   */
  usdAtList: number
  /**
   * What the turns a plan paid for would have cost at a published rate, and
   * **in no money figure here**: not in `usd`, not in any of the three kinds
   * above, not in `hasCost`, and in no budget.
   *
   * A subscription pays a flat fee, so nobody is charged this and it is not a
   * bill — it is the same arithmetic `ccusage` does, over the same tokens, at
   * the same list prices (`prices.ts`, dated by `PRICES_TAKEN`). Worth having
   * because a plan's agents otherwise cost a row of `—` and people go to a
   * second program for the one number this is; worth keeping out of every
   * total because the moment it is added it claims somebody owes it.
   *
   * What the plan *used up* is the other question entirely, and is answered by
   * its own windows (`PlanWindow`) — this neither replaces nor explains those.
   */
  usdOnPlan: number
  /**
   * Of `tokens`, those a plan paid for. Every one of them is in
   * `tokensUnpriced` as well, since a flat fee prices no turn, so what that
   * holds beyond these is work billed per token that nothing could put a
   * figure on: money spent, and nobody here can say how much.
   */
  tokensOnPlan: number
  /**
   * Of the tokens a plan paid for, those nothing here could put a price on, so
   * `usdOnPlan` is a floor and is drawn as one (`onPlanOf`).
   *
   * Two ways a turn lands here: a model no published rate knows, and a line
   * written before usage carried its tokens broken down by kind — a total with
   * no input, output or cache counts in it cannot be priced at four rates, and
   * a journal is years long. Counted rather than flagged, for the reason
   * `tokensUnpriced` is: an estimate quietly missing a morning's turns reads
   * as a complete one.
   */
  tokensOnPlanUnrated: number
  /** Of `tokens`, those no published rate could cover, so `usdAtList` is a floor. */
  tokensAtListUnrated: number
  /**
   * Of `tokens`, what no dollar figure here covers.
   *
   * Two ways that happens and one answer to both. A harness whose own sign-in
   * is a plan has no price per turn, so its agents run up tokens and never a
   * dollar; and a model nothing has a published rate for cannot be priced
   * either way. Added to a bucket beside work that *was* priced, the figure
   * comes out looking complete with one agent's cost missing from it. A figure
   * missing an agent is worse than one marked incomplete, so this is counted
   * rather than flagged: `some of this was not priced` is a caveat, and
   * `880k of 1.9M` is a fact. What a plan's share of it used up is its own
   * windows, which are their own list and in no total here.
   */
  tokensUnpriced: number
  /** Whether anything reported money. Distinguishes free from unpriced. */
  hasCost: boolean
}

export function noSpend(): Spend {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    usd: 0,
    usdExact: 0,
    usdEstimated: 0,
    usdListed: 0,
    usdAtList: 0,
    usdOnPlan: 0,
    tokensOnPlan: 0,
    tokensOnPlanUnrated: 0,
    tokensAtListUnrated: 0,
    tokensUnpriced: 0,
    hasCost: false,
  }
}

/**
 * Which kind of money this is. Only dollars decide it: a harness that can only
 * estimate and reported nothing has estimated nothing, and a bucket of its
 * zeroes is not an estimate — it is no money at all.
 */
export function pricedOf(spend: Spend): Priced {
  const kinds: Priced[] = []
  if (spend.usdExact > 0) kinds.push('exact')
  if (spend.usdEstimated > 0) kinds.push('estimate')
  if (spend.usdListed > 0) kinds.push('listed')
  if (kinds.length > 1) return 'mixed'
  return kinds[0] ?? 'none'
}

/**
 * What a plan's own estimate is worth: nothing to say, a figure off a published
 * rate, or a floor because some of its turns ran on a model no rate knows.
 *
 * The shape `pricedOf` has for money and `workedOf` has for time, for the same
 * reason — a figure made of some turns that could be priced and some that could
 * not is a floor, and drawn as a total it is simply wrong.
 */
export type OnPlan = 'none' | 'listed' | 'partly'

/** Which of those this bucket's plan estimate is. Never money, whichever it is. */
export function onPlanOf(spend: Spend): OnPlan {
  if (spend.usdOnPlan <= 0) return 'none'
  return spend.tokensOnPlanUnrated > 0 ? 'partly' : 'listed'
}

/** The same coverage answer for the all-turn list-price figure. */
export type ListPrice = 'none' | 'listed' | 'partly'

/** Whether every turn has a list price, only some do, or there is no figure. */
export function listPriceOf(spend: Spend): ListPrice {
  if (spend.usdAtList <= 0) return 'none'
  return spend.tokensAtListUnrated > 0 ? 'partly' : 'listed'
}

/**
 * What a run was, beyond its task: which harness ran it, which sign-in it ran
 * as, and which provider the model was reached through.
 *
 * Every field is what somebody *wrote down*, never a reading of a model id.
 * `anthropic/claude-opus-5` reached through OpenRouter is a real route on a
 * real machine, and a facet that read the provider out of the name would file
 * that spend under Anthropic and be confidently wrong. `UNRECORDED` is always
 * an allowed answer, and is what a journal written before this says.
 */
export interface RunFacts {
  /** The harness it ran in: `claude-code`, `pi`. */
  harness: string
  /** The account it ran as, or null for the harness's own sign-in. */
  account: string | null
  /** The provider the model was reached through: `openrouter`, `anthropic`. */
  provider: string
}

export function noRunFacts(): RunFacts {
  return { harness: UNRECORDED, account: null, provider: UNRECORDED }
}

/**
 * What is true of every run in a harness, whatever any one of them wrote down.
 *
 * A route is a *wish*: `workers.routes.default` held `provider: openrouter`
 * beside `harness: claude-code`, and Tade wrote that wish onto every run and
 * every dollar as though it were a fact — eleven thousand Claude Code events
 * filed under a router Claude Code cannot reach. The harness is what knows,
 * and it declares it (`WorkerAdapter.provider`, `capabilities.spend.usd`).
 *
 * This is that same declaration where a *reader of the journal* can use it.
 * A reader has an id and nothing else — the run is over, its adapter may not
 * exist on this machine any more — so a table keyed by the id is the only
 * shape the answer can take. It never invents a harness: one nobody here
 * knows is read exactly as it was recorded, which is what a journal written
 * by a newer Tade reads as. `test/harnesses.test.ts` in the workbench holds
 * every adapter to its row, so the two can never drift.
 */
export interface HarnessFacts {
  /**
   * The provider it reaches, where reaching one is a fact about the harness.
   * Null where it routes — pi reaches whatever it is pointed at — and there
   * what the route recorded is the answer.
   */
  provider: string | null
  /**
   * What its dollars are worth **on its own sign-in**: `none` where a plan
   * pays for the work, so there is no price per turn at all. An account added
   * beside it may be billed per token, and is left alone.
   */
  usd: 'exact' | 'estimate' | 'none'
  /**
   * Where the harness decides plan or key turn by turn. Durable has marked
   * every subscription turn since it was introduced; its older key turns omitted
   * the flag, so a missing flag on one is key-paid, not the account's plan.
   */
  plans?: 'turn'
}

export const HARNESS_FACTS: Readonly<Record<string, HarnessFacts>> = {
  pi: { provider: null, usd: 'exact' },
  'claude-code': { provider: 'anthropic', usd: 'none' },
  codex: { provider: 'openai', usd: 'none' },
  // Whichever agent it drives, on that agent's own sign-in; dollars only where
  // the agent priced its session itself.
  acp: { provider: null, usd: 'estimate' },
  // xAI, through Grok's own sign-in: a SuperGrok or X Premium plan, which
  // stamps no price on a turn. An API-key account beside it prices its own.
  grok: { provider: 'xai', usd: 'none' },
  // A router, on whatever providers it is connected to: dollars are its own
  // guess — what the endpoint reported, or its catalog's price — and a plan's
  // turn (ChatGPT, Copilot, Go) says so on the turn itself (`plan`).
  opencode: { provider: null, usd: 'estimate' },
  // A router too: Claude on a Claude Code plan, OpenAI on a ChatGPT one, anything by key. A
  // plan's turn says so (`plan`) and carries no dollars; a key's is priced at list by pi-ai.
  durable: { provider: null, usd: 'estimate', plans: 'turn' },
}

/**
 * How each added account is paid for, as `config.accounts` says it: the kind a
 * person wrote down, and nothing else — the same answer the PLAN list reads
 * (`paysFor` in the workbench).
 */
export type AccountKinds = Readonly<Record<string, { kind: AccountKind }>>

/**
 * Whether these dollars are money somebody is billed.
 *
 * False for a subscription's own sign-in, where the figure is the harness's
 * guess at what an API would have charged and nobody is charged it — money
 * that means nothing added to a figure that means something. What was used up
 * there is the plan's windows, which are their own list and in no total.
 *
 * And false for an added account somebody wrote down as a subscription. Every
 * account was read as money once, so a second Claude Code plan beside the
 * first had its turns priced at list and drawn as a bill: the agent rows read
 * `$2.03` under one on the own sign-in reading `95.6M tok`, the same work on
 * the same kind of plan. An account the reader was told nothing about — no
 * config to hand, or one since removed — keeps its money: it may be billed per
 * token, and dropping a bill is the worse mistake.
 */
export function isMoney(facts: RunFacts, accounts?: AccountKinds): boolean {
  if (facts.account !== null) return accounts?.[facts.account]?.kind !== 'subscription'
  return HARNESS_FACTS[facts.harness]?.usd !== 'none'
}

/**
 * How a sign-in is filed: the harness alone for its own, `harness@account` for
 * an account's — the same spelling the adapter it runs on is filed under, so
 * what the Spend page calls a sign-in and what Settings calls one are one name.
 */
export function accountBucket(facts: RunFacts): string {
  if (facts.harness === UNRECORDED) return UNRECORDED
  return facts.account ? `${facts.harness}@${facts.account}` : facts.harness
}

/** What one event says about the run it belongs to. Absent fields stay unrecorded. */
export function runFactsOf(event: TadeEvent): RunFacts {
  const text = (key: string): string => {
    const value = event.detail[key]
    return typeof value === 'string' && value !== '' ? value : UNRECORDED
  }
  // `adapter` is what `run_started` has always called the harness; `harness` is
  // what a usage event writes. Either answers the same question.
  const harness = text('harness') || text('adapter')
  const account = event.detail.account
  // The harness's own answer over whatever was recorded beside it: a run's
  // provider was written from the route that asked for it, and a route can
  // ask for a router the harness cannot reach. Nothing is invented for a
  // harness that routes, or for one this Tade does not know.
  const provider = text('provider')
  return {
    harness,
    account: typeof account === 'string' && account !== '' ? account : null,
    provider: HARNESS_FACTS[harness]?.provider ?? provider,
  }
}

/**
 * What each run was, read off the `run_started` that opened it.
 *
 * Usage events carry this themselves now, but a journal is years long and the
 * ones already in it do not — and the run they belong to said it at the time.
 * So a usage event is asked first and its run second, which is the only way
 * the facets answer anything at all about work done before today.
 */
export function runFactsFrom(events: readonly TadeEvent[]): Map<string, RunFacts> {
  const facts = new Map<string, RunFacts>()
  for (const event of events) {
    if (event.type !== 'run_started' || !event.run) continue
    facts.set(event.run, runFactsOf(event))
  }
  return facts
}

/**
 * What each run last said it was actually running on: `run_model`, written the
 * moment its harness said so, and its usage, which said it again every turn.
 *
 * A run id is a task's agent (`<task>/agent`) and is used again every time
 * that agent is opened, so this is the last thing *any* run under that id said
 * — the best a journal written before `run_model` existed can do, and why
 * `runtimeFrom` prefers a `run_model` it sees inside the run it is timing.
 */
export function modelsSaid(events: readonly TadeEvent[]): Map<string, string> {
  const models = new Map<string, string>()
  for (const event of events) {
    if (!event.run) continue
    if (event.type !== 'usage' && event.type !== 'run_model') continue
    const { name } = modelIn(event)
    if (name !== UNRECORDED) models.set(event.run, name)
  }
  return models
}

/**
 * The spelling a task's agent last ran on in one harness, for starting it
 * back up on the model its conversation was on.
 *
 * The *spelling* and not the model's own name: this is handed to a harness,
 * and a bare `claude-opus-5` is offered by several providers — pi refuses to
 * guess between them, which is an agent that exits before reading a word.
 *
 * In one harness, because a model is the harness's own. A task moved from
 * Claude Code to pi and back would otherwise be handed the model of the
 * harness it is no longer in: a name that means nothing there. A line written
 * before runs said which harness they were in is taken as it always was —
 * nothing else can be done with it, and it is what the journal has.
 */
export function modelLastRunOn(
  events: readonly TadeEvent[],
  task: string,
  harness: string,
): string | undefined {
  const last = events.findLast((event) => {
    if (event.task !== task) return false
    if (event.type !== 'usage' && event.type !== 'run_model') return false
    if (modelIn(event).name === UNRECORDED) return false
    const ran = event.detail.harness
    return typeof ran !== 'string' || ran === harness
  })
  return last ? modelIn(last).id : undefined
}

export interface SpendWindow {
  /** Only events at or after this. */
  since: number
  /**
   * What each run was, as `runFactsFrom` read it off the `run_started` that
   * opened it — for usage events written before they carried their own.
   * Built once by whoever asks several questions of one journal, rather than
   * rebuilt per question: a window redraws four times a second.
   */
  runs?: ReadonlyMap<string, RunFacts>
  /**
   * Prices per model beyond the checked-in table, as `config.prices` holds
   * them. Somebody on a rate this repository does not ship gets their own
   * figure without waiting for a release.
   */
  prices?: PriceTable
  /**
   * How each added account is paid for (`config.accounts`), so a subscription
   * added beside a harness's own sign-in is a plan here too (`isMoney`).
   */
  accounts?: AccountKinds
  /**
   * What an account a line names is called now (`renamesFrom`): a line
   * written before a rename is the renamed account's, never a row of its own.
   */
  renamed?: (name: string | null) => string | null
}

export interface SpendReport {
  total: Spend
  byProject: Record<string, Spend>
  /** Per task, which is what reconciling against an agent's session needs. */
  byTask: Record<string, Spend>
  byModel: Record<string, Spend>
  /** Per harness: `claude-code`, `pi`. `UNRECORDED` where nothing said. */
  byHarness: Record<string, Spend>
  /** Per sign-in: `claude-code`, `claude-code@work`. */
  byAccount: Record<string, Spend>
  /** Per provider the model was reached through: `openrouter`, `anthropic`. */
  byProvider: Record<string, Spend>
}

/** Where a provider's API key is kept: its name, never its value. */
export interface KeyCredential {
  kind: 'api-key' | 'env-key'
  /** The environment variable a key is read from, where it is one. */
  variable?: string
}

/** What a provider said about one of its keys, read on a slow clock and cached. */
export interface KeyReading {
  provider: string
  credential: KeyCredential
  /** The provider's own spend through this key, where it offers that figure. */
  reportedUsd: number | null
  /** Account credit left, where the provider reports credits rather than only a key limit. */
  creditRemaining: number | null
  limit: number | null
  limitRemaining: number | null
  /** When the provider answered, or null where it offers no figure. */
  reportedAt: number | null
  /** Why its own figure could not be read. Null where none was attempted or it answered. */
  problem: string | null
}

/** Tade's spend through one provider key beside the provider's own figure. Never one total. */
export interface KeySpend {
  provider: string
  credential: KeyCredential | null
  today: Spend
  week: Spend
  reportedUsd: number | null
  creditRemaining: number | null
  limit: number | null
  limitRemaining: number | null
  reportedAt: number | null
  problem: string | null
}

/** Two spends as one: every count added, and money if either had some. */
export function plusSpend(a: Spend, b: Spend): Spend {
  const out = { ...a } as Record<string, number | boolean>
  for (const [key, value] of Object.entries(b)) {
    if (typeof value === 'boolean')
      out[key] = (a as unknown as Record<string, boolean>)[key] || value
    else out[key] = ((a as unknown as Record<string, number>)[key] ?? 0) + value
  }
  return out as unknown as Spend
}

/** Each bucket of two records as one. */
export function plusSpends(
  a: Readonly<Record<string, Spend>>,
  b: Readonly<Record<string, Spend>>,
): Record<string, Spend> {
  const out = { ...a }
  for (const [key, spend] of Object.entries(b)) {
    const was = out[key]
    out[key] = was ? plusSpend(was, spend) : spend
  }
  return out
}

const nothingSpent = (): SpendReport => ({
  total: noSpend(),
  byProject: {},
  byTask: {},
  byModel: {},
  byHarness: {},
  byAccount: {},
  byProvider: {},
})

/** No window at all means everything ever recorded. */
export function spendFrom(
  events: readonly TadeEvent[],
  window: SpendWindow = { since: 0 },
): SpendReport {
  return spendInto(nothingSpent(), events, window)
}

/**
 * More lines added to `report`, which is the one handed back. Each sum they add to is made again
 * and put in the place of the one that was, so a `Spend` already handed out never changes.
 */
export function spendInto(
  report: SpendReport,
  events: readonly TadeEvent[],
  window: SpendWindow,
): SpendReport {
  if (events.length === 0) return report
  report.total = { ...report.total }
  const mine = new Set<Spend>()
  const into = (buckets: Record<string, Spend>, key: string): Spend => {
    const found = buckets[key]
    if (found !== undefined && mine.has(found)) return found
    const made = found === undefined ? noSpend() : { ...found }
    mine.add(made)
    buckets[key] = made
    return made
  }
  // Unwindowed on purpose: a run that began before the window still says what
  // the money spent inside it was spent on.
  const runs = window.runs
  for (const event of events) {
    if (event.type !== 'usage') continue
    const at = Date.parse(event.ts)
    if (Number.isFinite(at) && at < window.since) continue

    const project = (event.task ?? '').split('/')[0] || 'elsewhere'
    // The model's own name, whichever of its spellings this event was written
    // with: three rows of one model is the confusion the facets below exist to
    // answer, and it can only be answered if the model itself is one row.
    const model = modelIn(event).name
    const task = event.task ?? ''
    // What the event itself says, then what its run said. Never a guess from
    // the model's name: the id and the route are different facts.
    const own = runFactsOf(event)
    const run = (event.run && runs?.get(event.run)) || noRunFacts()
    const named = own.account ?? run.account
    const facts: RunFacts = {
      harness: own.harness || run.harness,
      account: window.renamed ? window.renamed(named) : named,
      provider: own.provider || run.provider,
    }
    // Every bucket this event counts towards. The same numbers are added to
    // each, so a total and a per-project figure can never disagree.
    const buckets = [
      report.total,
      into(report.byProject, project),
      into(report.byModel, model),
      into(report.byHarness, facts.harness),
      into(report.byAccount, accountBucket(facts)),
      into(report.byProvider, facts.provider),
    ]
    if (task) buckets.push(into(report.byTask, task))
    // What this turn's money is and who worked it out, decided once for the
    // event and given to every bucket it counts towards, so the total and the
    // per-provider figure can never disagree about what money is.
    const charge = chargeOf(event, facts, model, window.prices, window.accounts)
    for (const bucket of buckets) add(bucket, event, charge)
  }
  return report
}

const KEY_WEEK_MS = 6 * 86_400_000

/**
 * Each API key actually set and paid for something, with Tade's own spend
 * folded out of the journal beside the provider's cached reading. A provider
 * with no key is never a row, and neither is a set key with no key-paid use.
 * `tokensOnPlan` separates a plan's turns, including ones priced at API rates,
 * from the key's own tokens and money.
 *
 * Pure: the moment comes in, and the provider's figures are readings handed
 * in rather than asked for here. The two kinds of money stay in separate
 * fields and are never added together.
 */
export function keySpendFrom(
  events: readonly TadeEvent[],
  readings: readonly KeyReading[] = [],
  opts: {
    now: number
    runs?: ReadonlyMap<string, RunFacts>
    prices?: PriceTable
    accounts?: AccountKinds
    renamed?: (name: string | null) => string | null
  },
): KeySpend[] {
  const common = {
    runs: opts.runs,
    prices: opts.prices,
    accounts: opts.accounts,
    ...(opts.renamed ? { renamed: opts.renamed } : {}),
  }
  return keySpendOf(
    {
      ever: spendFrom(events, { ...common, since: 0 }).byProvider,
      today: spendFrom(events, { ...common, since: startOfToday(opts.now) }).byProvider,
      week: spendFrom(events, { ...common, since: keyWeekFrom(opts.now) }).byProvider,
    },
    readings,
  )
}

/** When the week an API key's spend is said over began. */
export function keyWeekFrom(now: number): number {
  return startOfToday(now) - KEY_WEEK_MS
}

/** `keySpendFrom`, of each provider's sums somebody has already: ever, today's and the week's. */
export function keySpendOf(
  { ever, today, week }: Record<'ever' | 'today' | 'week', Readonly<Record<string, Spend>>>,
  readings: readonly KeyReading[],
): KeySpend[] {
  const used = Object.entries(ever)
    .filter(
      ([provider, spend]) =>
        provider !== UNRECORDED && (spend.hasCost || spend.tokens > spend.tokensOnPlan),
    )
    .map(([provider]) => provider)
  const paid = new Set(used)
  const providers = [
    ...new Set(readings.filter((one) => paid.has(one.provider)).map((one) => one.provider)),
  ]
  return providers.map((provider) => {
    const reading = readings.find((one) => one.provider === provider)
    return {
      provider,
      credential: reading?.credential ?? null,
      today: today[provider] ?? noSpend(),
      week: week[provider] ?? noSpend(),
      reportedUsd: reading?.reportedUsd ?? null,
      creditRemaining: reading?.creditRemaining ?? null,
      limit: reading?.limit ?? null,
      limitRemaining: reading?.limitRemaining ?? null,
      reportedAt: reading?.reportedAt ?? null,
      problem: reading?.problem ?? null,
    }
  })
}

/** What one turn's money is, and whether any price could be put on it at all. */
interface Charged {
  usd: number
  /** Which of the three it counts as; null where there is no money to count. */
  kind: 'exact' | 'estimate' | 'listed' | null
  /**
   * Whether anything could price this turn. False leaves its tokens in
   * `tokensUnpriced` — effort the money figure beside them says nothing about.
   */
  priced: boolean
  /**
   * What a plan's turn would have cost at a published rate. Never money, and
   * never added to `usd`: see `Spend.usdOnPlan`.
   */
  onPlan: number
  /**
   * Whether nothing could be put on it at all: no rate for the model, or no
   * tokens broken down by kind to charge at one.
   */
  onPlanUnrated: boolean
  /** What this turn would cost at list, whether a key or a plan paid for it. */
  atList: number
  /** Whether no published rate could cover this turn. */
  atListUnrated: boolean
  /** Whether a plan paid for this turn, which then has no price per turn at all. */
  plan: boolean
}

/** How many tokens of each kind one turn used, as a `usage` event records them. */
function tokensIn(event: TadeEvent): Tokens {
  const count = (key: string) => {
    const value = event.detail[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  return {
    input: count('input'),
    output: count('output'),
    cacheRead: count('cacheRead'),
    cacheWrite: count('cacheWrite'),
  }
}

/**
 * What one turn cost, and who worked that out.
 *
 * Three answers in one place, because they are one decision. A plan has no
 * per-token cost, so there is nothing to price and nothing to total. A harness
 * that reported a figure is the thing that knows, and a second figure beside
 * its own would be two answers to one question. Only a harness that declared
 * it prices nothing leaves a hole, and only then does a published rate fill it.
 */
function chargeOf(
  event: TadeEvent,
  facts: RunFacts,
  model: string,
  over: PriceTable | undefined,
  accounts: AccountKinds | undefined,
): Charged {
  const count = (key: string) => {
    const value = event.detail[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  const price = priceFor(model, over)
  const listed = price ? estimateUsd(tokensIn(event), price) : null
  const atList = listed ?? 0
  const atListUnrated = atList <= 0
  const nothing = {
    usd: 0,
    kind: null,
    onPlan: 0,
    onPlanUnrated: false,
    atList,
    atListUnrated,
    plan: false,
  } as const
  // Whether a plan paid: the turn's own word first, then the account's. A
  // harness that decides turn by turn has already said every plan turn was a
  // plan; its old key lines omitted the flag, and must not lose their bill to
  // the subscription the same account also reaches.
  const told = event.detail.plan
  const plan =
    typeof told === 'boolean'
      ? told
      : HARNESS_FACTS[facts.harness]?.plans === 'turn'
        ? false
        : !isMoney(facts, accounts)
  // A subscription pays a flat fee, so its turns are effort and never money —
  // and the money side of this stops here, exactly where it always did. What
  // those same tokens would have cost at a published rate is still a fact worth
  // having, and is the one people leave for `ccusage`, so it is worked out and
  // handed back as its own figure, in no total (`Spend.usdOnPlan`).
  if (plan) {
    return {
      ...nothing,
      priced: false,
      onPlan: atList,
      onPlanUnrated: atListUnrated,
      plan: true,
    }
  }
  const reported = count('usd')
  // Money nobody vouched for counts as guessed, never as priced — so the split
  // reads the word on the event itself and never falls back to the harness.
  if (reported > 0) {
    return {
      ...nothing,
      usd: reported,
      kind: event.detail.priced === 'exact' ? 'exact' : 'estimate',
      priced: true,
    }
  }
  // Whether the harness *could* have priced it. That is a fact about the
  // harness, so a line written before the word rode on every event is read
  // through `HARNESS_FACTS` like every other fact about one.
  const said = event.detail.priced
  const declared =
    said === 'exact' || said === 'estimate' || said === 'none'
      ? said
      : HARNESS_FACTS[facts.harness]?.usd
  // One that prices and reported nought has priced it at nought.
  if (declared !== 'none') return { ...nothing, priced: true }
  // And a model nothing has a rate for stays unknown: an invented price would
  // look exactly like a real one.
  if (!price || listed === null) return { ...nothing, priced: false }
  return { ...nothing, usd: listed, kind: listed > 0 ? 'listed' : null, priced: true }
}

function add(spend: Spend, event: TadeEvent, charge: Charged): void {
  const number = (key: string) => {
    const value = event.detail[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  spend.input += number('input')
  spend.output += number('output')
  spend.cacheRead += number('cacheRead')
  spend.cacheWrite += number('cacheWrite')
  spend.tokens += number('tokens')
  // A plan's own sign-in reported a figure before anybody asked whether it was
  // money; the tokens it spent are real and the dollars were never a bill, so
  // the tokens stay and the dollars are not counted anywhere. The same holds
  // for a model nothing could price. Either way how much effort it was, is
  // kept, because a total that quietly leaves an agent's cost out is the one
  // thing a money figure may never do.
  if (!charge.priced) spend.tokensUnpriced += number('tokens')
  // What a plan's turns would have come to at list price, kept where no total
  // of money can reach it — and, where a turn of one ran on a model no rate
  // knows, how much of it the figure is missing, so it is drawn as the floor it
  // is rather than as a total.
  spend.usdOnPlan += charge.onPlan
  if (charge.plan) spend.tokensOnPlan += number('tokens')
  if (charge.onPlanUnrated) spend.tokensOnPlanUnrated += number('tokens')
  spend.usdAtList += charge.atList
  if (charge.atListUnrated) spend.tokensAtListUnrated += number('tokens')
  spend.usd += charge.usd
  if (charge.usd > 0) spend.hasCost = true
  // And which of the three kinds of dollar it was, decided once where the
  // whole of that question is answered.
  if (charge.kind === 'exact') spend.usdExact += charge.usd
  else if (charge.kind === 'estimate') spend.usdEstimated += charge.usd
  else if (charge.kind === 'listed') spend.usdListed += charge.usd
}

/** Midnight local time, which is what "today" means to a person. */
export function startOfToday(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}
