import { JIRA_ACCOUNT } from '@tade/core/jira-account'
import { LINEAR_AGENT } from '@tade/core/linear-agent'
import type { Integration, Mark } from '@tade/integrations-core'
import { JiraIntegration } from '@tade/integrations-jira'
import { LinearIntegration } from '@tade/integrations-linear'
import { SlackIntegration } from '@tade/integrations-slack'

// Every integration there is, by name (R1): the server makes one through here
// and never a concrete one itself. A test hands its own straight to
// `server.surfaces.add`, as a test hands a scripted index to `Journal.open`.
//
// **Its credentials are read as the variables below**: `tade server run`
// hands over the unit's environment (`systemctl --user edit tade-server`),
// with Slack's tokens it does not name filled in from the home's config, where
// the desk's step 8 writes them through the one write path
// (`integration-keys.ts`, `SLACK_TOKENS`). The environment always wins, as it
// does for every key. Linear's agent app is kept the same way, beside Linear's
// webhook secret (`LINEAR_AGENT`), and Jira's account the same (`JIRA_ACCOUNT`).

/** The environment variables an integration's credentials are read from. */
export const INTEGRATION_ENV = {
  slack: {
    bot: 'TADE_SLACK_BOT_TOKEN',
    // No signing secret here: what Slack sends over HTTP is verified by the
    // server's one door, by its own `HOOK_SECRETS.slack`, and only then read.
    app: 'TADE_SLACK_APP_TOKEN',
  },
  linear: {
    // The app's own token, as Linear's page hands one over; or its client id
    // and secret, which the integration trades for one itself
    // (client credentials), so nothing has to be written back. What Linear
    // sends is verified by the door, by `HOOK_SECRETS.linear`.
    token: LINEAR_AGENT.token.env[0],
    clientId: LINEAR_AGENT.clientId.env[0],
    clientSecret: LINEAR_AGENT.clientSecret.env[0],
  },
  jira: {
    // The account Tade comments as: its site, its email and id, and an API
    // token of it. What Jira sends is verified by the door, by `HOOK_SECRETS.jira`.
    site: JIRA_ACCOUNT.site.env[0],
    email: JIRA_ACCOUNT.email.env[0],
    account: JIRA_ACCOUNT.account.env[0],
    token: JIRA_ACCOUNT.token.env[0],
  },
} as const

/** How an integration reaches its platform: the real one, unless a test hands a fake's. */
export interface Reach {
  fetch?: typeof fetch
}

/**
 * What an integration reads from the home's config that is not a credential
 * (`integrationSettings`): Slack's reaction for each mark, null for one off.
 */
export interface IntegrationSettings {
  slack?: { reactions?: Partial<Record<Mark, string | null>> }
}

export const INTEGRATIONS: Readonly<
  Record<
    string,
    (
      env: Readonly<Record<string, string | undefined>>,
      reach: Reach,
      settings: IntegrationSettings,
    ) => Integration | null
  >
> = {
  slack: (env, reach, settings) => {
    const names = INTEGRATION_ENV.slack
    const bot = env[names.bot]?.trim()
    if (!bot) return null
    const app = env[names.app]?.trim()
    return new SlackIntegration({
      bot,
      ...(app ? { app } : {}),
      ...(settings.slack?.reactions ? { reactions: settings.slack.reactions } : {}),
      ...(reach.fetch ? { api: { fetch: reach.fetch } } : {}),
    })
  },
  linear: (env, reach) => {
    const names = INTEGRATION_ENV.linear
    const api = reach.fetch ? { api: { fetch: reach.fetch } } : {}
    const token = env[names.token]?.trim()
    if (token) return new LinearIntegration({ auth: { token }, ...api })
    const clientId = env[names.clientId]?.trim()
    const clientSecret = env[names.clientSecret]?.trim()
    if (!clientId && !clientSecret) return null
    if (!clientId || !clientSecret)
      throw new Error(
        `Linear’s app needs both ${names.clientId} and ${names.clientSecret}, or ${names.token}`,
      )
    return new LinearIntegration({ auth: { clientId, clientSecret }, ...api })
  },
  jira: (env, reach) => {
    const names = INTEGRATION_ENV.jira
    const said = {
      site: env[names.site]?.trim() ?? '',
      email: env[names.email]?.trim() ?? '',
      account: env[names.account]?.trim() ?? '',
      token: env[names.token]?.trim() ?? '',
    }
    if (Object.values(said).every((one) => one === '')) return null
    const missing = (Object.keys(said) as (keyof typeof said)[])
      .filter((one) => said[one] === '')
      .map((one) => names[one])
    if (missing.length > 0) throw new Error(`Jira’s account needs ${missing.join(', ')} as well`)
    return new JiraIntegration({ ...said, ...(reach.fetch ? { api: { fetch: reach.fetch } } : {}) })
  },
}

/**
 * The integrations the environment names credentials for, made, and what
 * could not be made, in words: a token of the wrong kind is said, never
 * passed over.
 */
export function integrationsFrom(
  env: Readonly<Record<string, string | undefined>>,
  reach: Reach = {},
  settings: IntegrationSettings = {},
): {
  made: Integration[]
  said: string[]
} {
  const made: Integration[] = []
  const said: string[] = []
  for (const [name, make] of Object.entries(INTEGRATIONS)) {
    try {
      const one = make(env, reach, settings)
      if (one) made.push(one)
    } catch (cause) {
      said.push(
        `${name} was not started: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }
  return { made, said }
}
