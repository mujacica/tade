import type { ProviderStreams } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { createModels, createProvider } from '@earendil-works/pi-ai/models'
import { ENDPOINT, endpointAccount } from '@tade/core'
import { AccountList } from './account-list.ts'
import { sentWith } from './endpoint.ts'
import type { DurableLaunch } from './launch.ts'
import type { ModelRef } from './models.ts'

// The one provider an agent on a custom endpoint is given (`endpoint.ts`).
//
// **It reaches that and nothing else.** No other provider is there to fall
// back to, so a model it does not have is said and never moved to somebody
// else's machine.
//
// **Its address, key and headers are read at each request** out of the config
// (`endpointAccount`): none is in a launch file or an environment, and one
// changed or taken away is so from the next request.

/** What a model is taken to hold where its server does not say: what pi takes one in `models.json` at. */
const HOLDS = 128_000
const ANSWERS = 16_384

/** A request that goes where it was sent: followed elsewhere, the person's own headers would go with it. */
const there: typeof fetch = (to, init) => fetch(to, { ...init, redirect: 'error' })

function completions(): ProviderStreams {
  const api = openAICompletionsApi()
  return {
    ...api,
    stream: (model, context, options) => api.stream(model, context, { ...options, fetch: there }),
    streamSimple: (model, context, options) =>
      api.streamSimple(model, context, { ...options, fetch: there }),
  }
}

/** The one provider an agent on an endpoint has. `also` are models asked for that its list may lack. */
export function endpointProvider(
  home: string,
  name: string,
  list: Pick<AccountList, 'now'>,
  also: () => readonly string[] = () => [],
) {
  const model = (id: string, holds?: number) => ({
    id,
    name: id,
    api: 'openai-completions' as const,
    provider: ENDPOINT,
    // Said again with each request, as it is then (`auth`).
    baseUrl: 'https://endpoint.invalid',
    reasoning: false,
    input: ['text' as const],
    // Nobody here knows what it charges: nought, which is no money and never a price.
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: holds ?? HOLDS,
    maxTokens: Math.min(ANSWERS, holds ?? HOLDS),
    // What only OpenAI's own API takes, and others refuse a request for.
    compat: { supportsStore: false, supportsDeveloperRole: false },
  })
  const inner = createProvider({
    id: ENDPOINT,
    name,
    baseUrl: 'https://endpoint.invalid',
    auth: {
      apiKey: {
        name: `${name}'s key`,
        resolve: async () => {
          const access = endpointAccount(home, name)
          return {
            auth: {
              baseUrl: access.endpoint,
              // Never what is sent: the header above it is, or is taken out.
              apiKey: 'unused',
              headers: sentWith(access),
            },
            source: 'config.yaml',
          }
        },
      },
    },
    models: [model('any')],
    api: completions(),
  })
  const all = () => {
    const has = new Map<string, number | undefined>(also().map((id) => [id, undefined]))
    for (const one of list.now().models)
      has.set(one.id.slice(ENDPOINT.length + 1), one.contextWindow)
    return [...has].map(([id, holds]) => model(id, holds))
  }
  return { ...inner, getModels: all, getAllModels: all }
}

/** What an agent or the orchestrator started on an endpoint account reaches, or null for any other. */
export function endpointModels(
  launch: Pick<DurableLaunch, 'account' | 'endpoint' | 'models' | 'model' | 'fallback'>,
  home: string,
) {
  const { account } = launch
  if (!launch.endpoint || !account) return null
  const asked = new Set<string>()
  const also = (one: ModelRef | null) => {
    if (one?.provider === ENDPOINT) asked.add(one.modelId)
  }
  also(launch.model)
  also(launch.fallback)
  const models = createModels()
  models.setProvider(
    endpointProvider(home, account, new AccountList(launch.models, account), () => [...asked]),
  )
  return {
    models,
    /** Have a model there before it is asked for. Throws where it is not this account's. */
    reach(model: ModelRef): void {
      if (model.provider !== ENDPOINT)
        throw new Error(
          `this runs on ${account}, a custom endpoint, and ${model.provider}/${model.modelId} is not one of its models: move it to another account first`,
        )
      also(model)
    },
  }
}
