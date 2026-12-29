import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { KeyReading } from '@tade/core'
import type { StartCredential } from '@tade/harnesses-core'
import { agentDir } from './agent-dir.ts'
import { credentials, keyVariables } from './pi-models.ts'

// What each API key has spent, beside what Tade folds from its own journal.
// Only OpenRouter offers the two figures read here: its key endpoint's usage
// and limit, and its credits endpoint's account balance. The key goes in the
// Authorization header of that request and nowhere else — never in a row, an
// error, a URL or the reading handed back.

const OPENROUTER = 'https://openrouter.ai/api/v1'
const READ_MS = 10_000

export interface ApiKeySpendOptions {
  home?: string
  env?: NodeJS.ProcessEnv
  /** OpenRouter's API root, replaced by a fake server in a test. */
  baseUrl?: string
  fetch?: typeof globalThis.fetch
  timeoutMs?: number
  now?: () => number
}

/** Every key pi can pay with, and OpenRouter's own figures where it has one. */
export async function readApiKeySpend(
  opts: ApiKeySpendOptions = {},
): Promise<readonly KeyReading[]> {
  const home = opts.home ?? homedir()
  const env = opts.env ?? process.env
  const paid = await credentials(home, env)
  const variables = keyVariables(env)
  const rows = Object.entries(paid)
    .filter(([, kind]) => kind === 'api-key' || kind === 'env-key')
    .map(([provider, kind]): KeyReading => {
      const credential: KeyReading['credential'] =
        kind === 'env-key'
          ? {
              kind: 'env-key',
              ...(variables[provider] ? { variable: variables[provider] } : {}),
            }
          : { kind: 'api-key' }
      return {
        provider,
        credential,
        reportedUsd: null,
        creditRemaining: null,
        limit: null,
        limitRemaining: null,
        reportedAt: null,
        problem: null,
      }
    })
    .sort((a, b) => a.provider.localeCompare(b.provider))
  const openrouter = rows.find((one) => one.provider === 'openrouter')
  if (!openrouter) return rows
  const found = await openRouterKey(home, env)
  if (!found) {
    openrouter.problem = 'the saved OpenRouter key could not be read'
    return rows
  }
  Object.assign(openrouter, await openRouterFigures(found.key, opts.baseUrl ?? found.baseUrl, opts))
  return rows
}

/** The key pi would use, in pi's own order: auth.json, a configured endpoint, then the environment. */
async function openRouterKey(
  home: string,
  env: NodeJS.ProcessEnv,
): Promise<{ key: string; baseUrl: string } | null> {
  const dir = agentDir(env, home)
  const auth = await readJson(join(dir, 'auth.json'))
  const saved = record(auth)?.openrouter
  if (record(saved)?.type === 'api_key') {
    const key = record(saved)?.key
    return typeof key === 'string' && key !== '' ? { key, baseUrl: OPENROUTER } : null
  }
  const models = record(await readJson(join(dir, 'models.json')))
  const providers = record(models)?.providers
  const configured = record(record(providers)?.openrouter)
  if (configured) {
    const key = configured.apiKey
    if (typeof key === 'string' && key !== '') {
      return {
        key,
        baseUrl: typeof configured.baseUrl === 'string' ? configured.baseUrl : OPENROUTER,
      }
    }
  }
  const key = env.OPENROUTER_API_KEY
  return key ? { key, baseUrl: OPENROUTER } : null
}

/**
 * The OpenRouter key a one-off call outside the harness may use (a thread's title, `thread-titles`),
 * in pi's own order: a saved key, one pi got by signing in to OpenRouter (an `sk-or-` key OpenRouter
 * issued, unexpired — a key, never a subscription's token), a configured endpoint's, then the
 * environment. Null where there is none. The key is handed to its caller and nowhere else.
 */
export async function openRouterBearer(
  home = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  now = Date.now(),
): Promise<{ key: string; baseUrl: string } | null> {
  const auth = record(record(await readJson(join(agentDir(env, home), 'auth.json')))?.openrouter)
  const access = auth?.access
  const expires = typeof auth?.expires === 'number' ? auth.expires : Number.POSITIVE_INFINITY
  if (
    auth?.type === 'oauth' &&
    typeof access === 'string' &&
    access.startsWith('sk-or-') &&
    expires > now
  ) {
    return { key: access, baseUrl: OPENROUTER }
  }
  return openRouterKey(home, env)
}

/** Check a key already resolved by the request's runtime, never a different saved key. */
export async function openRouterStart(
  key: string,
  modelBase: string | undefined,
  model: string,
  opts: ApiKeySpendOptions = {},
): Promise<StartCredential> {
  // A model configured on another endpoint is not an OpenRouter credential we
  // may send to OpenRouter. Nor do we send a key to a redirect target.
  const base = modelBase?.replace(/\/+$/, '')
  if (base !== OPENROUTER && base !== 'https://openrouter.ai/api')
    return { kind: 'ready', unknownQuota: true }
  const fetch = opts.fetch ?? globalThis.fetch
  const read = (path: string) =>
    endpoint(fetch, OPENROUTER, path, key, `OpenRouter ${path}`, opts.timeoutMs ?? READ_MS)
  const [own, balance] = await Promise.all([read('/key'), read('/credits')])
  if (own.status === 401 || own.status === 403) {
    return { kind: 'blocked', because: 'OpenRouter rejected the selected API credential' }
  }
  const data = dataOf(own.body)
  const left = numberOf(data, 'limit_remaining')
  if (left === 0) return { kind: 'blocked', because: 'the OpenRouter API key limit is exhausted' }
  const credits = dataOf(balance.body)
  const total = numberOf(credits, 'total_credits')
  const used = numberOf(credits, 'total_usage')
  // Free models and free-tier keys need not have a positive paid balance.
  const paidOnly =
    data?.is_free_tier === false && !model.endsWith(':free') && model !== 'openrouter/free'
  if (paidOnly && total !== null && used !== null && total <= used) {
    return { kind: 'blocked', because: 'the OpenRouter credit balance is exhausted' }
  }
  const keyKnown = left !== null || data?.limit === null
  return {
    kind: 'ready',
    // Only a recognised reply from the key endpoint confirms the credential.
    ...(keyKnown ? { apiKey: true } : {}),
    ...(keyKnown && (paidOnly ? total !== null && used !== null : data?.is_free_tier === true)
      ? {}
      : { unknownQuota: true }),
  }
}

/** OpenRouter's key and credits endpoints, each allowed to answer without the other. */
async function openRouterFigures(
  key: string,
  baseUrl: string,
  opts: ApiKeySpendOptions,
): Promise<Omit<KeyReading, 'provider' | 'credential'>> {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis)
  const [keyAnswer, creditsAnswer] = await Promise.all([
    endpoint(doFetch, baseUrl, '/key', key, 'OpenRouter key endpoint', opts.timeoutMs ?? READ_MS),
    endpoint(
      doFetch,
      baseUrl,
      '/credits',
      key,
      'OpenRouter credits endpoint',
      opts.timeoutMs ?? READ_MS,
    ),
  ])
  const keyData = dataOf(keyAnswer.body)
  const credits = dataOf(creditsAnswer.body)
  const reportedUsd = numberOf(keyData, 'usage')
  const limit = numberOf(keyData, 'limit')
  const limitRemaining = numberOf(keyData, 'limit_remaining')
  const totalCredits = numberOf(credits, 'total_credits')
  const totalUsage = numberOf(credits, 'total_usage')
  const creditRemaining =
    totalCredits !== null && totalUsage !== null ? totalCredits - totalUsage : null
  const problems = [keyAnswer.problem, creditsAnswer.problem].filter(
    (one): one is string => one !== null,
  )
  if (
    keyAnswer.problem === null &&
    [reportedUsd, limit, limitRemaining].every((one) => one === null)
  )
    problems.push('OpenRouter key endpoint returned an unknown shape')
  if (creditsAnswer.problem === null && creditRemaining === null)
    problems.push('OpenRouter credits endpoint returned an unknown shape')
  const figures = [reportedUsd, limit, limitRemaining, creditRemaining]
  return {
    reportedUsd,
    creditRemaining,
    limit,
    limitRemaining,
    reportedAt: figures.some((one) => one !== null) ? (opts.now ?? Date.now)() : null,
    problem: problems.length === 0 ? null : problems.join('; '),
  }
}

interface EndpointAnswer {
  body: unknown | null
  problem: string | null
  status?: number
}

async function endpoint(
  doFetch: typeof globalThis.fetch,
  baseUrl: string,
  path: string,
  key: string,
  name: string,
  timeoutMs: number,
): Promise<EndpointAnswer> {
  try {
    const answer = await doFetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      headers: { accept: 'application/json', authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (!answer.ok) {
      return { body: null, problem: `${name} answered ${answer.status}`, status: answer.status }
    }
    try {
      return { body: await answer.json(), problem: null }
    } catch (err) {
      return {
        body: null,
        problem: `${name} returned unreadable JSON: ${errorText(err, key)}`,
      }
    }
  } catch (err) {
    return { body: null, problem: `${name} could not be reached: ${errorText(err, key)}` }
  }
}

/** The caught error's words, with the credential redacted before they reach a row. */
function errorText(err: unknown, key: string): string {
  const said = err instanceof Error ? err.message : String(err)
  return said.replaceAll(key, '[key]').slice(0, 200)
}

/** OpenRouter wraps its answers in `data`; accepting the bare object too costs nothing. */
function dataOf(body: unknown): Record<string, unknown> | null {
  const outer = record(body)
  if (!outer) return null
  return 'data' in outer ? record(outer.data) : outer
}

function numberOf(of: Record<string, unknown> | null, key: string): number | null {
  const value = of?.[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (err) {
    // No sign-in file is ordinary. A malformed one is not: let the slow
    // reader's caller say it and keep the last good reading rather than
    // turning a broken file into no key.
    if (isMissing(err)) return null
    throw err
  }
}

function isMissing(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  )
}
