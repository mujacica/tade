import {
  bareModel,
  ENDPOINT,
  type EndpointAccess,
  endpointAccount,
  endpointHost,
  modelGoneSaid,
  modelUnreadSaid,
} from '@tade/core'
import type { AccountModel, AccountModels } from '@tade/core/account-models'
import type { AccountStatus, ModelFound } from '@tade/harnesses-core'

// An account that is an OpenAI-compatible server of the person's own choosing
// (`core/src/endpoint.ts`): the models it has, asked of it, and a name placed
// among them. What an agent on one sends through is `endpoint-models.ts`,
// apart because it loads pi-ai and the window asks these.
//
// **No error here repeats what a server answered**: an answer can quote what
// it was sent.

const ASK_MS = 20_000

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** How much a model holds, by each name servers say it under; undefined where this one does not. */
function holdsOf(row: Record<string, unknown>): number | undefined {
  for (const key of ['context_length', 'context_window', 'max_model_len', 'max_context_length']) {
    const said = row[key]
    if (typeof said === 'number' && Number.isInteger(said) && said > 0) return said
  }
  return undefined
}

const named = (id: string, holds?: number): AccountModel => ({
  id: `${ENDPOINT}/${id}`,
  provider: ENDPOINT,
  name: id,
  // None says how hard it can be told to think, so nothing asks it to.
  thinkingLevels: ['off'],
  ...(holds === undefined ? {} : { contextWindow: holds }),
})

/** What is sent with a request: the person's headers over the key, and no key where neither says one. */
export function sentWith(access: EndpointAccess): Record<string, string | null> {
  const own = Object.keys(access.headers).some((name) => name.toLowerCase() === 'authorization')
  return {
    // What sends always writes one, and a server with no key may refuse a made-up one.
    ...(own ? {} : { Authorization: access.key === null ? null : `Bearer ${access.key}` }),
    ...access.headers,
  }
}

/**
 * What an endpoint has: what its `/models` lists, or what the person wrote down where they did.
 * Its default marked, where there is one: the one they chose, or the only one. Throws why not.
 */
export async function askEndpoint(
  access: EndpointAccess,
  opts: { fetch?: typeof fetch } = {},
): Promise<AccountModel[]> {
  const models =
    access.models.length > 0
      ? access.models.map((id) => named(id))
      : await listed(access, opts.fetch ?? fetch)
  const only = models.length === 1 ? models[0]?.name : undefined
  const chosen = access.model ?? only
  // A model they chose is there though the server does not list it: many list only some.
  if (access.model !== null && !models.some((one) => one.name === access.model))
    models.unshift(named(access.model))
  return models.map((one) => (one.name === chosen ? { ...one, default: true as const } : one))
}

async function listed(access: EndpointAccess, ask: typeof fetch): Promise<AccountModel[]> {
  const where = endpointHost(access.endpoint)
  const headers = Object.fromEntries(
    Object.entries(sentWith(access)).flatMap(([name, value]) =>
      value === null ? [] : [[name, value]],
    ),
  )
  let answer: Response
  try {
    answer = await ask(`${access.endpoint}/models`, {
      headers,
      // Followed, the headers would go wherever it pointed.
      redirect: 'error',
      signal: AbortSignal.timeout(ASK_MS),
    })
  } catch (err) {
    const late = err instanceof Error && err.name === 'TimeoutError'
    throw new Error(late ? `${where} did not answer in time` : `${where} could not be reached`)
  }
  // Its status alone: a refusal's words can quote what was sent.
  if (!answer.ok)
    throw new Error(
      `${where} answered ${answer.status} when asked for its models${answer.status === 404 ? ': name them on the account, if it does not list them' : ''}`,
    )
  let said: unknown
  try {
    said = await answer.json()
  } catch {
    throw new Error(`${where} did not answer with a list of models`)
  }
  const rows = isObject(said) ? said.data : said
  const models = (Array.isArray(rows) ? rows : []).flatMap((row): AccountModel[] =>
    isObject(row) && typeof row.id === 'string' && row.id.trim() !== ''
      ? [named(row.id, holdsOf(row))]
      : [],
  )
  if (models.length === 0)
    throw new Error(`${where} lists no models: name what it has on the account`)
  return [...new Map(models.map((one) => [one.id, one])).values()]
}

/** What an endpoint account is, as its card says it: where it is, asking it nothing. */
export function endpointStatus(home: string, name: string): AccountStatus {
  try {
    const { endpoint } = endpointAccount(home, name)
    return { signedIn: true, who: endpoint, plan: null, method: ENDPOINT, problem: null }
  } catch (err) {
    return {
      signedIn: false,
      who: null,
      plan: null,
      method: ENDPOINT,
      problem: (err as Error).message,
    }
  }
}

/**
 * A model as somebody names it, on one endpoint's own list; `said` null for what it runs where
 * nobody names one. Nobody read it takes a name at its word.
 */
export function placeEndpoint(list: AccountModels, said: string | null, now: number): ModelFound {
  const ok = (id: string): ModelFound => ({ ok: true, provider: ENDPOINT, id })
  const nameOf = (one: AccountModel) => one.id.slice(ENDPOINT.length + 1)
  const whole = said?.trim() ?? ''
  const name = whole.startsWith(`${ENDPOINT}/`) ? whole.slice(ENDPOINT.length + 1) : whole
  if (name === '' || name === 'default') {
    const own = list.models.find((one) => one.default)
    if (own) return ok(nameOf(own))
    if (list.readAt === null) return { ok: false, reason: modelUnreadSaid(list, 'its default') }
    return {
      ok: false,
      reason: `${list.account} has ${list.models.length} models and none is said to be the one it runs: name one, or say which with \`tade accounts endpoint ${list.account} --model <model>\`. It has ${list.models.map(nameOf).join(', ')}`,
    }
  }
  const has =
    list.models.find((one) => nameOf(one) === name) ??
    list.models.find((one) => bareModel(nameOf(one)) === bareModel(name))
  if (has) return ok(nameOf(has))
  if (list.readAt === null) return ok(name)
  const near = list.models.filter((one) => nameOf(one).toLowerCase().includes(name.toLowerCase()))
  const [one, other] = near
  if (one && !other) return ok(nameOf(one))
  if (other)
    return { ok: false, reason: `"${name}" could be ${near.map(nameOf).join(', ')}: which?` }
  return { ok: false, reason: modelGoneSaid(list, name, now), gone: true }
}
