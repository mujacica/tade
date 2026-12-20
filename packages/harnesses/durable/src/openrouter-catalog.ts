import {
  type AnyModel,
  type Api,
  isModelType,
  type Model,
  type Provider,
  type ThinkingLevelMap,
} from '@earendil-works/pi-ai'
import {
  openrouterProvider,
  personalizeOpenRouterCatalog,
} from '@earendil-works/pi-ai/providers/openrouter'
import { openRouterCost } from '@earendil-works/pi-ai/providers/openrouter-api'
import { THINKING_LEVELS } from '@tade/core'
import { z } from 'zod'

const BASE_URL = 'https://openrouter.ai/api/v1'
const limit = z.number().int().positive().nullish().catch(undefined)
const rate = z.string().optional().catch(undefined)
const rates = z.object({
  prompt: rate,
  completion: rate,
  input_cache_read: rate,
  input_cache_write: rate,
})
const pricing = rates.extend({
  overrides: z
    .array(
      rates.extend({
        min_prompt_tokens: z.number().optional(),
        utc_start: z.number().optional(),
        utc_end: z.number().optional(),
        utc_days: z.array(z.string()).optional(),
      }),
    )
    .optional()
    .catch(undefined),
})
const row = z.object({
  id: z.string().min(1),
  name: z.string().optional().catch(undefined),
  supported_parameters: z.array(z.string()),
  reasoning: z
    .object({ supported_efforts: z.array(z.string()).optional().catch(undefined) })
    .optional()
    .catch(undefined),
  architecture: z
    .object({ input_modalities: z.array(z.string()) })
    .optional()
    .catch(undefined),
  pricing: pricing.optional().catch(undefined),
  context_length: limit,
  top_provider: z
    .object({ context_length: limit, max_completion_tokens: limit })
    .optional()
    .catch(undefined),
})

/** Map OpenRouter's `reasoning.supported_efforts` to Pi's `ThinkingLevelMap`. */
function effortMap(efforts: readonly string[] | undefined): ThinkingLevelMap | undefined {
  if (!efforts || efforts.length === 0) return undefined
  const set = new Set(efforts.map((one) => one.toLowerCase()))
  const map: ThinkingLevelMap = {}
  for (const level of THINKING_LEVELS) {
    if (level === 'off') {
      map.off = set.has('none') ? 'none' : set.has('off') ? 'off' : null
    } else {
      map[level] = set.has(level) ? level : null
    }
  }
  return map
}

/** Read chat models from the live source. The rest of Pi's OpenRouter provider is unchanged. */
export function liveOpenRouter(restored: () => void, baseUrl = BASE_URL): Provider {
  const base = openrouterProvider()
  const builtins = base.getAllModels?.() ?? base.getModels()
  return {
    ...base,
    async refreshModels(context) {
      if (!context.allowNetwork) {
        restored()
        return
      }
      // Public catalog: never send credentials. In Pi's refresh, /models/user then takes an
      // intersection against Pi's snapshot. That missed both Ember (not in /user) and Glimmer
      // (not in the snapshot). Keep the public list; /user may add limits and rates, not veto it.
      const response = await fetch(`${baseUrl}/models`, { signal: context.signal })
      if (!response.ok) throw new Error(`OpenRouter model list request failed: ${response.status}`)
      const payload = z.object({ data: z.array(z.unknown()) }).parse(await response.json())
      const known = new Map<string, Model<Api>>()
      const other = new Map<string, AnyModel>()
      for (const model of [...builtins, ...(context.stored?.models ?? [])]) {
        if (isModelType(model, 'chat')) known.set(model.id, model)
        else other.set(`${model.type}/${model.id}`, model)
      }
      const live = new Map<string, AnyModel>()
      for (const raw of payload.data) {
        const parsed = row.safeParse(raw)
        if (!parsed.success || !parsed.data.supported_parameters.includes('tools')) continue
        const entry = parsed.data
        const previous = known.get(entry.id)
        const contextWindow =
          entry.top_provider?.context_length ??
          entry.context_length ??
          previous?.contextWindow ??
          4096
        const thinkingLevelMap =
          effortMap(entry.reasoning?.supported_efforts) ?? previous?.thinkingLevelMap
        live.set(entry.id, {
          ...previous,
          id: entry.id,
          name: entry.name ?? entry.id,
          type: 'chat',
          api: previous?.api ?? 'openai-completions',
          provider: 'openrouter',
          baseUrl: BASE_URL,
          reasoning:
            (entry.reasoning?.supported_efforts?.length ?? 0) > 0 ||
            entry.supported_parameters.some(
              (name) =>
                name === 'reasoning' || name === 'reasoning_effort' || name === 'include_reasoning',
            ),
          ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
          input: entry.architecture?.input_modalities.includes('image')
            ? ['text', 'image']
            : ['text'],
          cost: entry.pricing
            ? openRouterCost(entry.pricing)
            : (previous?.cost ?? openRouterCost(undefined)),
          contextWindow,
          maxTokens:
            entry.top_provider?.max_completion_tokens ??
            previous?.maxTokens ??
            Math.min(4096, contextWindow),
        })
      }
      if (live.size === 0) throw new Error('OpenRouter returned no models with tool support')
      for (const model of await personalizeOpenRouterCatalog([...live.values()], context)) {
        live.set(model.id, model)
      }
      await context.publish({
        persist: { models: [...live.values(), ...other.values()], checkedAt: Date.now() },
      })
    },
  }
}
