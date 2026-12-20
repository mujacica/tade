import type { TadeEvent } from '@tade/core/events'
import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { Integration } from '@tade/integrations-core'
import { integrationEnv, integrationSettings } from './integration-keys.ts'
import { INTEGRATIONS, type Reach } from './integrations.ts'

// An integration's keys changed on the desk, by the CLI or by the owner's Tade:
// that integration is made again and held in place of the one it had, with
// nothing started again (`server-setup-simple.md` §3). Which config paths are
// whose is said once here, out of the same constants `integration-keys.ts`
// reads them by, so a key the server reads at start is a key it reads again.
//
// The journal's `config_changed` is what moves it, whichever door wrote the
// key: Setup's write (`setup.ts`'s `keep`) and the held Tade's one write path
// both say one. The config is read again at that moment, the environment
// winning as it does at start (`integrationEnv`).

/** The config paths each integration is made from, by its name. */
export const INTEGRATION_PATHS: Readonly<Record<string, readonly string[]>> = {
  slack: [
    `extensions.intake.${SLACK_TOKENS.bot.key}`,
    `extensions.intake.${SLACK_TOKENS.app.key}`,
    'extensions.intake.slack.reactions',
  ],
  linear: (['clientId', 'clientSecret', 'token'] as const).map(
    (one) => `extensions.intake.${LINEAR_AGENT[one].key}`,
  ),
  jira: (['site', 'email', 'account', 'token'] as const).map(
    (one) => `extensions.intake.${JIRA_ACCOUNT[one].key}`,
  ),
}

/** Which integrations a changed config path is read by: none for a path none of them reads. */
export function integrationsAt(path: string): string[] {
  return Object.entries(INTEGRATION_PATHS)
    .filter(([, paths]) => paths.some((one) => path === one || path.startsWith(`${one}.`)))
    .map(([name]) => name)
}

/** What holds the integrations: the server's surfaces layer (`Surfaces.replace`). */
export interface Holder {
  replace(name: string, integration: Integration | null): Promise<void>
}

export interface LiveOptions {
  configPath: string
  env: Readonly<Record<string, string | undefined>>
  holder: Holder
  /** Every `config_changed` written from now on; answers the way to stop. */
  subscribe(listener: (event: TadeEvent) => void): () => void
  /** What happened, in words: made again, taken away, or why not. */
  said(text: string): void
  reach?: Reach
}

/**
 * Follow the journal's `config_changed` and make each integration whose keys
 * moved again, one at a time in the order they moved. Answers the way to stop.
 */
export function followIntegrationKeys(opts: LiveOptions): () => void {
  let chain: Promise<void> = Promise.resolve()
  const stop = opts.subscribe((event) => {
    if (event.type !== 'config_changed') return
    const path = (event.detail as { path?: unknown } | undefined)?.path
    if (typeof path !== 'string') return
    for (const name of integrationsAt(path))
      chain = chain
        .then(() => remake(name, opts))
        .catch((cause: unknown) => opts.said(`${name}: ${String(cause)}`))
  })
  return stop
}

/** One integration made again from the config as it is now, or taken away where its keys are gone. */
export async function remake(name: string, opts: LiveOptions): Promise<void> {
  const make = INTEGRATIONS[name]
  if (!make) return
  const env = await integrationEnv(opts.configPath, opts.env)
  const { settings } = await integrationSettings(opts.configPath)
  let made: Integration | null
  try {
    made = make(env, opts.reach ?? {}, settings)
  } catch (cause) {
    // Half its keys: what it had is let go, and what is missing is said.
    await opts.holder.replace(name, null)
    opts.said(`${name} was not started: ${cause instanceof Error ? cause.message : String(cause)}`)
    return
  }
  await opts.holder.replace(name, made)
  opts.said(
    made
      ? `${name}: its keys changed, so it was made again. Nothing restarted.`
      : `${name}: its keys are gone, so it is no longer held.`,
  )
}
