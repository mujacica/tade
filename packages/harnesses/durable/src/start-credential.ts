import { fileURLToPath } from 'node:url'
import { createModels } from '@earendil-works/pi-ai/models'
import { lastingNode, runProgram } from '@tade/core'
import type { StartCredential } from '@tade/harnesses-core'
import { createClaudeCodeProvider } from '../vendor/pi-claude-code/provider.ts'
import { openRouterStart } from './api-key-spend.ts'
import { CLAUDE_CODE, type ModelRef } from './models.ts'

/** Ask off the window thread, as catalog refresh does: importing pi can be slow. */
export async function askStartCredential(
  model: ModelRef,
  authPath: string | undefined,
  env: NodeJS.ProcessEnv,
  claudeEnv: Record<string, string>,
  cwd: string,
): Promise<StartCredential> {
  if (model.provider === CLAUDE_CODE) return startCredential(model, authPath, claudeEnv)
  const ran = await runProgram(
    lastingNode(),
    [fileURLToPath(new URL('./start-credential-probe.ts', import.meta.url))],
    {
      env,
      cwd,
      input: JSON.stringify({ model, authPath }),
      timeoutMs: 20_000,
      maxBuffer: 4096,
    },
  )
  if (ran.code === 0) {
    try {
      return JSON.parse(ran.stdout) as StartCredential
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
    }
  }
  return unknown(model.provider, ran.timedOut)
}

/** The launch runtime's credential lookup, restricted to the provider being started. */
export async function startCredential(
  model: ModelRef,
  authPath: string | undefined,
  claudeEnv: Record<string, string>,
): Promise<StartCredential> {
  const { provider, modelId } = model
  const signal = AbortSignal.timeout(10_000)
  try {
    if (provider === CLAUDE_CODE) {
      const models = createModels()
      models.setProvider(createClaudeCodeProvider(claudeEnv) as never)
      const auth = await models.checkAuth(provider, { signal })
      if (!auth) return missing(provider)
      // Durable's account-indexed plan readings are Claude Code's only.
      return auth.type === 'oauth'
        ? { kind: 'account-plan' }
        : { kind: 'ready', unknownQuota: true }
    }
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
    const runtime = await ModelRuntime.create({ authPath, refreshOnCreate: false, signal })
    const auth = await runtime.checkAuth(provider, { signal })
    if (!auth) return missing(provider)
    if (provider === 'openrouter' && auth.type === 'api_key' && !process.env.PI_OFFLINE) {
      const { reread } = await import('./catalog.ts')
      await reread(runtime, model)
      const chosen = runtime.getModel(provider, modelId)
      if (!chosen) return { kind: 'ready', unknownQuota: true }
      const key = (await runtime.getAuth(chosen, { signal }))?.auth.apiKey
      if (!key) return missing(provider)
      return await openRouterStart(key, chosen.baseUrl, modelId)
    }
    return { kind: 'ready', unknownQuota: true }
  } catch (err) {
    // Provider errors can contain credentials or their paths. No raw error goes to the queue.
    return unknown(
      provider,
      signal.aborted || (err instanceof Error && err.name === 'TimeoutError'),
    )
  }
}

const unknown = (provider: string, timedOut = false): StartCredential => ({
  kind: 'blocked',
  because: `could not verify the credential for ${provider}${timedOut ? ' before the check timed out' : ''}`,
})

const missing = (provider: string): StartCredential => ({
  kind: 'blocked',
  because: `${provider} has no credential for the selected route`,
})
