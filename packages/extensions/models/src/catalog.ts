import { Unreachable } from '@tade/extensions-core'

export const OPENROUTER_MODELS = 'https://openrouter.ai/api/v1/models'

export interface CatalogModel {
  id: string
  coding: number | null
  intelligence: number | null
  modalities: string[]
  parameters: string[]
  efforts: string[]
  chat: boolean
  pricing: { input: number; output: number; read: number; write: number } | null
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []

function rate(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value)) return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null
}

function index(value: unknown): number | null {
  return typeof value === 'number' && value >= 0 && value <= 100 ? value : null
}

// Only structured facts enter the ranking, never a model's marketing copy or links. An id is data,
// but also a value the person might write to a model setting: take only the catalog's slug shape.
export function modelSlug(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[a-z0-9][a-z0-9_.-]{0,63}\/[a-z0-9][a-z0-9_.-]{0,127}(?::[a-z0-9-]{1,24})?$/i.test(id)
  )
}

function modelOf(row: unknown): CatalogModel | null {
  const m = record(row)
  if (!modelSlug(m.id)) return null
  const aa = record(record(m.benchmarks).artificial_analysis)
  const price = record(m.pricing)
  const input = rate(price.prompt)
  const output = rate(price.completion)
  const read = rate(price.input_cache_read)
  const write = rate(price.input_cache_write)
  // Absent cache prices get the prompt rate, not a free cache. A quoted but invalid
  // rate (e.g. the 'auto' router's -1) is not a price we can compare.
  const pricing =
    input !== null &&
    output !== null &&
    (price.input_cache_read == null || read !== null) &&
    (price.input_cache_write == null || write !== null)
      ? { input, output, read: read ?? input, write: write ?? input }
      : null
  return {
    id: m.id,
    coding: index(aa.coding_agent_index),
    intelligence: index(aa.intelligence_index),
    modalities: strings(record(m.architecture).input_modalities),
    parameters: strings(m.supported_parameters),
    efforts: strings(record(m.reasoning).supported_efforts),
    chat:
      !m.id.endsWith(':batch') &&
      (m.endpoints == null || strings(m.endpoints).includes('/api/v1/chat/completions')),
    pricing,
  }
}

export function catalogOf(response: unknown): CatalogModel[] {
  const data = record(response).data
  const models = new Map<string, CatalogModel>()
  if (Array.isArray(data)) {
    for (const row of data) {
      const model = modelOf(row)
      if (model && !models.has(model.id)) models.set(model.id, model)
    }
  }
  if (![...models.values()].some((m) => m.coding !== null))
    throw new Error('OpenRouter’s model catalog did not include coding-agent benchmarks.')
  return [...models.values()]
}

/** Bound the public reply before parsing it, not just the list we keep afterwards. */
const MAX_BYTES = 8 * 1024 * 1024

export async function fetchCatalog(fetch: typeof globalThis.fetch): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(OPENROUTER_MODELS, {
      signal: AbortSignal.timeout(8_000),
      redirect: 'error',
      headers: { accept: 'application/json' },
    })
  } catch {
    throw new Unreachable('openrouter.ai', 'OpenRouter’s public model catalog did not answer.')
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Object.assign(new Error(`OpenRouter’s model catalog returned HTTP ${response.status}.`), {
      status: response.status,
    })
  }
  const stream = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  for (;;) {
    const { value, done } = await stream.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await stream.cancel()
      throw new Error('OpenRouter’s model catalog was larger than 8 MiB.')
    }
    text += decoder.decode(value, { stream: true })
  }
  try {
    return JSON.parse(text + decoder.decode()) as unknown
  } catch {
    throw new Error('OpenRouter’s model catalog was not JSON.')
  }
}
