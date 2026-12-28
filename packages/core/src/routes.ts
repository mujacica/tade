import {
  type Config,
  ROLE_FALLS_BACK,
  type RouteRole,
  type ThinkingLevel,
  type WorkerRoute,
} from './config.ts'
import { answersFor } from './groups.ts'
import type { TaskKind } from './model.ts'
import type { TaskSize } from './task-size.ts'
import type { TaskSource } from './task-source.ts'

// Which agent, on which model, for this piece of work. Pure and table-tested:
// the answer must be predictable before anything is spawned.

export interface ResolvedRoute extends WorkerRoute {
  /** Route name, for status output and events. */
  name: string
  /**
   * Account chosen by the task's size (`workers.sizes.<size>.account`), when
   * set (`default` for the harness's own sign-in, or an added account name).
   * Unset falls back to the project's / machine's account row (`accountFor`).
   */
  account?: string
}

export interface RouteQuery {
  /** Explicit override, e.g. `tade spawn --worker local`. */
  route?: string | undefined
  /** Project the task belongs to. */
  project?: string | undefined
  /** The step it is (`workers.roles`): what an agent that changes code or writes a plan runs on. */
  role?: RouteRole | undefined
  /** The size chosen for this task (`workers.sizes`), between the source and its role. */
  size?: TaskSize | undefined
  /** Where the work came from (`workers.sources`), between the project and the size. */
  source?: TaskSource | undefined
}

export class UnknownRouteError extends Error {
  readonly code = 'UNKNOWN_ROUTE'
  constructor(name: string, available: string[]) {
    super(`unknown worker route "${name}" (have: ${available.join(', ') || 'none'})`)
    this.name = 'UnknownRouteError'
  }
}

/**
 * Narrowest wins: an explicit override, then the project's route, then where
 * the work came from (`workers.sources`: what Slack started runs on Sonnet,
 * whatever it is), then the size chosen for the task (`workers.sizes`), then
 * the route for the step's role (`workers.roles`, a newer role falling back
 * to the one it was before, `ROLE_FALLS_BACK`), then the configured default.
 * A project named its route for all its work, so that stays ahead of
 * everything; a source is a choice about everything from it, so it is ahead
 * of a size; size is ahead of role because somebody chose it for this task,
 * where the role is only inferred from its kind. With exactly one route
 * defined, that one is the default whatever it is called.
 *
 * A size names a route, or a model (`sizeModel`): a model is put on the route
 * the task would have run on without a size, in place of that route's own.
 */
export function resolveRoute(
  config: Pick<Config, 'workers' | 'projects' | 'groups'>,
  query: RouteQuery = {},
): ResolvedRoute {
  const routes = config.workers.routes
  const names = Object.keys(routes)
  const defaultRouteName = names.includes(config.workers.default)
    ? config.workers.default
    : (names[0] ?? '')
  const above =
    query.route ??
    answersFor(config, query.project).worker ??
    (query.source ? config.workers.sources[query.source] : undefined)
  const sized = above === undefined && query.size ? config.workers.sizes[query.size] : undefined
  const sizeModelId = sized?.model === undefined ? undefined : sizeModel(config, sized.model)
  const sizeRouteName =
    sized?.model !== undefined && sizeModelId === undefined ? sized.model : undefined
  const wanted = above ?? sizeRouteName ?? roleRoute(config, query.role) ?? defaultRouteName

  const route = routes[wanted]
  if (!route) throw new UnknownRouteError(wanted, names)
  if (sized === undefined) return { ...route, name: wanted }
  // When a size names a model spelled whole (`openrouter/mistralai/…`), the
  // base route's kept provider is dropped unless the size sets its own: pi
  // would read a disagreeing kept provider and model as one.
  const { provider: routeProvider, ...rest } = route
  const provider = sized.provider ?? (sizeModelId !== undefined ? undefined : routeProvider)
  const thinking = sized.thinking ?? route.thinking ?? routes[defaultRouteName]?.thinking
  return {
    ...rest,
    ...(provider !== undefined ? { provider } : {}),
    ...(sizeModelId !== undefined ? { model: sizeModelId } : {}),
    ...(thinking !== undefined ? { thinking } : {}),
    ...(sized.account !== undefined ? { account: sized.account } : {}),
    name: wanted,
  }
}

/**
 * The model a size names (`workers.sizes`), or undefined where it names a
 * route. A route by that name wins, so a config written when a size took only
 * a route reads as it did.
 */
export function sizeModel(config: Pick<Config, 'workers'>, said: string): string | undefined {
  return Object.hasOwn(config.workers.routes, said) ? undefined : said
}

/**
 * The role a task's agent runs as, by what it is: `research` for one that
 * reads (`research`, `investigate`); `plan` for one whose work is a document
 * (`produces`); `answer` for an `answer` task; else `act`, which changes code.
 * Reading comes before a document, because research that writes one up is
 * still research; each new role falls back to what it was (`roleRoute`).
 */
export function roleOfTask(produces: string | undefined, kind: TaskKind | undefined): RouteRole {
  if (kind === 'research' || kind === 'investigate') return 'research'
  if (produces?.trim()) return 'plan'
  if (kind === 'answer') return 'answer'
  return 'act'
}

/** The route a role names, or the one the role it falls back to names; undefined for neither. */
export function roleRoute(
  config: Pick<Config, 'workers'>,
  role: RouteRole | undefined,
): string | undefined {
  if (!role) return undefined
  const own = config.workers.roles[role]
  if (own) return own
  const before = ROLE_FALLS_BACK[role]
  return before ? config.workers.roles[before] : undefined
}

/**
 * What new agents in one harness start on, by a route: its own model and
 * thinking level when the harness is the route's, else what was chosen for
 * that harness under it — never another harness's model.
 */
export function routeIn(
  route: ResolvedRoute,
  harness: string,
): { provider?: string; model?: string; thinking?: ThinkingLevel } {
  if (harness === route.harness) {
    return {
      ...(route.provider ? { provider: route.provider } : {}),
      ...(route.model ? { model: route.model } : {}),
      ...(route.thinking ? { thinking: route.thinking } : {}),
    }
  }
  return route.harnesses?.[harness as keyof NonNullable<typeof route.harnesses>] ?? {}
}

/**
 * The fallback model a route names, in the same shape `routeIn` hands a
 * model — the route's own when the harness is the route's, else what was
 * chosen for that harness under it, never another harness's model. Spelled
 * as `model` is spelled (`provider/id` or a bare name), and left whole, so a
 * fallback goes through `startingModel` exactly as a model does.
 *
 * Undefined where the route names none. A fallback is a wish like a route's
 * model: whether it is used at all is the harness's declared capability
 * (`capabilities.refusalFallback`), not something a call site sniffs.
 */
export function fallbackIn(
  route: ResolvedRoute,
  harness: string,
): { provider?: string; model?: string } | undefined {
  const said =
    harness === route.harness
      ? route.fallback
      : route.harnesses?.[harness as keyof NonNullable<typeof route.harnesses>]?.fallback
  return said?.trim() ? { model: said.trim() } : undefined
}

/**
 * What choosing a harness clears, as config paths to unset.
 *
 * A model and a thinking level are chosen per harness and never handed across
 * — `routeIn` reads a route's own model as its own harness's — so a route
 * switched from pi to Claude Code would otherwise hand Claude Code whatever
 * was picked for pi: a name that harness never heard of. Reset means unset,
 * which is the harness deciding, and is exactly where a route sits before
 * anybody has chosen anything. What was chosen for another harness under the
 * same route (`harnesses.<id>`) is untouched: it was never this harness's.
 *
 * Nothing for a path that is not a harness.
 */
export function clearedByHarness(path: string): string[] {
  if (path === 'orchestrator.harness') {
    // An account belongs to one harness, so it goes with the model.
    return [
      'orchestrator.provider',
      'orchestrator.model',
      'orchestrator.thinking',
      'orchestrator.account',
    ]
  }
  const route = /^workers\.routes\.([^.]+)\.harness$/.exec(path)
  if (!route?.[1]) return []
  const at = `workers.routes.${route[1]}`
  return [`${at}.provider`, `${at}.model`, `${at}.thinking`, `${at}.fallback`]
}

/**
 * A model as somebody chose it, as the two keys a route stores it in.
 *
 * `openrouter/anthropic/claude-opus-4.5` is a provider and a model; a bare
 * `claude-opus-5` is a model and no provider, which means "whichever provider
 * you have that offers it" and is what the harness does with a bare name.
 *
 * One function because there were two copies and only one of them was right:
 * the other took the first segment as the provider whatever it was, so
 * choosing a bare name wrote the *model* into `provider` and left `model`
 * empty. Empty is "the harness decides" on both keys, which is where a route
 * sits before anybody chooses anything.
 */
export function modelChosen(value: string): {
  provider: string | undefined
  model: string | undefined
} {
  const said = value.trim()
  const [first, ...rest] = said.split('/')
  if (rest.length === 0) return { provider: undefined, model: said || undefined }
  return { provider: first || undefined, model: rest.join('/') || undefined }
}

/**
 * The `provider` a route's model row keeps beside it, where writing `value`
 * there would leave the two naming different providers — its path and what it
 * is — or null where nothing beside the model has to move.
 *
 * A model row writes its own key alone, spelled `provider/id` as the harness
 * offers it (`settings-models.ts`), and shows a kept provider in front of the
 * model (`shown`). A route the old route-keeping wrote still holds a provider
 * beside its model, and pi reads the two as one: given `--provider anthropic
 * --model openrouter/anthropic/claude-opus-4.5`, pi 0.99.1 makes up an
 * anthropic model of that name, which nobody offers, and every new agent
 * starts on it. So a value spelled with the kept provider leaves it (pi takes
 * its own prefix off), a bare name names no provider and leaves it, and any
 * other provider's spelling means the provider goes — what the row shows is
 * then what runs. Moving it is the person's own press, or the orchestrator's
 * on words of theirs naming the provider too (`providerNamed`).
 */
export function providerBeside(
  config: Config,
  path: string,
  value: string,
): { path: string; provider: string } | null {
  const size = /^workers\.sizes\.(small|medium|large)\.model$/.exec(path)
  if (size?.[1]) {
    const provider = config.workers.sizes[size[1] as TaskSize]?.provider
    if (!provider) return null
    const [first = '', ...rest] = value.trim().split('/')
    if (rest.length === 0 || first.toLowerCase() === provider.toLowerCase()) return null
    return { path: `workers.sizes.${size[1]}.provider`, provider }
  }
  const row = /^(workers\.routes\.([a-z0-9-]+)(?:\.harnesses\.([a-z0-9-]+))?)\.model$/.exec(path)
  if (!row?.[1] || !row[2] || !Object.hasOwn(config.workers.routes, row[2])) return null
  const route = config.workers.routes[row[2]]
  const harness = row[3] as keyof NonNullable<WorkerRoute['harnesses']> | undefined
  const provider = (harness === undefined ? route : route?.harnesses?.[harness])?.provider
  if (!provider) return null
  const [first = '', ...rest] = value.trim().split('/')
  if (rest.length === 0 || first.toLowerCase() === provider.toLowerCase()) return null
  return { path: `${row[1]}.provider`, provider }
}

/**
 * The provider the orchestrator keeps, where switching it to a model of
 * `provider` would move it — its path and what it is — or null where it stays.
 *
 * Where a route's is moved by `providerBeside`, the orchestrator's own is moved
 * by its model: its `Model` row and `tade_orchestrator_model` store a choice as
 * the two keys (`modelChosen`), so another provider's model writes that
 * provider over the kept one, and a bare name writes none and clears it. It is
 * where the orchestrator's own conversation is sent, so like a route's it
 * moves only on the person's press, or on their words naming the provider
 * as well as the model (`providerNamed`). Where none is kept yet — before Tade keeps the one
 * it first started on — the name picks it, as on a route that sets none.
 */
export function ownProviderMoved(
  config: Config,
  provider: string | undefined,
): { path: string; provider: string } | null {
  const kept = config.orchestrator.provider
  if (!kept || provider?.toLowerCase() === kept.toLowerCase()) return null
  return { path: 'orchestrator.provider', provider: kept }
}

/**
 * Whether a route's provider and model can only be read together with what
 * the harness offers: a provider kept beside a model spelled with a slash and
 * not with that provider. `openrouter` beside `anthropic/claude-opus-4.5` is
 * one of OpenRouter's; `anthropic` beside `openrouter/anthropic/claude-opus-4.5`
 * is a model nobody has — and the two are the same shape.
 */
export function providerInDoubt(at: { provider?: string; model?: string }): boolean {
  const { provider, model } = at
  if (!provider || !model?.includes('/')) return false
  return !model.toLowerCase().startsWith(`${provider.toLowerCase()}/`)
}

/**
 * What new agents start on by one of a route's rows (`routeIn`), given what
 * the harness offers: its model, with the provider kept beside it — unless the
 * provider has nothing of that name and the model is another provider's own
 * spelling (`providerInDoubt`). Handed both, pi would make a model up under the
 * kept provider's name; so it is the model alone, which is one the harness
 * offers, and `disagrees` is true for whoever starts the agent to say.
 *
 * Only on what the harness offers says: a pair it cannot speak to — it offered
 * nothing, or has the model under neither reading — goes on as it was written,
 * because a provider's own models (a local endpoint, one added by hand) need
 * not be among what it offers.
 */
export function startingModel(
  at: { provider?: string; model?: string },
  offered: readonly { id: string; provider: string }[],
): { model: { id: string; provider?: string } | undefined; disagrees: boolean } {
  const { provider, model } = at
  if (!model) return { model: undefined, disagrees: false }
  const kept = { id: model, ...(provider ? { provider } : {}) }
  if (!provider || !providerInDoubt(at)) return { model: kept, disagrees: false }
  if (offered.some((one) => one.id === `${provider}/${model}`)) {
    return { model: kept, disagrees: false }
  }
  const elsewhere = offered.some((one) => one.id === model && one.provider !== provider)
  return elsewhere ? { model: { id: model }, disagrees: true } : { model: kept, disagrees: false }
}

/** The route the orchestrator itself runs on. */
export function orchestratorRoute(config: Config): ResolvedRoute {
  const { harness, provider, model, thinking } = config.orchestrator
  return {
    name: 'orchestrator',
    harness,
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(thinking ? { thinking } : {}),
  }
}

/**
 * Find a model's entry in `modelLevels` (catalog thinking levels, keyed by
 * `provider/id`), matching `provider/model`, `model` directly, or a `/<model>`
 * suffix for a bare model name. Returns the matched key and its levels, or
 * null where the model is unset or not in the catalog.
 */
export function catalogModelLevels(
  model: string | undefined,
  provider: string | undefined,
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): { id: string; levels: readonly ThinkingLevel[] } | null {
  if (!model || !modelLevels) return null
  const full = provider && !model.startsWith(`${provider}/`) ? `${provider}/${model}` : model
  if (Object.hasOwn(modelLevels, full)) {
    const levels = modelLevels[full]
    if (levels) return { id: full, levels }
  }
  if (Object.hasOwn(modelLevels, model)) {
    const levels = modelLevels[model]
    if (levels) return { id: model, levels }
  }
  if (!full.includes('/')) {
    const suffix = `/${full}`
    for (const [id, levels] of Object.entries(modelLevels)) {
      if (id.endsWith(suffix)) return { id, levels }
    }
  }
  return null
}

/**
 * The thinking levels a model supports, from its catalog entry where known,
 * else the harness's own declared `harnessLevels`.
 */
export function levelsForModel(
  model: string | undefined,
  provider: string | undefined,
  harnessLevels: readonly ThinkingLevel[],
  modelLevels?: Readonly<Record<string, readonly ThinkingLevel[]>>,
): readonly ThinkingLevel[] {
  return catalogModelLevels(model, provider, modelLevels)?.levels ?? harnessLevels
}
