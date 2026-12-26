import type { ThinkingLevel } from '@tade/core'

// Which model a durable agent runs on, chosen the way Ultimate chooses (`lib/families.shared.ts`,
// `extensions/models/fallback.ts` at 707e2bdb): an agent names a *family* — a role with one model
// and how hard it thinks — or a model outright, and a model whose provider has no sign-in here
// falls back to the same model somewhere that has one, else to the default family.
//
// Pure: what is signed in is handed in (`Available`), never looked up, so the lane, the adapter
// and the tests all ask the same question the same way.

/** A model as pi-ai names it: its provider and its id there. */
export interface ModelRef {
  provider: string
  modelId: string
}

export interface Family {
  /** `provider/id`; absent where the family takes the default's model. */
  model?: string
  thinking?: ThinkingLevel
  about: string
}

/** The provider that reaches Claude through a Claude Code sign-in: the plan pays. */
export const CLAUDE_CODE = 'claude-code'
/** The provider that reaches OpenAI's models through a ChatGPT sign-in: the plan pays. */
export const OPENAI_CODEX = 'openai-codex'

/**
 * The families, as Ultimate ships them, with Claude through Claude Code as the default — the
 * trial's point — and Codex beside it. Not a setting yet: a family a person can change is the
 * next step once the trial says which ones earn their place.
 */
export const FAMILIES: Readonly<Record<string, Family>> = {
  default: {
    model: `${CLAUDE_CODE}/claude-opus-5-5`,
    thinking: 'high',
    about: 'Opus 5.5 on a Claude Code plan',
  },
  review: {
    model: `${OPENAI_CODEX}/gpt-6-astra`,
    thinking: 'high',
    about: 'a second opinion, on a ChatGPT plan',
  },
  fast: { model: `${OPENAI_CODEX}/gpt-6.1-sol`, about: 'quick work, on a ChatGPT plan' },
  tiny: {
    model: `${OPENAI_CODEX}/gpt-6-luna`,
    thinking: 'low',
    about: 'titles and summaries, on a ChatGPT plan',
  },
  design: { model: `${CLAUDE_CODE}/claude-opus-5-5`, about: 'design, on a Claude Code plan' },
}

export const DEFAULT_FAMILY = 'default'

/** Providers a plan pays for, so falling back from one never lands on one that bills per token. */
export const SUBSCRIPTIONS: ReadonlySet<string> = new Set([CLAUDE_CODE, OPENAI_CODEX])

/** `provider/id`, split at the first slash; null for anything else. */
export function refOf(said: string | null | undefined): ModelRef | null {
  const text = said?.trim() ?? ''
  const slash = text.indexOf('/')
  if (slash <= 0 || slash === text.length - 1) return null
  return { provider: text.slice(0, slash), modelId: text.slice(slash + 1) }
}

export function refName(ref: ModelRef): string {
  return `${ref.provider}/${ref.modelId}`
}

/** What a family runs: its model, and how hard it thinks. */
export function familyRuns(name: string): {
  model: ModelRef | null
  thinking: ThinkingLevel | null
} {
  const family = FAMILIES[name] ?? FAMILIES[DEFAULT_FAMILY]
  const model = refOf(family?.model) ?? refOf(FAMILIES[DEFAULT_FAMILY]?.model)
  return { model, thinking: family?.thinking ?? null }
}

/** A model a harness offers, as the picker draws it: what `models()` answers. */
export interface Offered {
  provider: string
  id: string
  name: string
}

/**
 * What somebody said — "opus 5.5", "review", "openai-codex/gpt-6-astra", "family/fast" — as the
 * model it is among those offered, or what to ask them. A family's name wins over a model's, the
 * way a person who says "review" means the role.
 */
export function resolveSaid(
  said: string,
  offered: readonly Offered[],
  runs: Runs = NO_RUNS,
): { ok: true; provider: string; id: string } | { ok: false; reason: string } {
  const words = said.trim()
  const family = words.startsWith('family/') ? words.slice('family/'.length) : words
  if (Object.hasOwn(FAMILIES, family.toLowerCase())) {
    return { ok: true, provider: 'family', id: family.toLowerCase() }
  }
  const ref = refOf(words)
  if (ref) {
    const found = offered.find((one) => one.provider === ref.provider && one.id === ref.modelId)
    if (found || offered.length === 0) return { ok: true, provider: ref.provider, id: ref.modelId }
    // An OpenRouter ID is exact, including its vendor prefix, version and any route suffix.
    if (ref.provider === 'openrouter') {
      return { ok: false, reason: 'that exact model is not in the local OpenRouter catalog' }
    }
    // A provider's name in front of a model that is not there by that name — `anthropic/opus`,
    // which a config written for Claude Code says and is read as durable's (`gone.ts`) — is the
    // model it names, wherever it is signed in; a plan only ever stands in for a plan, as in
    // `fallbackFor`, so nothing nobody agreed to pay for per token starts.
    const among = SUBSCRIPTIONS.has(ref.provider)
      ? offered.filter((one) => SUBSCRIPTIONS.has(one.provider))
      : offered
    const named = byWords(ref.modelId, ref.modelId, among, runs)
    if (named.ok) return named
    return { ok: false, reason: `the durable harness has no ${words} signed in here` }
  }
  return byWords(said, words, offered, runs)
}

/**
 * What a sign-in says it can run, as `provider/id`, for the providers that said: Claude Code's
 * own model list (its discovery, or its fallback list before one), never pi-ai's catalog, which
 * names models before a plan can use them. On 26 December `opus` became `claude-opus-5-6`, the
 * newest in the catalog, and the server's orchestrator answered Slack `no_model` with it.
 */
export type Runs = ReadonlySet<string>
const NO_RUNS: Runs = new Set()

/**
 * Claude Code's own aliases, each the newest model of its line (`opus` is Opus 5.5 today): a
 * config written for Claude Code names them, and one of them is never a question of which.
 */
const CLAUDE_ALIASES: ReadonlySet<string> = new Set(['opus', 'sonnet', 'haiku'])

/**
 * The newest of the models a Claude alias names — `claude-opus-5-5` over `claude-opus-5` — that
 * its sign-in can run, or null. A provider whose sign-in said what it runs (`runs`) is held to
 * that; one that said nothing is taken at its catalog's word.
 */
function newestOf(alias: string, among: readonly Offered[], runs: Runs = NO_RUNS): Offered | null {
  const line = new RegExp(`^claude-${alias}-(\\d+(?:-\\d+)?)$`)
  const said = new Set([...runs].map((one) => one.slice(0, one.indexOf('/'))))
  const runnable = among.filter(
    (one) => !said.has(one.provider) || runs.has(`${one.provider}/${one.id}`),
  )
  const versioned = runnable.flatMap((one) => {
    const version = line.exec(one.id)?.[1]
    return version ? [{ one, version: version.split('-').map(Number) }] : []
  })
  const newer = (a: number[], b: number[]) => {
    for (let at = 0; at < Math.max(a.length, b.length); at++) {
      if ((a[at] ?? 0) !== (b[at] ?? 0)) return (a[at] ?? 0) > (b[at] ?? 0)
    }
    return false
  }
  let best: (typeof versioned)[number] | null = null
  for (const each of versioned) if (!best || newer(each.version, best.version)) best = each
  return best?.one ?? null
}

/** A model said in words, among those offered: the matching half of `resolveSaid`. */
function byWords(
  said: string,
  words: string,
  offered: readonly Offered[],
  runs: Runs = NO_RUNS,
): { ok: true; provider: string; id: string } | { ok: false; reason: string } {
  const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  const wanted = squash(words)
  if (!wanted) return { ok: false, reason: 'which model?' }
  const named = offered.filter(
    (one) => squash(one.id).includes(wanted) || squash(one.name).includes(wanted),
  )
  // A plan first: the trial is about running on one, and the same model by key costs money.
  const plans = named.filter((one) => SUBSCRIPTIONS.has(one.provider))
  const among = plans.length > 0 ? plans : named
  const alias = words.toLowerCase()
  const pick =
    among.find((one) => squash(one.id) === wanted) ??
    (among.length === 1 ? among[0] : null) ??
    (CLAUDE_ALIASES.has(alias) ? newestOf(alias, among, runs) : null)
  if (pick) return { ok: true, provider: pick.provider, id: pick.id }
  if (among.length > 1) {
    return {
      ok: false,
      reason: `"${said}" could be ${among
        .slice(0, 5)
        .map((one) => `${one.provider}/${one.id}`)
        .join(', ')}: which?`,
    }
  }
  return {
    ok: false,
    reason: `the durable harness runs a family (${Object.keys(FAMILIES).join(', ')}) or provider/model: which is "${said}"?`,
  }
}

/** The model and thinking a launch asks for, families resolved. */
export function wanted(
  model: { provider?: string; id: string } | undefined,
  thinking: ThinkingLevel | undefined,
): { model: ModelRef | null; thinking: ThinkingLevel | null; family: string | null } {
  if (!model || model.provider === 'family' || (!model.provider && FAMILIES[model.id])) {
    const family = model?.id && FAMILIES[model.id] ? model.id : DEFAULT_FAMILY
    const runs = familyRuns(family)
    return { model: runs.model, thinking: thinking ?? runs.thinking, family }
  }
  const prefix = model.provider ? `${model.provider}/` : ''
  const id = prefix && model.id.startsWith(prefix) ? model.id.slice(prefix.length) : model.id
  const ref = model.provider ? { provider: model.provider, modelId: id } : refOf(model.id)
  return { model: ref, thinking: thinking ?? null, family: null }
}

/** What is signed in here: every model a provider with a sign-in offers. */
export interface Available {
  models: readonly ModelRef[]
}

export type Fallback =
  | { to: ModelRef; reason: 'same' | 'default'; from: ModelRef }
  | { to: null; reason: 'none'; from: ModelRef }

/**
 * Where an agent goes whose model's provider has no sign-in here, as Ultimate decides it: the same
 * model on another provider that has one, else the default family's model — and a plan only
 * ever falls back to a plan, so a run nobody agreed to pay for never starts. Null when the model
 * it has is reachable, or when nothing is known about what is signed in (an empty list is a look
 * that has not answered, not a machine with nothing on it).
 */
export function fallbackFor(from: ModelRef, available: Available): Fallback | null {
  const has = (ref: ModelRef) =>
    available.models.some((one) => one.provider === ref.provider && one.modelId === ref.modelId)
  if (available.models.length === 0 || has(from)) return null
  const keepsPlan = (provider: string) =>
    !SUBSCRIPTIONS.has(from.provider) || SUBSCRIPTIONS.has(provider)
  const same = available.models.find(
    (one) =>
      one.modelId === from.modelId && one.provider !== from.provider && keepsPlan(one.provider),
  )
  if (same) return { to: same, reason: 'same', from }
  const fallback = familyRuns(DEFAULT_FAMILY).model
  if (fallback && has(fallback) && keepsPlan(fallback.provider)) {
    return { to: fallback, reason: 'default', from }
  }
  return { to: null, reason: 'none', from }
}

/** What a person reads when an agent moved, or could not. */
export function fallbackWords(fallback: Fallback): string {
  const from = refName(fallback.from)
  if (fallback.to === null) {
    return `${from} has no sign-in here, and no plan can stand in for it: sign in to ${fallback.from.provider} or choose another model`
  }
  return `${from} has no sign-in here, so this conversation now runs on ${refName(fallback.to)}`
}

/**
 * The move a content-policy refusal asks for: the route's fallback model
 * (`DurableLaunch.fallback`), or null where nothing moves — no fallback
 * named, or the agent already on it, because a refusal on the fallback itself
 * never bounces an agent between two models. Pure, so a lane's agent, the
 * headless run and the tests all ask the same question.
 *
 * Not `fallbackFor` above: that is about a provider with no sign-in here,
 * decided once at a start; this is about a model that refused on content
 * policy, decided when the refusal is heard, and only ever for that failure
 * (`contentPolicyRefusal`, `signals.ts`). Junior's `requestWithFallback` at
 * getsentry/junior@f6836eb `packages/junior/src/core/turn/step.ts` re-sends
 * the refused request on the fallback; pi-durable fixes a request's model
 * when it is prepared, so Tade's move applies from the next request — after
 * a refusal, the next turn — and says so in `why.refusalFallback`.
 */
export function refusalMove(
  current: string | null,
  fallback: ModelRef | null,
): { from: string | null; to: ModelRef } | null {
  if (!fallback) return null
  if (current === refName(fallback)) return null
  return { from: current, to: fallback }
}
