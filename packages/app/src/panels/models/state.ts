import { providerName } from '@tade/core/providers'
import { close, type PanelOutcome, stay, typed } from '../outcome.ts'

export { providerName } from '@tade/core/providers'

// Choosing a model: what there is to choose from, what each costs, and what
// typing narrows it to. The drawing is beside this in `view.ts`.

/** Choosing a model: for the orchestrator, or for one agent's session. */
export interface ModelPanel {
  kind: 'model'
  /** `orchestrator`, or the task whose agent it is for. */
  for: string
  query: string
  index: number
  /** Lines of the list scrolled past: the panel's place in the one scroll area. */
  scroll: number
  /**
   * Whether the list follows the model the keyboard is on. It does while you
   * walk it, and stops the moment you scroll it yourself.
   */
  following: boolean
  busy: boolean
  error: string | null
}

export interface ModelChoice {
  /** `provider/id`, as the harness names it. */
  id: string
  provider: string
  name: string
  /** Whether a subscription pays for this provider, as its harness declared. */
  subscription?: boolean
  /** US dollars per million tokens, where the catalog prices it. */
  price?: { input: number; output: number; cacheRead: number; cacheWrite: number }
  /** How many tokens it can hold, where the catalog says. */
  contextWindow?: number
  /** The account and work a project links it for, where the list is only its links (`link-start.ts`). */
  link?: { account: string; use: string; here: boolean; off?: string }
}

/** What a model is listed under: the account a project links it on, else its provider. */
export function groupOf(model: ModelChoice): string {
  return model.link?.account ?? model.provider
}

/** How a provider is paid for, as the machine read it. */
export type PaidHow = 'signed-in' | 'api-key' | 'env-key'

/**
 * What pays for a provider's models, in words: `Claude subscription · personal`,
 * `OpenRouter key (saved)`, `Mistral key from MISTRAL_API_KEY`. Never a key's
 * value and never a harness's name. `usable` is false where nothing pays, and
 * null where nobody has looked yet — which is not the same as nothing.
 */
export interface Payer {
  said: string
  usable: boolean | null
}

/** What the payer of a provider is read from. */
export interface PayFacts {
  /** How the provider is paid for; undefined where nothing does; null before anybody looked. */
  paid: PaidHow | undefined | null
  /** The environment variable its key is read from, by name, where one is set. */
  variable?: string | null
  /**
   * The subscription sign-in the model's agent runs as, for a provider a plan
   * pays for: what it is called (an account's name, a named own sign-in), and
   * whether it is signed in — null where that was not read.
   */
  signIn?: { called: string | null; signedIn: boolean | null } | null
}

/**
 * What pays for a provider's models, or null where nothing does on its own —
 * a family, which is paid for by whichever model it runs.
 */
export function payerOf(
  model: Pick<ModelChoice, 'provider' | 'subscription'>,
  facts: PayFacts,
): Payer | null
/** An API-key row, where the credential itself already says a key pays. */
export function payerOf(
  provider: string,
  facts: PayFacts & { paid: 'api-key' | 'env-key' },
): Payer | null
export function payerOf(
  model: Pick<ModelChoice, 'provider' | 'subscription'> | string,
  facts: PayFacts,
): Payer | null {
  const provider = typeof model === 'string' ? model : model.provider
  const subscribed = typeof model === 'string' ? false : model.subscription === true
  if (provider === 'family') return null
  const name = providerName(provider)
  if (provider === 'claude-code') {
    const signIn = facts.signIn ?? null
    if (signIn?.signedIn === false) return { said: `${name} — not signed in`, usable: false }
    const called = signIn?.called ? ` · ${signIn.called}` : ''
    return { said: `${name} subscription${called}`, usable: signIn?.signedIn ?? null }
  }
  const how = facts.paid
  if (how === null) return { said: name, usable: null }
  if (how === undefined)
    return {
      said: `${name} — ${subscribed ? 'not signed in' : 'no key'}`,
      usable: false,
    }
  if (how === 'signed-in')
    return {
      said: subscribed ? `${name} subscription` : `${name} sign-in`,
      usable: true,
    }
  if (how === 'api-key') return { said: `${name} key (saved)`, usable: true }
  return {
    said: `${name} key from ${facts.variable ? facts.variable : 'the environment'}`,
    usable: true,
  }
}

/** What the machine has read about how things are paid for: the input to `payFactsOf`. */
export interface PayRead {
  /** How each provider is paid for, by provider; null before anybody looked. */
  paid: Readonly<Record<string, PaidHow>> | null
  /** The environment variable each provider's key is read from, by provider: names only. */
  variables: Readonly<Record<string, string>>
  /** Every sign-in, as Settings › Accounts lists them. */
  signIns: readonly {
    harness: string
    name: string | null
    ownName?: string | null
    status: { signedIn: boolean }
  }[]
}

/**
 * The facts a provider's payer is said from, for a model whose agent runs as
 * `account` (null for its harness's own sign-in) on `harness`'s sign-ins.
 */
export function payFactsOf(
  read: PayRead,
  provider: string,
  harness: string,
  account: string | null,
): PayFacts {
  const view = read.signIns.find((one) => one.harness === harness && one.name === account)
  return {
    paid: read.paid === null ? null : read.paid[provider],
    variable: read.variables[provider] ?? null,
    signIn: view
      ? { called: view.name ?? view.ownName ?? null, signedIn: view.status.signedIn }
      : account
        ? { called: account, signedIn: null }
        : null,
  }
}

/** How many tokens a model holds, short: `200k`, `1M`, `1.05M`. Empty where nobody said. */
export function contextSaid(tokens: number | undefined): string {
  if (!tokens || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : Number(m.toFixed(2))}M`
  }
  return `${Math.round(tokens / 1000)}k`
}

/** A price per million tokens, the way a person reads one: $5, $0.95, $12.50, $0.016. */
export function perMillion(usd: number): string {
  if (usd >= 100) return `$${Math.round(usd)}`
  if (usd >= 1) return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`
  if (usd === 0) return '$0'
  return `$${usd.toFixed(usd < 0.1 ? 3 : 2)}`
}

/**
 * What a model costs per million tokens, as three cells: in, out, and read
 * back from the cache — which is most of what a long session reads, and so
 * most of what it costs. A catalog price of nothing is one of two things: a
 * free model, or a router whose price is whichever model it picks.
 */
export function priceCells(model: ModelChoice): [string, string, string] {
  const price = model.price
  if (!price) return ['', '', '']
  if (price.input === 0 && price.output === 0 && price.cacheRead === 0) {
    return [/(:|\/)free$/.test(model.id) ? 'free' : 'varies', '', '']
  }
  return [perMillion(price.input), perMillion(price.output), perMillion(price.cacheRead)]
}

/** The same, on one line, for a list without columns: `$5 in · $25 out · $0.50 cached`. */
export function priceSaid(model: ModelChoice): string | null {
  const [input, output, cached] = priceCells(model)
  if (!input) return null
  if (!output) return input
  return `${input} in · ${output} out · ${cached} cached`
}

/** Models a page key moves by, which is a screenful of an ordinary terminal. */
const PAGE = 10

export function modelPanel(target: string): ModelPanel {
  return {
    kind: 'model',
    for: target,
    query: '',
    index: 0,
    scroll: 0,
    following: true,
    busy: false,
    error: null,
  }
}

/**
 * The models that fit what is typed: every word somewhere in the id or the
 * name. Each group's together (`groupOf`), in the order they first appear, so
 * the list can be drawn under one heading each and the keyboard walks
 * it in the order it is drawn.
 */
export function modelChoices(models: readonly ModelChoice[], query: string): ModelChoice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const fits = models.filter((model) => {
    const text = `${model.id} ${model.name}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const order = [...new Set(fits.map(groupOf))]
  return order.flatMap((group) => fits.filter((model) => groupOf(model) === group))
}

/** Why a linked model cannot be chosen now, as the panel says it. */
const cannot = (choice: ModelChoice): string =>
  `${choice.name} on ${choice.link?.account}: ${choice.link?.off}`

export function modelKey(
  panel: ModelPanel,
  key: string | undefined,
  data: string,
  models: readonly ModelChoice[],
): PanelOutcome {
  const choices = modelChoices(models, panel.query)
  const last = Math.max(0, choices.length - 1)
  const at = (index: number) => stay({ ...panel, index, following: true })
  if (key === 'escape') return close
  if (key === 'up') return at(Math.max(0, panel.index - 1))
  if (key === 'down') return at(Math.min(last, panel.index + 1))
  if (key === 'pageUp') return at(Math.max(0, panel.index - PAGE))
  if (key === 'pageDown') return at(Math.min(last, panel.index + PAGE))
  if (key === 'enter') {
    const chosen = choices[panel.index]
    if (chosen?.link?.off) return stay({ ...panel, error: cannot(chosen) })
    return chosen
      ? { panel: { ...panel, busy: true, error: null }, submit: true, choice: chosen.id }
      : stay(panel)
  }
  if (key === 'backspace')
    return stay({ ...panel, query: panel.query.slice(0, -1), index: 0, following: true })
  if (key === 'space')
    return stay({ ...panel, query: `${panel.query} `, index: 0, following: true })
  const text = typed(data, key)
  if (text)
    return stay({ ...panel, query: panel.query + text, index: 0, following: true, error: null })
  return stay(panel)
}

export function modelClick(
  panel: ModelPanel,
  control: string,
  models: readonly ModelChoice[],
): PanelOutcome {
  if (control === 'cancel') return close
  const chosen = modelChoices(models, panel.query)[Number(control.slice(4))]
  if (control.startsWith('row:') && chosen?.link?.off)
    return stay({ ...panel, error: cannot(chosen) })
  return control.startsWith('row:') && chosen
    ? { panel: { ...panel, busy: true, error: null }, submit: true, choice: chosen.id }
    : stay(panel)
}
