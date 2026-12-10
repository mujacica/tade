import type { Integration } from '@tade/integrations-core'
import { SlackIntegration } from '@tade/integrations-slack'

// Every integration there is, by name (R1): the server makes one through here
// and never a concrete one itself. A test hands its own straight to
// `server.surfaces.add`, as a test hands a scripted index to `Journal.open`.
//
// **Its credentials are the server's environment's**, for now: `tade server
// run` reads them from the variables below, which the unit's environment holds
// (`systemctl --user edit tade-server`). The environment always wins, as it
// does for every key; a wizard step that writes them through the server's one
// write path is not built yet, and is said where the server starts.

/** The environment variables an integration's credentials are read from. */
export const INTEGRATION_ENV = {
  slack: {
    bot: 'TADE_SLACK_BOT_TOKEN',
    // No signing secret here: what Slack sends over HTTP is verified by the
    // server's one door, by its own `HOOK_SECRETS.slack`, and only then read.
    app: 'TADE_SLACK_APP_TOKEN',
  },
} as const

export const INTEGRATIONS: Readonly<
  Record<string, (env: Readonly<Record<string, string | undefined>>) => Integration | null>
> = {
  slack: (env) => {
    const names = INTEGRATION_ENV.slack
    const bot = env[names.bot]?.trim()
    if (!bot) return null
    const app = env[names.app]?.trim()
    return new SlackIntegration({ bot, ...(app ? { app } : {}) })
  },
}

/**
 * The integrations the environment names credentials for, made, and what
 * could not be made, in words: a token of the wrong kind is said, never
 * passed over.
 */
export function integrationsFrom(env: Readonly<Record<string, string | undefined>>): {
  made: Integration[]
  said: string[]
} {
  const made: Integration[] = []
  const said: string[] = []
  for (const [name, make] of Object.entries(INTEGRATIONS)) {
    try {
      const one = make(env)
      if (one) made.push(one)
    } catch (cause) {
      said.push(
        `${name} was not started: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }
  return { made, said }
}
