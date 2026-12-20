import { z } from 'zod'

// What a model costs per token, where nobody who ran it will say.
//
// A harness that prices its own turns is the only thing that knows what was
// actually charged, and where one does, nothing here is used. This is for the
// other case — a harness that counts tokens and never prices them, and a journal
// is full of turns whose harness said `none` — where the alternative to a price
// taken off a published page is a money column with a hole in it and nothing
// saying so. `ccusage` exists because that hole is real; the answer is to
// price it here rather than to send people to a second program.
//
// **Where the prices live, and why here.** Three places were possible and two
// are worse. A network lookup breaks the rule that nothing on a timer touches
// the network, and it makes a figure on a page depend on a machine being
// online — worse, it makes every reader of an old journal ask the internet
// what last March cost. A price typed into the config by every user is a
// blank table on every machine nobody filled in, which is the same hole with
// extra steps. So: a table checked in, with the day it was read off the
// providers' own pages (`PRICES_TAKEN`), overridden per model in `config.prices`
// for anybody on a rate this is not, and **never fetched**. The cost of that
// is that it goes stale, which is why the date rides with it everywhere it is
// read, and why an override needs no release.
//
// A model this table has never heard of is `null` and stays *unknown* — an
// invented price would be indistinguishable from a real one on the page, and
// a wrong dollar figure is worse than a missing one.
//
// A plan's tokens are priced here too, and the figure is never money. A
// subscription pays a flat fee, so nobody is billed what this table makes of
// its turns — turning that into money puts $954 nobody was billed beside $78
// somebody was. So it is worked out and kept apart: `isMoney` (`spend.ts`)
// decides which side of that line a turn falls on, and a plan's answer lands in
// `Spend.usdOnPlan`, in no total of money anywhere. It is the same arithmetic
// `ccusage` does, and it answers the same question — what would this have cost
// at list price — which is a different question from what anybody was charged.

/**
 * The day the table below was read off each provider's own pricing page.
 *
 * It rides with every figure this table produces, because a price is a fact
 * with a date on it and a dollar figure that cannot say when it was true is
 * one nobody can check. One date for the whole table, so a row is never read
 * on a different day from the rest: whoever adds one reads every other row
 * off the same pages that day and moves this.
 */
export const PRICES_TAKEN = '2026-12-20'

/**
 * What one model costs, in US dollars per million tokens, exactly as the
 * provider's own page states them.
 *
 * Four figures and not one, because the cheap ones are where the tokens are: a
 * cached prompt read back costs a tenth of a fresh one at Anthropic and at
 * OpenAI, and an agent's day is mostly cache reads. Pricing a long run off the
 * input rate alone overstates it several times over.
 *
 * `cacheWrite` is the provider's own charge for putting a prompt in the cache
 * — a quarter more than input at Anthropic, and the ordinary input rate where
 * a provider makes no separate charge for it, which is what OpenAI does.
 */
export interface ModelPrice {
  input: number
  output: number
  /** Reading a cached prompt back. */
  cacheRead: number
  /** Writing one. The input rate where the provider charges no premium. */
  cacheWrite: number
  /**
   * The longest prompt, in tokens, these rates hold for, where the provider
   * charges more for a longer one. Absent where every length costs the same.
   */
  promptsUpTo?: number
}

/** Models to prices, by the model's own name — what `modelIdentity` calls `name`. */
export type PriceTable = Readonly<Record<string, ModelPrice>>

/**
 * Anthropic's published rates, and the two multiples that are the same for
 * every model on them: a cache read is a tenth of input, a cache write a
 * quarter more than it. Written out per model rather than computed, so a model
 * that stops following the pattern is one line and not a special case.
 */
const claude = (input: number, output: number, cacheRead = input / 10): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
})

/**
 * OpenAI's published rates. Cached input is a tenth of input as at Anthropic,
 * and there is no separate charge for writing the cache — a write is billed at
 * the ordinary input rate, which is what `cacheWrite` says here.
 */
const openai = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input,
})

/**
 * OpenAI's published rates for GPT-6 and later. Unlike GPT-5, writing the
 * cache is charged — the 30-minute write is what `cacheWrite` says, the 12-hour
 * one costs twice that — and a request of more than 272,000 input tokens,
 * cached ones included, is billed at the long-context rates for all of its
 * tokens, so these hold for prompts up to that.
 */
const gpt6 = (
  input: number,
  output: number,
  cacheRead: number,
  cacheWrite: number,
): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite,
  promptsUpTo: 272_000,
})

/**
 * A provider that charges nothing extra for writing its cache: a write is billed
 * at the input rate, as `cacheWrite` says where a page names no write price.
 */
const flat = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input,
})

/**
 * xAI's published rates. A cached prompt costs a quarter of a fresh one on
 * Grok 4.6 and 4.7 and less on 4.5, and there is no charge for writing the
 * cache, which is automatic: a write is billed at the input rate. Every token
 * of a request whose prompt reaches 200,000 is billed at twice these, so they
 * hold for prompts below that.
 */
const xai = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input,
  output,
  cacheRead,
  cacheWrite: input,
  promptsUpTo: 199_999,
})

/**
 * What a million tokens costs, per model, as of `PRICES_TAKEN`.
 *
 * Keyed by the model's **own name** and nothing in front of it, because that
 * is the one spelling every route to it shares (`modelIdentity`): the same
 * weights reached through a router, an API key and a subscription are one
 * price and one row.
 *
 * Deliberately not exhaustive. A model nobody here has a price for is
 * *unknown*, which is an answer this repository already draws everywhere, and
 * a guess dressed as a figure is the one thing it may not be.
 */
export const PRICES: PriceTable = {
  // Anthropic, https://platform.claude.com/docs/en/about-claude/pricing. A
  // cache hit is 0.025x input on Fable and Mythos 5.1 and later, and 0.05x on
  // Opus 5.5 and Sonnet 5.5, not a tenth.
  'claude-fable-5-2': claude(8, 40, 0.2),
  'claude-mythos-5-2': claude(8, 40, 0.2),
  'claude-fable-5-1': claude(10, 50, 0.25),
  'claude-mythos-5-1': claude(10, 50, 0.25),
  'claude-fable-5': claude(10, 50),
  'claude-mythos-5': claude(10, 50),
  'claude-opus-5-5': claude(4, 20, 0.2),
  'claude-opus-5': claude(5, 25),
  'claude-opus-4-8': claude(5, 25),
  'claude-opus-4-7': claude(5, 25),
  'claude-opus-4-6': claude(5, 25),
  'claude-sonnet-5-5': claude(2, 10, 0.1),
  'claude-sonnet-5': claude(2, 10),
  'claude-sonnet-4-6': claude(3, 15),
  // Five times this over 100,000 tokens of prompt, counted per request with
  // the cache reads and writes in it.
  'claude-haiku-5-5': { ...claude(0.1, 0.5), promptsUpTo: 100_000 },
  'claude-haiku-4-5': claude(1, 5),
  // OpenAI, https://platform.openai.com/docs/pricing
  'gpt-5.3-codex': openai(1.75, 14, 0.175),
  'gpt-5': openai(1.25, 10, 0.125),
  'gpt-5-mini': openai(0.25, 2, 0.025),
  'gpt-5-nano': openai(0.05, 0.4, 0.005),
  // No cached rate is published for it, so a cache read costs what input does.
  'gpt-5-pro': openai(15, 120, 15),
  // xAI, https://docs.x.ai/docs/pricing. Grok Build's own "Grok 4.7 Fast" is
  // billed through a plan and has no API price; it is not here.
  'grok-4.7': xai(2, 6, 0.5),
  'grok-4.6': xai(2, 6, 0.5),
  'grok-4.5': xai(2, 6, 0.3),
  // OpenAI, https://developers.openai.com/api/docs/pricing, Standard tier.
  'gpt-6.3-astra': gpt6(8, 40, 0.4, 10),
  'gpt-6.2-sol': gpt6(2, 10, 0.1, 2.5),
  'gpt-6.1-terra': gpt6(1, 5, 0.05, 1.25),
  'gpt-6-luna': gpt6(0.1, 0.5, 0.01, 0.125),
  // Mistral, https://docs.mistral.ai/llms/inference/pricing/llms.txt. No charge
  // for writing the cache. OpenRouter sells the same weights for less, and a
  // call through it is priced at what OpenRouter says it charged, not here.
  'mistral-5-flash': flat(0.21, 0.6, 0.025),
  'mistral-5-0-flash': flat(0.21, 0.6, 0.025),
  'mistral-5-nano': flat(0.105, 0.3, 0.0125),
  // Meta, https://dev.meta.ai/models/muse-ember. No write price is published.
  'muse-ember-1.1': flat(0.07, 0.35, 0.002),
  // DeepSeek, https://api-docs.deepseek.com/quick_start/pricing.md, at the peak
  // rates: off-peak hours cost half, and a turn says nothing of when it ran, so
  // this is the most it can have cost. `deepseek-flash` is DeepSeek's own name
  // for the model now serving it.
  'deepseek-v4.1-flash-1214': flat(0.3, 1.2, 0.006),
  'deepseek-flash': flat(0.3, 1.2, 0.006),
  // Qwen, https://docs.qwencloud.com/developer-guides/getting-started/pricing.md
  // (Singapore, International) and https://www.qwencloud.com/models/qwen4-35b-a3b.
  // The write is the five-minute one.
  'qwen4-max': { ...flat(1.5, 4.5, 0.075), cacheWrite: 1.875 },
  'qwen4-35b-a3b': { ...flat(0.06, 0.36, 0.003), cacheWrite: 0.075 },
  // Moonshot, https://platform.kimi.ai/docs/pricing/chat. The write is the
  // five-minute one, the default.
  'kimi-k3.1-pro': flat(2, 10, 0.2),
  // Z.ai, https://docs.z.ai/guides/overview/pricing.md. Storing the cache is
  // free for now, and writing it is not charged.
  'glm-5.4': flat(1.4, 4.4, 0.26),
  'glm-5.3-flash': flat(0.15, 0.5, 0.03),
  // Prime Intellect sells no API of its own: this is its own endpoint's price on
  // OpenRouter, https://openrouter.ai/api/v1/models.
  'intellect-4': flat(0.1, 0.4, 0.01),
  // MiniMax, https://platform.minimax.io/docs/pricing/overview.md. No write
  // price is published.
  'minimax-m4': flat(0.8, 3.1, 0.05),
}

/**
 * A price as the config spells one: two figures, and the cache rates only if
 * they differ. Here rather than in the schema beside the other settings,
 * because the shape of a price and the thing that reads one belong together.
 */
export const ModelPriceSchema = z.strictObject({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  /** Reading a cached prompt back. The input rate unless said. */
  cache_read: z.number().nonnegative().optional(),
  /** Writing one. The input rate unless said. */
  cache_write: z.number().nonnegative().optional(),
})

export type SaidPrice = z.infer<typeof ModelPriceSchema>

/**
 * What somebody wrote in `config.prices`, as a table this can look in.
 *
 * A cache rate left out is the input rate rather than nothing: somebody
 * writing down two figures has said what their model costs, and filling the
 * other two with zero would quietly price most of an agent's day at nothing.
 * Keys go through `priceKey` like every other, so a rate written with a
 * snapshot stamp on it still answers for the model.
 */
export function pricesFrom(said: Readonly<Record<string, SaidPrice>>): PriceTable {
  const table: Record<string, ModelPrice> = {}
  for (const [model, price] of Object.entries(said)) {
    table[priceKey(model)] = {
      input: price.input,
      output: price.output,
      cacheRead: price.cache_read ?? price.input,
      cacheWrite: price.cache_write ?? price.input,
    }
  }
  return table
}

/**
 * A model's name as the table keys it: lower case, without the snapshot stamp
 * some providers hang off the end.
 *
 * `claude-haiku-4-5-20251001` and `claude-opus-4-5@20251101` are the same
 * model as the bare name at the same price — the stamp says which build, not
 * which weights are billed — so stripping it is reading the name, not guessing
 * at a price. Nothing else is stripped: `gpt-5-mini` is its own model and its
 * own rate, and shortening towards a prefix would file it under `gpt-5` and
 * charge five times too much.
 *
 * A router's spelling of a Claude version is read as Anthropic's: OpenRouter
 * says `claude-sonnet-5.5` for what Anthropic calls `claude-sonnet-5-5`, and
 * left as it was every Claude call on that route was unpriced. Only `claude-`
 * names, because Anthropic never spells a version with a dot, so nothing it
 * names moves, while `gpt-5.3-codex` and `grok-4.7` are keyed with their dots.
 */
export function priceKey(model: string): string {
  const key = model
    .trim()
    .toLowerCase()
    .replace(/[@-]\d{8}$/, '')
    .replace(/[@-]\d{4}-\d{2}-\d{2}$/, '')
  return key.startsWith('claude-') ? key.replace(/(\d)\.(\d)/g, '$1-$2') : key
}

/**
 * What this model costs, or `null` where nothing here knows.
 *
 * The override is asked first and completely: somebody who writes a price for
 * a model has a rate this table does not have, and half of theirs beside half
 * of ours is a figure neither of them would stand behind.
 */
export function priceFor(model: string, over: PriceTable = {}): ModelPrice | null {
  const key = priceKey(model)
  if (key === '') return null
  return over[key] ?? PRICES[key] ?? null
}

/** How many tokens of each kind one turn used, as a `usage` event records them. */
export interface Tokens {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/**
 * What those tokens cost at those prices, in dollars, or `null` where the
 * prices may not be the ones charged.
 *
 * Per million, which is how every provider states them, and summed over the
 * four kinds rather than off a single total: the kinds differ by a factor of
 * fifty, and an agent's day is mostly the cheap one.
 *
 * A rate that holds only up to a prompt length is checked against the whole
 * turn's prompt, because a turn is many requests added up and nothing says how
 * long each one was. A turn whose prompts came to no more than that length
 * cannot have had a request over it, so it is priced; a longer one may or may
 * not have, and is `null` rather than a figure that could be five times out.
 */
export function estimateUsd(tokens: Tokens, price: ModelPrice): number | null {
  const prompt = tokens.input + tokens.cacheRead + tokens.cacheWrite
  if (price.promptsUpTo !== undefined && prompt > price.promptsUpTo) return null
  return (
    (tokens.input * price.input +
      tokens.output * price.output +
      tokens.cacheRead * price.cacheRead +
      tokens.cacheWrite * price.cacheWrite) /
    1_000_000
  )
}
