import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { RefreshAsk } from './catalog.ts'
import { liveOpenRouter } from './openrouter-catalog.ts'

// pi's own catalog refresh, run in a process of its own (`catalog.ts`):
//
//   node catalog-refresh.ts <ask as JSON>
//
// pi-coding-agent is what carries the refresh, and importing it is what the window must never do
// on its one thread (it took 50 s on a loaded machine). pi writes `models-store.json` itself,
// under its own lock, so a lane reading it while this runs reads the old catalog or the new one.
// Answers one line on stdout: `{ "errors": { "<provider>": "<why>" } }`.

const ask = JSON.parse(process.argv[2] ?? '{}') as RefreshAsk
const runtime = await ModelRuntime.create({
  authPath: ask.auth,
  modelsPath: ask.models,
  allowModelNetwork: false,
  refreshOnCreate: false,
  ...(ask.catalogBaseUrl ? { catalogBaseUrl: ask.catalogBaseUrl } : {}),
})
const signal = AbortSignal.timeout(ask.withinMs)
if (ask.providers.includes('openrouter')) {
  // Registration starts a cache-only refresh. Wait for its OpenRouter hook before asking for
  // the network: Pi cancels a provider's previous refresh when the next one starts.
  await new Promise<void>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    runtime.registerNativeProvider(liveOpenRouter(resolve, ask.openRouterBaseUrl))
  })
}
const result = await runtime.refresh({
  providers: ask.providers,
  allowNetwork: true,
  force: ask.force,
  signal,
})
const errors: Record<string, string> = {}
for (const [provider, error] of result.errors) errors[provider] = error.message
if (result.aborted) {
  for (const provider of ask.providers) errors[provider] ??= 'the refresh ran out of time'
}
process.stdout.write(`${JSON.stringify({ errors })}\n`)
process.exit(0)
