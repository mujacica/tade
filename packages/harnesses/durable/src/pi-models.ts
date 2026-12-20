import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { THINKING_LEVELS, type ThinkingLevel } from '@tade/core'
import type { ModelPrice } from '@tade/harnesses-core'
import { agentDir } from './agent-dir.ts'

// Which models this machine can actually reach, as pi keeps them: pi-ai's catalog and sign-ins
// (`~/.pi/agent`), which a durable agent signs in with for every provider but Claude Code.
//
// The harness keeps a catalog of what each provider offers and a record of
// which providers you are logged in to. Reading them means the model question
// can be a list you pick from rather than a name you have to remember exactly
// — and a name typed from memory is the sort of thing that fails later, in a
// lane, as an error nobody connects back to a typo in setup.
//
// Both files are the harness's and may change shape. Anything unfamiliar means
// an empty list, which falls back to typing a name: worse, and never broken.

export interface AvailableModel {
  /** What to put in the config: `provider/id`. */
  id: string
  provider: string
  /** The human name, where the catalog gives one. */
  name: string
  /** What it costs, in US dollars per million tokens, where the catalog says. */
  price?: ModelPrice
  /** How many tokens it can hold, where the catalog says. */
  contextWindow?: number
  /** Thinking levels this model supports, least to most, from its catalog entry. */
  thinkingLevels?: readonly ThinkingLevel[]
}

/**
 * The thinking levels a catalog entry supports, least to most, matching pi-ai's
 * `getSupportedThinkingLevels`: non-reasoning models support only `off`; for
 * reasoning models a `null` entry in `thinkingLevelMap` marks a level
 * unsupported, and `xhigh` / `max` require an explicit non-null entry.
 * Returns `undefined` when the entry does not declare `reasoning` at all.
 */
export function supportedThinkingLevels(model: {
  reasoning?: unknown
  thinkingLevelMap?: unknown
}): ThinkingLevel[] | undefined {
  if (typeof model.reasoning !== 'boolean') return undefined
  if (!model.reasoning) return ['off']
  const map =
    model.thinkingLevelMap && typeof model.thinkingLevelMap === 'object'
      ? (model.thinkingLevelMap as Partial<Record<ThinkingLevel, string | null | undefined>>)
      : undefined
  return THINKING_LEVELS.filter((level) => {
    const mapped = map?.[level]
    if (mapped === null) return false
    if (level === 'xhigh' || level === 'max') return mapped !== undefined
    return true
  })
}

export type { ModelPrice }

// Each reader takes the environment pi is launched with, because that is what
// says where pi's agent directory is (`agentDir`).

/** Every model the harness knows about, newest catalogs first. */
export async function availableModels(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<AvailableModel[]> {
  const dir = agentDir(env, home)
  const [store, configured] = await Promise.all([
    readJson(join(dir, 'models-store.json')),
    endpoints(dir),
  ])
  const providers: Record<string, unknown> = {
    ...(store && typeof store === 'object' ? (store as Record<string, unknown>) : {}),
  }
  // An endpoint somebody wrote into models.json adds to its provider's list,
  // and replaces a model of the same id, as pi itself reads it.
  for (const [provider, value] of Object.entries(configured)) {
    const listed = (providers[provider] as { models?: unknown } | undefined)?.models
    const ids = new Set(value.models.map((model) => (model as { id?: unknown })?.id))
    const kept = Array.isArray(listed)
      ? listed.filter((model) => !ids.has((model as { id?: unknown })?.id))
      : []
    providers[provider] = { models: [...kept, ...value.models] }
  }
  const out: AvailableModel[] = []
  for (const [provider, value] of Object.entries(providers)) {
    const models = (value as { models?: unknown })?.models
    if (!Array.isArray(models)) continue
    for (const model of models) {
      const id = (model as { id?: unknown })?.id
      if (typeof id !== 'string' || id === '') continue
      const { name, cost, contextWindow, reasoning, thinkingLevelMap } = model as {
        name?: unknown
        cost?: Record<string, unknown>
        contextWindow?: unknown
        reasoning?: unknown
        thinkingLevelMap?: unknown
      }
      const price = priceOf(cost)
      const thinkingLevels = supportedThinkingLevels({ reasoning, thinkingLevelMap })
      out.push({
        id: `${provider}/${id}`,
        provider,
        name: typeof name === 'string' ? name : id,
        ...(price ? { price } : {}),
        ...(typeof contextWindow === 'number' && contextWindow > 0 ? { contextWindow } : {}),
        ...(thinkingLevels ? { thinkingLevels } : {}),
      })
    }
  }
  return out
}

/**
 * The endpoints written into pi's own `models.json` (pi's "configure a
 * compatible endpoint"): Ollama, LM Studio, vLLM, a proxy — what setup offers
 * as "a local model". Each provider's models, and whether it names an `apiKey`,
 * which pi takes as that provider's credential (a dummy one included: pi's
 * documentation says the dummy key is what makes the model available). Empty
 * where there is no file or it is not that shape.
 */
async function endpoints(
  dir: string,
): Promise<Record<string, { models: unknown[]; keyed: boolean }>> {
  const raw = await readJson(join(dir, 'models.json'))
  const providers = (raw as { providers?: unknown } | null)?.providers
  if (!providers || typeof providers !== 'object') return {}
  const out: Record<string, { models: unknown[]; keyed: boolean }> = {}
  for (const [provider, value] of Object.entries(providers as Record<string, unknown>)) {
    const { models, apiKey } = (value ?? {}) as { models?: unknown; apiKey?: unknown }
    out[provider] = {
      models: Array.isArray(models) ? models : [],
      keyed: typeof apiKey === 'string' && apiKey !== '',
    }
  }
  return out
}

/** The providers models.json gives a key to, which pi then counts as credentials. */
async function keyedEndpoints(dir: string): Promise<string[]> {
  return Object.entries(await endpoints(dir))
    .filter(([, value]) => value.keyed)
    .map(([provider]) => provider)
}

/** A catalog's prices, when every one of them is a number; nothing when any is not. */
function priceOf(cost: Record<string, unknown> | undefined): ModelPrice | null {
  if (!cost || typeof cost !== 'object') return null
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
  const input = number(cost.input)
  const output = number(cost.output)
  const cacheRead = number(cost.cacheRead) ?? 0
  const cacheWrite = number(cost.cacheWrite) ?? 0
  return input === null || output === null ? null : { input, output, cacheRead, cacheWrite }
}

/** The providers with credentials on this machine. */
export async function loggedInProviders(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const dir = agentDir(env, home)
  const raw = await readJson(join(dir, 'auth.json'))
  const stored = raw && typeof raw === 'object' ? Object.keys(raw as Record<string, unknown>) : []
  return [...new Set([...stored, ...(await keyedEndpoints(dir))])]
}

/**
 * How a provider is paid for, as far as anyone can tell from here: signed in
 * through the provider (a subscription, usually), an API key the harness keeps,
 * or a key in the environment. The difference is what a bill looks like, which
 * is why the window says it next to the model.
 */
export type CredentialKind = 'signed-in' | 'api-key' | 'env-key'

/** Where the harness looks in the environment for each provider's key. */
const ENV_KEYS: Readonly<Record<string, readonly string[]>> = {
  anthropic: ['ANTHROPIC_OAUTH_TOKEN', 'ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  google: ['GEMINI_API_KEY'],
  'google-vertex': ['GOOGLE_CLOUD_API_KEY'],
  azure: ['AZURE_OPENAI_API_KEY'],
  'github-copilot': ['COPILOT_GITHUB_TOKEN'],
  openrouter: ['OPENROUTER_API_KEY'],
  'vercel-ai-gateway': ['AI_GATEWAY_API_KEY'],
  groq: ['GROQ_API_KEY'],
  cerebras: ['CEREBRAS_API_KEY'],
  xai: ['XAI_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
  fireworks: ['FIREWORKS_API_KEY'],
  together: ['TOGETHER_API_KEY'],
  huggingface: ['HF_TOKEN'],
  zai: ['ZAI_API_KEY'],
  moonshotai: ['MOONSHOT_API_KEY'],
  minimax: ['MINIMAX_API_KEY'],
  nvidia: ['NVIDIA_API_KEY'],
}

/** Every environment variable pi reads a provider's key from: what a machine's inventory names. */
export const PROVIDER_ENV_KEYS: readonly string[] = [...new Set(Object.values(ENV_KEYS).flat())]

/**
 * The variable each provider's environment key is read from, where one is set:
 * its name, never its value, so a page can say which key pays.
 */
export function keyVariables(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [provider, keys] of Object.entries(ENV_KEYS)) {
    const set = keys.find((key) => (env[key] ?? '') !== '')
    if (set) out[provider] = set
  }
  return out
}

/**
 * Each provider with credentials, and what kind. What the harness stored wins
 * over the environment, because that is the order the harness itself asks in.
 */
export async function credentials(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<Record<string, CredentialKind>> {
  const out: Record<string, CredentialKind> = {}
  for (const [provider, keys] of Object.entries(ENV_KEYS)) {
    if (keys.some((key) => (env[key] ?? '') !== '')) out[provider] = 'env-key'
  }
  for (const provider of await keyedEndpoints(agentDir(env, home))) out[provider] = 'api-key'
  const raw = await readJson(join(agentDir(env, home), 'auth.json'))
  if (raw && typeof raw === 'object') {
    for (const [provider, value] of Object.entries(raw as Record<string, unknown>)) {
      const type = (value as { type?: unknown })?.type
      out[provider] = type === 'api_key' ? 'api-key' : 'signed-in'
    }
  }
  return out
}

/**
 * Models you can use right now, which is what the question is really asking:
 * a catalog entry for a provider you have no credentials for is a name that
 * will fail the first time an agent tries to use it.
 */
export async function usableModels(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<AvailableModel[]> {
  const [models, providers] = await Promise.all([
    availableModels(home, env),
    loggedInProviders(home, env),
  ])
  if (providers.length === 0) return models
  const usable = models.filter((model) => providers.includes(model.provider))
  return usable.length > 0 ? usable : models
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}
