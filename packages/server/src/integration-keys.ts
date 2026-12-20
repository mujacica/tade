import { findSecret, loadConfig } from '@tade/core'
import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import { slackReactions } from '@tade/core/slack-reactions'
import { SLACK_TOKENS } from '@tade/core/slack-tokens'
import type { IntegrationSettings } from './integrations.ts'
import { INTEGRATION_ENV } from './integrations.ts'

// What `integrationsFrom` is handed: the server's environment, with a
// credential it does not name filled in from the home's `config.yaml`, where
// the desk (step 8) or `/connect` wrote it through the one write path. **The
// environment always wins** (`findSecret`), so a unit that exports a token
// today starts exactly as it did; a config that does not load gives nothing,
// and the environment alone is read.

/** Each integration variable a config key may stand in for: the key, and every variable that wins over it. */
const KEPT: ReadonlyArray<{
  variable: string
  extension: string
  key: string
  variables: readonly string[]
}> = [
  {
    variable: INTEGRATION_ENV.slack.bot,
    extension: 'intake',
    key: SLACK_TOKENS.bot.key,
    variables: SLACK_TOKENS.bot.env,
  },
  {
    variable: INTEGRATION_ENV.slack.app,
    extension: 'intake',
    key: SLACK_TOKENS.app.key,
    variables: SLACK_TOKENS.app.env,
  },
  ...(['clientId', 'clientSecret', 'token'] as const).map((which) => ({
    variable: INTEGRATION_ENV.linear[which],
    extension: 'intake',
    key: LINEAR_AGENT[which].key,
    variables: LINEAR_AGENT[which].env,
  })),
  ...(['site', 'email', 'account', 'token'] as const).map((which) => ({
    variable: INTEGRATION_ENV.jira[which],
    extension: 'intake',
    key: JIRA_ACCOUNT[which].key,
    variables: JIRA_ACCOUNT[which].env,
  })),
]

/** The server's environment, each integration credential it lacks read from the config at `configPath`. */
export async function integrationEnv(
  configPath: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<Record<string, string | undefined>> {
  const loaded = await loadConfig(configPath)
  const extensions = loaded.ok ? loaded.config.extensions : {}
  const filled: Record<string, string | undefined> = { ...env }
  for (const one of KEPT) {
    const found = findSecret({
      settings: extensions[one.extension],
      key: one.key,
      env,
      variables: one.variables,
    })
    if (found) filled[one.variable] = found.value
  }
  return filled
}

/**
 * What an integration reads from the home's config that is not a credential:
 * Slack's reactions (`extensions.intake.slack.reactions.*`). A config that
 * does not load gives the defaults; a reaction that is not an emoji's name is
 * its default, and said.
 */
export async function integrationSettings(
  configPath: string,
): Promise<{ settings: IntegrationSettings; said: string[] }> {
  const loaded = await loadConfig(configPath)
  const intake = loaded.ok ? (loaded.config.extensions.intake ?? {}) : {}
  const read = slackReactions(intake)
  return { settings: { slack: { reactions: read.reactions } }, said: read.problems }
}
