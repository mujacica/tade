import { FakeSlack, PERSON, STRANGER, TEAM } from '@tade/integrations-slack/fake'
import { afterEach, describe, expect, it } from 'vitest'
import type { LinkFor } from '../src/link-providers.ts'
import { slackOpenId } from '../src/link-slack.ts'

// Sign in with Slack as a link provider, against the fake Slack's `openid.connect.token`: the
// browser sent with the workspace named, the code traded with the app's own client secret, the
// id_token's issuer, audience, expiry and nonce checked, and who signed in read from its claims.

const open: FakeSlack[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await one.stop()
})

async function slack() {
  const fake = await new FakeSlack().start()
  open.push(fake)
  const app = { client: `${TEAM}.c11e47`, secret: 'shh-client-secret' }
  fake.made.push({
    app: 'A0MADE0001',
    manifest: {},
    client: app.client,
    secret: app.secret,
    signing: 's',
  })
  const keys: Record<string, string | null> = {
    'extensions.intake.slack_client_id': app.client,
    'extensions.intake.slack_client_secret': app.secret,
  }
  const provider = slackOpenId(
    { origin: () => 'https://tade.example', secret: async (path) => keys[path] ?? null, fetch },
    { api: fake.api },
  )
  return { fake, app, keys, provider }
}

const whose: LinkFor = { identity: `slack:${TEAM}:${PERSON}`, name: 'Amir', workspace: 'Fake' }
const back = 'https://tade.example/link/slack/back'

describe('Sign in with Slack', () => {
  it('sends the browser to Slack for the workspace the button was for, in a flow of its own', async () => {
    const { provider, app } = await slack()
    expect(await provider.ready()).toBeNull()
    const url = new URL(
      await provider.begin({ state: 'st', nonce: 'n0', back, for: whose, user: 'u_1' }),
    )
    expect(`${url.origin}${url.pathname}`).toBe('https://slack.com/openid/connect/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      scope: 'openid email profile',
      client_id: app.client,
      redirect_uri: back,
      state: 'st',
      nonce: 'n0',
      team: TEAM,
    })
  })

  it('reads who signed in from Slack’s id_token, its nonce checked', async () => {
    const { fake, app, provider } = await slack()
    const code = fake.signIn(app.client, 'n0')
    expect(
      await provider.finish({ code, state: 'st', nonce: 'n0', back, for: whose, user: 'u_1' }),
    ).toEqual({
      identity: `slack:${TEAM}:${PERSON}`,
      confirmed: true,
      // The address only because Slack says it verified it (`email_verified`).
      email: 'amir@example.test',
    })
    // A code is spent once.
    await expect(
      provider.finish({ code, state: 'st', nonce: 'n0', back, for: whose, user: 'u_1' }),
    ).rejects.toThrow('invalid_code')
    // Somebody else signing in is who it names: the link page refuses it against the button.
    const theirs = fake.signIn(app.client, 'n1', STRANGER)
    expect(
      await provider.finish({
        code: theirs,
        state: 's',
        nonce: 'n1',
        back,
        for: whose,
        user: 'u_1',
      }),
    ).toMatchObject({ identity: `slack:${TEAM}:${STRANGER}` })
  })

  it('refuses an id_token begun by another sign-in', async () => {
    const { fake, app, provider } = await slack()
    const code = fake.signIn(app.client, 'somebody-elses-nonce')
    await expect(
      provider.finish({ code, state: 'st', nonce: 'n0', back, for: whose, user: 'u_1' }),
    ).rejects.toThrow('not this sign-in’s')
  })

  it('says what the owner must set up where the app’s client is not kept', async () => {
    const { keys, provider } = await slack()
    keys['extensions.intake.slack_client_secret'] = null
    expect(await provider.ready()).toContain('Add to Slack')
  })
})
