import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { FakeSlack, PERSON, TEAM } from '@tade/integrations-slack/fake'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SLACK_KEPT, SLACK_MAKING_FILE, SlackMakings } from '../src/slack-making.ts'

// Slack in one press (`slack-making.ts`): the server makes its own app from its
// manifest with the person's App Configuration Token, keeps the secrets Slack
// hands back, sends the browser to Allow, and on the way back keeps the bot
// token and links whoever allowed it. Against the fake Slack; never a real one.

const fakes: FakeSlack[] = []
afterEach(async () => {
  for (const one of fakes.splice(0)) await one.stop()
})

async function setUp(origin = 'https://tade.example') {
  const slack = await new FakeSlack().start()
  fakes.push(slack)
  const home = tmp('tade-slack-making-')
  const kept = new Map<string, string>()
  const links: Array<[string, string]> = []
  let now = 1_000_000
  const makings = new SlackMakings({
    home,
    origin: () => origin,
    clock: () => now,
    api: slack.api,
    keeping: {
      keep: async (path, value) => {
        kept.set(path, value)
        // What the one write path would leave in the file, where the exchange reads its secret.
        if (path === SLACK_KEPT.clientSecret)
          (await import('node:fs')).writeFileSync(
            join(home, 'config.yaml'),
            `extensions:\n  intake:\n    slack_client_secret: ${value}\n`,
          )
      },
      link: async (user, identity) => links.push([user, identity]),
    },
  })
  return {
    slack,
    home,
    kept,
    links,
    makings,
    later: (ms: number) => {
      now += ms
    },
  }
}

describe('Add to Slack', () => {
  it('makes Tade’s own app from its manifest and keeps what Slack hands back, never asking for a paste after the one token', async () => {
    const { slack, home, kept, makings } = await setUp()
    const made = await makings.make('u_owner', slack.configuration, 'xoxe-1-refresh-FAKE')
    const [app] = slack.made
    expect(made.app).toBe(app?.app)
    // Every URL on the server's own origin, Socket Mode off, Allow coming back here.
    expect(app?.manifest).toMatchObject({
      oauth_config: {
        // And back from Sign in with Slack to the link page, in a flow of its own.
        redirect_urls: [
          'https://tade.example/hooks/slack/oauth',
          'https://tade.example/link/slack/back',
        ],
        scopes: {
          bot: expect.arrayContaining(['users:read.email', 'reactions:write', 'im:write']),
          user: ['openid', 'email', 'profile'],
        },
      },
      settings: {
        socket_mode_enabled: false,
        event_subscriptions: { request_url: 'https://tade.example/hooks/slack' },
        interactivity: {
          is_enabled: true,
          request_url: 'https://tade.example/hooks/slack/interactive',
        },
      },
    })
    expect(kept.get(SLACK_KEPT.signing)).toBe(app?.signing)
    expect(kept.get(SLACK_KEPT.clientId)).toBe(app?.client)
    expect(kept.get(SLACK_KEPT.clientSecret)).toBe(app?.secret)
    expect(kept.get(SLACK_KEPT.refresh)).toBe('xoxe-1-refresh-FAKE')
    // Allow is Slack's own page, with the app's client id, its scopes and the word to come back with.
    const allow = new URL(made.allow)
    expect(allow.origin + allow.pathname).toBe('https://slack.com/oauth/v2/authorize')
    expect(allow.searchParams.get('client_id')).toBe(app?.client)
    expect(allow.searchParams.get('redirect_uri')).toBe('https://tade.example/hooks/slack/oauth')
    expect(allow.searchParams.get('scope')).toContain('chat:write')
    // The word is kept, the file the server's alone, and nothing in it is a credential.
    const file = join(home, SLACK_MAKING_FILE)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const written = readFileSync(file, 'utf8')
    expect(written).toContain(allow.searchParams.get('state') ?? 'missing')
    expect(written).not.toContain(app?.secret ?? 'missing')
    expect(written).not.toContain(app?.signing ?? 'missing')
  })

  it('keeps the bot token after Allow and links the person who allowed it as themselves, once', async () => {
    const { slack, kept, links, makings } = await setUp()
    const made = await makings.make('u_owner', slack.configuration, null)
    const state = new URL(made.allow).searchParams.get('state') ?? ''
    const code = slack.allow(slack.made[0]?.client ?? '', PERSON)
    const allowed = await makings.allowed(state, code)
    expect(allowed).toEqual({
      team: TEAM,
      workspace: 'Fake workspace',
      linked: `slack:${TEAM}:${PERSON}`,
      // The live check: the token answered, and Tade said hello in their DM.
      proved: { token: true, dm: true, unproved: null },
    })
    expect(
      slack.seen.filter((one) => one.method === 'chat.postMessage').map((one) => one.args.text),
    ).toEqual(['Tade is connected. Mention me in a channel or write to me here.'])
    expect(kept.get(SLACK_KEPT.bot)).toBe(slack.bot)
    expect(links).toEqual([['u_owner', `slack:${TEAM}:${PERSON}`]])
    // A reload of the return page is answered the same, and Slack is not asked again.
    expect(await makings.allowed(state, code)).toEqual(allowed)
    expect(slack.seen.filter((one) => one.method === 'oauth.v2.access')).toHaveLength(1)
    expect(links).toHaveLength(1)
  })

  it('refuses in words: no public name, a token of another kind, Slack’s own refusal, and a word it never sent', async () => {
    const here = await setUp('http://127.0.0.1:7480')
    await expect(here.makings.make('u_owner', here.slack.configuration, null)).rejects.toThrow(
      'give this server a name first',
    )
    const { slack, makings, later } = await setUp()
    await expect(makings.make('u_owner', 'xoxb-not-a-config-token', null)).rejects.toThrow(
      'not an App Configuration Token',
    )
    await expect(makings.make('u_owner', 'xoxe.xoxp-1-someone-elses-0000', null)).rejects.toThrow(
      'Slack did not take that token',
    )
    expect(slack.made).toEqual([])
    await expect(makings.allowed('never-sent', 'x')).rejects.toThrow('no such word')
    // A word older than ten minutes is gone.
    const made = await makings.make('u_owner', slack.configuration, null)
    later(11 * 60_000)
    await expect(
      makings.allowed(new URL(made.allow).searchParams.get('state') ?? '', 'x'),
    ).rejects.toThrow('no such word')
  })

  it('fixes its own app when its address moves, with the refresh token it kept, and says why where it cannot', async () => {
    const { slack, kept, makings, home } = await setUp()
    await expect(makings.update()).rejects.toThrow('press Add to Slack once')
    const [refresh] = [...slack.refreshes]
    await makings.make('u_owner', slack.configuration, refresh ?? '')
    // What the one write path would leave in the file, read where the update reads it.
    const { writeFileSync } = await import('node:fs')
    writeFileSync(
      join(home, 'config.yaml'),
      `extensions:\n  intake:\n    slack_app_id: ${kept.get(SLACK_KEPT.appId)}\n    slack_config_refresh: ${refresh}\n`,
    )
    const made = slack.made[0]
    if (made) made.manifest = { display_information: { name: 'by hand' } }
    expect(await makings.update()).toEqual({ app: made?.app })
    expect(made?.manifest).toMatchObject({
      settings: {
        socket_mode_enabled: false,
        interactivity: { request_url: 'https://tade.example/hooks/slack/interactive' },
      },
    })
    // The refresh token is spent once, and the next one kept.
    expect(kept.get(SLACK_KEPT.refresh)).not.toBe(refresh)
    expect(slack.refreshes.has(kept.get(SLACK_KEPT.refresh) ?? '')).toBe(true)
  })
})
