import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLIENT_ID, CLIENT_SECRET, FakeLinear, ORG, PERSON } from '@tade/integrations-linear/fake'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { integrationEnv } from '../src/integration-keys.ts'
import { INTEGRATION_ENV, integrationsFrom } from '../src/integrations.ts'

// The server's Slack credentials, from its environment or from the home's
// config, where the desk writes them: the environment always wins. Fake
// tokens, and no Slack is reached — a Slack heard over HTTP connects nothing.

const names = INTEGRATION_ENV.slack

function configWith(text: string): string {
  const path = join(tmp('tade-integration-keys-'), 'config.yaml')
  writeFileSync(path, text, { mode: 0o600 })
  return path
}

describe('the server’s integration credentials', () => {
  it('reads Slack’s tokens from the config where the environment names none', async () => {
    const path = configWith(
      'extensions:\n  intake:\n    slack_token: xoxb-FAKE-kept\n    slack_app_token: xapp-FAKE-kept\n',
    )
    const env = await integrationEnv(path, { PATH: '/bin' })
    expect(env[names.bot]).toBe('xoxb-FAKE-kept')
    expect(env[names.app]).toBe('xapp-FAKE-kept')
    expect(env.PATH).toBe('/bin')

    const bot = configWith('extensions:\n  intake:\n    slack_token: xoxb-FAKE-kept\n')
    const made = integrationsFrom(await integrationEnv(bot, {}))
    expect(made.said).toEqual([])
    expect(made.made.map((one) => [one.name, one.capabilities.ingress])).toEqual([
      ['slack', 'webhook'],
    ])
  })

  it('lets the environment win, the server’s own variable first, then the key’s', async () => {
    const path = configWith(
      'extensions:\n  intake:\n    slack_token: xoxb-FAKE-kept\n    slack_app_token: xapp-FAKE-kept\n',
    )
    expect(
      await integrationEnv(path, {
        [names.bot]: 'xoxb-FAKE-server',
        SLACK_BOT_TOKEN: 'xoxb-FAKE-intake',
        [names.app]: 'xapp-FAKE-server',
      }),
    ).toMatchObject({ [names.bot]: 'xoxb-FAKE-server', [names.app]: 'xapp-FAKE-server' })
    expect(await integrationEnv(path, { SLACK_BOT_TOKEN: 'xoxb-FAKE-intake' })).toMatchObject({
      [names.bot]: 'xoxb-FAKE-intake',
    })
  })

  it('reads the environment alone where there is no config, or one that does not load', async () => {
    const missing = join(tmp('tade-integration-keys-'), 'config.yaml')
    expect(await integrationEnv(missing, {})).toEqual({})
    const broken = configWith('extensions: [not, a, map]\n')
    expect(await integrationEnv(broken, { [names.bot]: 'xoxb-FAKE-server' })).toEqual({
      [names.bot]: 'xoxb-FAKE-server',
    })
  })

  it('reads Linear’s agent app from the config, the environment winning, and answers in the fake Linear with it', async () => {
    const linear = await new FakeLinear().start()
    try {
      const names = INTEGRATION_ENV.linear
      const path = configWith(
        `extensions:\n  intake:\n    linear_agent_client_id: ${CLIENT_ID}\n    linear_agent_client_secret: ${CLIENT_SECRET}\n`,
      )
      const env = await integrationEnv(path, {})
      expect(env).toEqual({ [names.clientId]: CLIENT_ID, [names.clientSecret]: CLIENT_SECRET })
      // Linear's own addresses, reached at the fake instead: nothing leaves the machine.
      const toFake: typeof fetch = (url, init) =>
        fetch(String(url).replace('https://api.linear.app', linear.url), init)
      const made = integrationsFrom(env, { fetch: toFake })
      expect(made.said).toEqual([])
      const integration = made.made.find((one) => one.name === 'linear')
      expect(await integration?.who(`${ORG}:${PERSON}`)).toMatchObject({ id: `${ORG}:${PERSON}` })

      // A variable wins over what is kept, so a unit that exports one starts as it did.
      expect(
        await integrationEnv(path, { [names.clientSecret]: 'secret-from-the-unit' }),
      ).toMatchObject({ [names.clientSecret]: 'secret-from-the-unit' })
      const token = configWith('extensions:\n  intake:\n    linear_agent_token: lin_oauth_FAKE\n')
      expect(await integrationEnv(token, {})).toEqual({ [names.token]: 'lin_oauth_FAKE' })
    } finally {
      await linear.close()
    }
  })
})
