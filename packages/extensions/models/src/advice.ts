import type { Config, ThinkingLevel } from '@tade/core'
import { resolveRoute } from '@tade/core/routes'
import { type CatalogModel, modelSlug } from './catalog.ts'

export const PLACES = ['small', 'medium', 'large', 'orchestrator', 'fallback'] as const
export type Place = (typeof PLACES)[number]
export { BETTER_MODEL } from '@tade/core/model-suggestions'
export const SUGGEST = 'models_suggest'
export const LABEL: Readonly<Record<Place, string>> = {
  small: 'Small tasks',
  medium: 'Medium tasks',
  large: 'Large tasks',
  orchestrator: 'Orchestrator',
  fallback: 'Default agent fallback',
}

interface Target {
  place: Place
  path: string
  current: string | null
  thinking: ThinkingLevel | undefined
  /** A fallback to the same model, even through another route, is not useful. */
  primary?: string | null
}

export type Routing = Pick<Config, 'workers' | 'projects' | 'groups' | 'orchestrator'>

/** Rechecked on a press: a different default route or thinking level is a different choice. */
export const targetStamp = (target: Target): string =>
  JSON.stringify([target.path, target.current, target.thinking ?? null, target.primary ?? null])

export function targetsOf(config: Routing): Target[] {
  const fallback = resolveRoute(config)
  return PLACES.map((place) => {
    if (place === 'orchestrator')
      return {
        place,
        path: 'orchestrator.model',
        current: modelOf(config.orchestrator),
        thinking: config.orchestrator.thinking,
      }
    if (place === 'fallback')
      return {
        place,
        path: `workers.routes.${fallback.name}.fallback`,
        current: fallback.fallback ?? null,
        thinking: fallback.thinking,
        primary: modelOf(fallback),
      }
    // Global coding route: a project's own route or source override can still win.
    const query = { size: place, role: 'act' } as const
    const route = resolveRoute(config, query)
    // A size can name a route rather than a model. Apply the same resolution with
    // a qualified model in its place: a different base route may supply the effort.
    const next = resolveRoute(
      {
        ...config,
        workers: {
          ...config.workers,
          sizes: {
            ...config.workers.sizes,
            [place]: { ...config.workers.sizes[place], model: 'openrouter/vendor/model' },
          },
        },
      },
      query,
    )
    return {
      place,
      path: `workers.sizes.${place}.model`,
      current: modelOf(route),
      thinking: next.thinking,
    }
  })
}

function modelOf({
  model,
  provider,
}: {
  model?: string | undefined
  provider?: string | undefined
}): string | null {
  if (!model) return null
  return !provider || model.startsWith(`${provider}/`) ? model : `${provider}/${model}`
}

/** Estimated USD for a cache-heavy task, not a bill or a subscription saving.
 * Each unit: 6k fresh input, 4k cache writes, 490k cache reads, 5k output (incl. thinking).
 * Larger jobs repeat the mix. Uses base token rates, not per-request tiers or tool fees. */
const UNITS: Record<Place, number> = {
  small: 1,
  medium: 4,
  large: 20,
  orchestrator: 8,
  fallback: 8,
}
const PRICE_WEIGHT: Record<Place, number> = {
  small: 40,
  medium: 10,
  large: 1.5,
  orchestrator: 2,
  fallback: 4,
}
const REASON: Record<Place, string> = {
  small: 'Cost weighs most for scoped edits.',
  medium: 'Balances coding strength and cost.',
  large: 'Favors coding strength on broad work.',
  orchestrator: 'Favors general intelligence and coding.',
  fallback: 'Favors coding strength, with a cost penalty.',
}

export interface Candidate {
  /** `provider/id` as the harness writes it. */
  model: string
  coding: number
  intelligence: number | null
  index: number
  usd: number
  score: number
  reason: string
}

export interface Advice extends Target {
  baseline: Candidate | null
  suggestions: Candidate[]
}

function figures(model: CatalogModel, place: Place): Candidate | null {
  const { coding, intelligence, pricing } = model
  if (!pricing || coding === null || (place === 'orchestrator' && intelligence === null))
    return null
  const index =
    place === 'orchestrator' && intelligence !== null ? (coding + 2 * intelligence) / 3 : coding
  // Round the estimate to a microdollar, so equal listed prices do not compare differently
  // from arithmetic noise. Cost has diminishing weight as the price goes up.
  const usd =
    Math.round(
      UNITS[place] *
        (6_000 * pricing.input +
          4_000 * pricing.write +
          490_000 * pricing.read +
          5_000 * pricing.output) *
        1e6,
    ) / 1e6
  return {
    model: `openrouter/${model.id}`,
    coding,
    intelligence,
    index,
    usd,
    score: index - PRICE_WEIGHT[place] * Math.log2(1 + usd),
    reason:
      place === 'orchestrator' ? `Coding ${coding} · intelligence ${intelligence}.` : REASON[place],
  }
}

function qualified(model: string): string {
  return model
    .replace(/^openrouter\//, '')
    .replace(/^claude-code\//, 'anthropic/')
    .replace(/^openai-codex\//, 'openai/')
}

/** Exact catalog model (including native-provider spellings), or one unambiguous bare name. */
function catalogMatch(
  models: readonly CatalogModel[],
  model: string | null,
): CatalogModel | undefined {
  if (!model) return undefined
  const id = qualified(model)
  if (id.includes('/')) return models.find((one) => one.id === id)
  const matches = models.filter((one) => one.id.endsWith(`/${id}`))
  return matches.length === 1 ? matches[0] : undefined
}

function fits(model: CatalogModel, target: Target): boolean {
  if (
    model.id.includes(':') ||
    !model.chat ||
    !model.parameters.includes('tools') ||
    !model.modalities.includes('image')
  )
    return false
  const effort = target.thinking
  if (effort === 'off') return true
  const controls =
    model.parameters.includes('reasoning') || model.parameters.includes('reasoning_effort')
  if (effort !== undefined) return controls && model.efforts.includes(effort)
  return (
    target.place === 'small' ||
    target.place === 'medium' ||
    (controls && model.efforts.some((one) => one !== 'none' && one !== 'off'))
  )
}

/** The one ranking for the screen, tool and watch. No network, time or settings writes. */
export function adviceOf(models: readonly CatalogModel[], config: Routing): Advice[] {
  return targetsOf(config).map((target) => {
    const current = catalogMatch(models, target.current)
    const primary = catalogMatch(models, target.primary ?? null)
    const baseline = current ? figures(current, target.place) : null
    return {
      ...target,
      baseline,
      suggestions: models
        .flatMap((model) => {
          if (model === current || model === primary || !fits(model, target)) return []
          const candidate = figures(model, target.place)
          return candidate ? [{ ...candidate, reason: compared(candidate, baseline) }] : []
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.index - a.index ||
            a.usd - b.usd ||
            a.model.localeCompare(b.model),
        ),
    }
  })
}

function compared(candidate: Candidate, baseline: Candidate | null): string {
  if (!baseline) return candidate.reason
  const delta = Number((candidate.index - baseline.index).toFixed(2))
  const performance =
    delta === 0 ? 'Same index' : `${Math.abs(delta)} ${delta > 0 ? 'higher' : 'lower'} index`
  const cost =
    candidate.usd === baseline.usd
      ? 'same API cost'
      : candidate.usd < baseline.usd
        ? 'lower API cost'
        : 'higher API cost'
  return `${performance}, ${cost} than current.`
}

export const DEFAULT_GAIN = 3
export const DEFAULT_COST_RATIO = 0.5

export function marginsOf(settings: Readonly<Record<string, unknown>>) {
  const { index_gain, cost_ratio, places } = settings
  if (
    index_gain !== undefined &&
    (typeof index_gain !== 'number' || !Number.isFinite(index_gain) || index_gain <= 0)
  )
    throw new Error('Model Advisor index_gain must be a positive number of index points.')
  if (
    cost_ratio !== undefined &&
    (typeof cost_ratio !== 'number' ||
      !Number.isFinite(cost_ratio) ||
      cost_ratio <= 0 ||
      cost_ratio > 1)
  )
    throw new Error('Model Advisor cost_ratio must be greater than 0 and no more than 1.')
  if (places !== undefined && (!Array.isArray(places) || places.some((it) => !isPlace(it))))
    throw new Error(`Model Advisor places must be a list of ${PLACES.join(', ')}.`)
  return {
    gain: index_gain ?? DEFAULT_GAIN,
    ratio: cost_ratio ?? DEFAULT_COST_RATIO,
    places: new Set<Place>(places ?? PLACES),
  }
}

/** First ranked *qualifying* candidate, not merely a cheap model with a higher weighted score. */
export function betterThan(
  advice: Advice,
  margins: ReturnType<typeof marginsOf>,
): Candidate | undefined {
  const from = advice.baseline
  if (!from || !margins.places.has(advice.place)) return undefined
  return advice.suggestions.find(
    (to) =>
      to.score > from.score &&
      ((to.index - from.index >= margins.gain && to.usd <= from.usd) ||
        (to.index >= from.index && to.usd < from.usd * margins.ratio)),
  )
}

export const priceSaid = (usd: number) =>
  usd > 0 && usd < 0.0001 ? '<$0.0001/task' : `$${usd.toFixed(usd > 0 && usd < 0.1 ? 4 : 2)}/task`
export const indexSaid = (one: Candidate) => `${Number(one.index.toFixed(2))} index`
export const isPlace = (one: unknown): one is Place => PLACES.some((place) => one === place)
export const isOpenRouterModel = (id: unknown): id is string =>
  typeof id === 'string' &&
  id.startsWith('openrouter/') &&
  modelSlug(id.slice('openrouter/'.length))
