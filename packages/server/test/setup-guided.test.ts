import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { Setup, type SetupOptions } from '../src/setup.ts'

// The guided Setup as `Setup` answers it over HTTP (`GET /v1/setup`'s
// `wizard` and `restart`), and the owner's restart from the desk: what waits
// on one is what changed since the server started, and the restart is asked of
// the unit only with the passkey pressed for it. The unit is a stand-in that
// writes down that it was asked: no real service is touched.

// biome-ignore lint/suspicious/noExplicitAny: JSON answers, read field by field as the test reads them
type Loose = any

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

async function desk(given: Partial<SetupOptions> = {}, config = '') {
  const home = tmp('tade-setup-guided-')
  // The config the server starts with, before `Setup` reads it.
  if (config !== '') writeFileSync(join(home, 'config.yaml'), config)
  const lines: EventInput[] = []
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    append: async (line) => lines.push(line),
    signedIn: () => 'u_owner',
    passkey: () => true,
    mode: () => 'personal',
    restart: {
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    },
    ...given,
  })
  const http = createServer((req, res) => {
    void setup.route(req, res, new URL(req.url ?? '/', 'http://desk')).then(
      (answered) => {
        if (!answered) res.writeHead(404).end()
      },
      // A route that threw is answered, never left hanging: the test then says what it threw.
      (cause: unknown) => res.writeHead(500).end(JSON.stringify({ why: String(cause) })),
    )
  })
  open.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const call = async (
    path: string,
    body?: Record<string, unknown>,
  ): Promise<{ status: number; json: Loose }> => {
    const answer = await fetch(`${url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: answer.status, json: await answer.json() }
  }
  return { home, lines, call }
}

describe('the guided Setup’s answer', () => {
  it('is one board, with nothing waiting on a restart before anything is kept', async () => {
    const { call } = await desk({ restartSelf: async () => null })
    const { status, json } = await call('/v1/setup')
    expect(status).toBe(200)
    expect(json.wizard.rows.map((one: { id: string }) => one.id)).toEqual([
      'node',
      'models',
      'github',
      'project',
      'address',
      'slack',
      'linear',
      'sentry',
      'notion',
      'jira',
      'errors',
      'jev',
    ])
    // One fold of the facts: the old list of steps and its webhook guides are gone.
    expect(json.steps).toBeUndefined()
    expect(json.hooks).toBeUndefined()
    expect(json.wizard).toMatchObject({ next: 'models', ready: false })
    expect(json.mode).toBe('personal')
    expect(json.restart).toEqual({
      pending: [],
      can: false,
      says: 'To use it now, start the server again, as root on its machine:',
      run: 'systemctl restart x',
    })
    expect(json.githubInstall).toBeNull()
    // Which start this is, the same on every read of it: the desk sees a restart as another (`restartSeen`).
    expect(json.boot).toMatch(/^[\w-]{12}$/)
    expect((await call('/v1/setup')).json.boot).toBe(json.boot)
  })

  it('asks how many nodes are linked, and gives the line that links this machine’s', async () => {
    let linked = 0
    const why =
      'the node on this machine is not linked to this server, so there is no box to sign in from'
    const { home, call } = await desk({
      restartSelf: async () => null,
      nodes: async () => ({ linked, why: linked > 0 ? null : why }),
    })
    const before = (await call('/v1/setup')).json.wizard
    expect(before.node).toEqual({
      linked: 0,
      run: `tade node link --local ${home} --home ${join(home, 'node')}`,
    })
    expect(before.rows[0]).toMatchObject({ id: 'node', done: false, failed: null })
    expect(before.next).toBe('node')
    // Asked again on every read: a node that links is ticked with nothing remembered.
    linked = 1
    expect((await call('/v1/setup')).json.wizard.rows[0]).toMatchObject({
      done: true,
      summary: '1 node linked',
    })
  })

  it('says what waits on a restart once a key is kept, and nothing for one the server started with', async () => {
    const { call } = await desk(
      { restartSelf: async () => null },
      'extensions:\n  jev:\n    key: FAKE-jev-started-with-0123\n',
    )
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
    const kept = await call('/v1/setup/sentry', {
      values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
    })
    expect(kept.status).toBe(200)
    expect((await call('/v1/setup')).json.restart.pending).toEqual(['Error reports'])
    // Taken back, there is nothing to restart for.
    await call('/v1/setup/sentry', { values: { 'sentry.dsn': '' } })
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
  })
})

describe('a key kept, used without a restart', () => {
  it('is in use at once for everything but where error reports go', async () => {
    let asked = 0
    const { call } = await desk({
      restartSelf: async () => async () => {
        asked++
      },
    })
    for (const [step, values] of [
      ['jev', { 'jev.key': 'FAKE-typesafe-key-123' }],
      ['hooks', { 'hooks.slack': '8f742231b10e8888abcd99eeeeee85a5' }],
      ['hooks', { 'slack.bot': 'xoxb-1111-2222-FAKEFAKEFAKE' }],
      ['sentry', { 'sentry.token': 'sntrys_FAKEFAKEFAKEFAKEFAKE' }],
    ] as const) {
      const kept = await call(`/v1/setup/${step}`, { values })
      expect(kept).toMatchObject({ status: 200, json: { applies: 'now' } })
      expect(kept.json.restart).toBeUndefined()
    }
    expect((await call('/v1/setup')).json.restart.pending).toEqual([])
    expect(asked).toBe(0)
    // There is no press to restart the server from the desk any more.
    await expect(call('/v1/setup/restart', {})).rejects.toThrow()
    expect(asked).toBe(0)
  })

  it('starts itself again, quietly and once, a few seconds after where error reports go is kept', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let asked = 0
      const { call } = await desk({
        restartSelf: async () => async () => {
          asked++
        },
      })
      const once = await call('/v1/setup/sentry', {
        values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
      })
      expect(once.json.applies).toBe('after a quiet restart, by itself')
      // Kept again before it settles: still one restart.
      await call('/v1/setup/sentry', { values: { 'sentry.dsn': 'https://FAKE@sentry.example/2' } })
      expect(asked).toBe(0)
      await vi.advanceTimersByTimeAsync(3_000)
      expect(asked).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says the command where nothing here would start it again', async () => {
    const { call } = await desk({ restartSelf: async () => null })
    const kept = await call('/v1/setup/sentry', {
      values: { 'sentry.dsn': 'https://FAKE@sentry.example/1' },
    })
    expect(kept.json).toMatchObject({
      applies: 'the next time the server starts',
      restart: { run: 'systemctl restart x' },
    })
  })
})

describe('Add to Slack, from the desk', () => {
  it('makes the app with the one token, keeps its secrets, and on the way back keeps the bot token and links who allowed it', async () => {
    const { FakeSlack, PERSON, TEAM } = await import('@tade/integrations-slack/fake')
    const slack = await new FakeSlack().start()
    try {
      const linked: Array<[string, string, string]> = []
      const { home, lines, call } = await desk({
        origin: () => 'https://tade.example',
        slackApi: slack.api,
        link: async (user, identity, actor) => linked.push([user, identity, actor]),
      })
      // A token of another kind is refused under the press, and nothing is made.
      const wrong = await call('/v1/setup/slack/make', { token: 'xoxb-1-wrong-kind-000000' })
      expect(wrong).toMatchObject({
        status: 422,
        json: { why: expect.stringContaining('App Configuration Token') },
      })
      expect(slack.made).toEqual([])

      const made = await call('/v1/setup/slack/make', { token: slack.configuration })
      expect(made.status).toBe(201)
      const allow = new URL(made.json.allow)
      expect(allow.searchParams.get('redirect_uri')).toBe('https://tade.example/hooks/slack/oauth')
      // What Slack handed back is kept through the one write path, written down without its value.
      const config = readFileSync(join(home, 'config.yaml'), 'utf8')
      expect(config).toContain(`slack_signing_secret: ${slack.made[0]?.signing}`)
      expect(config).toContain(`slack_client_id: ${slack.made[0]?.client}`)
      const said = JSON.stringify(lines)
      expect(said).toContain('extensions.intake.slack_signing_secret')
      expect(said).not.toContain(slack.made[0]?.signing ?? 'missing')
      expect(said).not.toContain(slack.made[0]?.secret ?? 'missing')

      const code = slack.allow(slack.made[0]?.client ?? '', PERSON)
      const back = await call('/v1/setup/slack/allowed', {
        state: allow.searchParams.get('state'),
        code,
      })
      expect(back).toEqual({
        status: 201,
        json: {
          team: TEAM,
          workspace: 'Fake workspace',
          linked: `slack:${TEAM}:${PERSON}`,
          proved: { token: true, dm: true, unproved: null },
        },
      })
      expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain(`slack_token: ${slack.bot}`)
      // Linked as themselves: the desk session is one end, Slack's Allow the other.
      expect(linked).toEqual([['u_owner', `slack:${TEAM}:${PERSON}`, 'u_owner']])
      expect(JSON.stringify(lines)).not.toContain(slack.bot)
    } finally {
      await slack.stop()
    }
  })
})

describe('Connect OpenRouter, with nothing pasted', () => {
  it('opens OpenRouter with a challenge, trades the code it sends back for a key once, tries it, and keeps it on the node', async () => {
    const { createHash } = await import('node:crypto')
    const { keysPath, readNodeKeys } = await import('../src/node-keys.ts')
    const asked: Array<{ url: string; body: string }> = []
    let verifier = ''
    const fetchFake = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      asked.push({ url, body: String(init?.body ?? '') })
      if (url === 'https://openrouter.test/api/v1/auth/keys') {
        const body = JSON.parse(String(init?.body)) as { code: string; code_verifier: string }
        verifier = body.code_verifier
        return body.code === 'or-code-1'
          ? Response.json({ key: 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD' })
          : Response.json({ error: 'invalid code' }, { status: 400 })
      }
      // The key tried once before it is kept, as a pasted one is.
      const key = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? ''
      return new Response('{}', { status: key.endsWith('GOOD') ? 200 : 401 })
    }) as typeof fetch
    const { home, lines, call } = await desk({
      origin: () => 'https://tade.example',
      fetch: fetchFake,
      openrouterUrl: 'https://openrouter.test',
    })
    // This machine's node's home, as an installed node has it.
    mkdirSync(join(home, 'node'), { recursive: true })
    const started = await call('/v1/setup/openrouter/start', {})
    expect(started.status).toBe(201)
    const open = new URL(started.json.open)
    expect(open.origin + open.pathname).toBe('https://openrouter.test/auth')
    const back = new URL(open.searchParams.get('callback_url') ?? '')
    expect(back.origin + back.pathname).toBe('https://tade.example/hooks/openrouter/oauth')
    const state = back.searchParams.get('state') ?? ''

    // A code OpenRouter does not take is said, and nothing is kept.
    const wrong = await call('/v1/setup/openrouter/finish', { state, code: 'or-code-bad' })
    expect(wrong).toMatchObject({
      status: 422,
      json: { why: expect.stringContaining('did not take the code') },
    })

    const done = await call('/v1/setup/openrouter/finish', { state, code: 'or-code-1' })
    expect(done).toEqual({ status: 201, json: { kept: true } })
    // The verifier is the one the challenge was made from.
    expect(createHash('sha256').update(verifier).digest('base64url')).toBe(
      open.searchParams.get('code_challenge'),
    )
    expect(readNodeKeys(keysPath(join(home, 'node'))).get('TADE_NODE_KEY_OPENROUTER')).toBe(
      'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD',
    )
    expect(asked.some((one) => one.url === 'https://openrouter.ai/api/v1/key')).toBe(true)
    // A reload of the return is answered as kept, and OpenRouter is not asked again.
    const exchanges = asked.filter((one) => one.url.endsWith('/auth/keys')).length
    expect(await call('/v1/setup/openrouter/finish', { state, code: 'or-code-1' })).toEqual(done)
    expect(asked.filter((one) => one.url.endsWith('/auth/keys')).length).toBe(exchanges)
    expect(JSON.stringify(lines)).not.toContain('FAKEGOOD')
    expect(JSON.stringify(lines)).toContain('node.openrouter')
  })
})

describe('a connected Slack app made before a scope was added', () => {
  it('is said on Setup from what Slack granted the token, before any press is refused for it', async () => {
    const { FakeSlack } = await import('@tade/integrations-slack/fake')
    const slack = await new FakeSlack().start()
    try {
      const { call } = await desk(
        { origin: () => 'https://tade.example', slackApi: slack.api },
        `extensions:\n  intake:\n    slack_token: ${slack.bot}\n    slack_signing_secret: 8f742231b10e8888abcd99eeeeee85a5\n`,
      )
      const card = async () =>
        (await call('/v1/setup')).json.wizard.apps.find((one: { id: string }) => one.id === 'slack')
          .slack
      expect((await card()).missing).toBeNull()
      // An app made before shared-channel checks: no channels:read or groups:read.
      slack.scopes = slack.scopes.filter((one) => one !== 'channels:read' && one !== 'groups:read')
      // Asked again a minute later at most; a new desk asks at once.
      const again = await desk(
        { origin: () => 'https://tade.example', slackApi: slack.api },
        `extensions:\n  intake:\n    slack_token: ${slack.bot}\n    slack_signing_secret: 8f742231b10e8888abcd99eeeeee85a5\n`,
      )
      const missing = (await again.call('/v1/setup')).json.wizard.apps.find(
        (one: { id: string }) => one.id === 'slack',
      ).slack.missing
      expect(missing).toEqual({
        scopes: ['channels:read', 'groups:read'],
        said: 'This app is missing channels:read and groups:read: remake it from the manifest',
      })
    } finally {
      await slack.stop()
    }
  })
})

describe('the GitHub App on the board', () => {
  it('asks the forge, given the App the config keeps, where it is installed, once a minute at most', async () => {
    let asked = 0
    const given: unknown[] = []
    const forge = {
      capabilities: { apps: true },
      appInstallUrl: (slug: string) => `https://github.com/apps/${slug}/installations/new`,
      appInstallations: async () => {
        asked++
        return [{ id: '9', account: 'acme', repositories: 3 }]
      },
    }
    const { call } = await desk(
      {
        forge: (apps) => {
          given.push(apps)
          return forge as unknown as ReturnType<NonNullable<SetupOptions['forge']>>
        },
      },
      'extensions:\n  intake:\n    github_app_id: "4242"\n    github_app_key: FAKE-key\n    github_app_slug: tade-next\n',
    )
    const row = async () => {
      const got = await call('/v1/setup')
      if (!got.json.wizard) throw new Error(JSON.stringify(got))
      return got.json.wizard.rows.find((one: { id: string }) => one.id === 'github')
    }
    expect((await row()).summary).toBe('GitHub App tade-next · acme, 3 repositories')
    expect(given.at(-1)).toEqual([expect.objectContaining({ id: '4242' })])
    await row()
    expect(asked).toBe(1)
  })
})

describe('Connect Sentry with one organisation token', () => {
  it('makes this server’s own integration, keeps its secret and its token through the one write path, and never the org token', async () => {
    const ORG_TOKEN = 'sntrys_FAKEorgFAKEorgFAKEorgFAKE0123'
    const asked: Array<{ url: string; body: string; auth: string | null }> = []
    const sentry = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      asked.push({
        url,
        body: String(init?.body ?? ''),
        auth: new Headers(init?.headers).get('authorization'),
      })
      if (new Headers(init?.headers).get('authorization') !== `Bearer ${ORG_TOKEN}`)
        return Response.json({ detail: 'Invalid token' }, { status: 401 })
      if (url === 'https://sentry.test/api/0/sentry-apps/' && init?.method === 'POST')
        return Response.json(
          { slug: 'tade-tade-example', clientSecret: 'f'.repeat(64) },
          { status: 201 },
        )
      if (url === 'https://sentry.test/api/0/sentry-apps/tade-tade-example/api-tokens/')
        return Response.json([{ token: 'sntrys_FAKEintegrationFAKEintegration01' }])
      return Response.json({ detail: 'Not found' }, { status: 404 })
    }) as typeof fetch
    const { home, lines, call } = await desk({
      origin: () => 'https://tade.example',
      fetch: sentry,
      sentryUrl: 'https://sentry.test',
    })
    const wrong = await call('/v1/setup/sentry/make', {
      org: 'acme',
      token: 'sntrys_FAKEwrongFAKEwrongFAKEwrong0',
    })
    expect(wrong).toMatchObject({
      status: 422,
      json: { why: expect.stringContaining('needs org:write') },
    })
    const made = await call('/v1/setup/sentry/make', { org: 'Acme', token: ORG_TOKEN })
    expect(made).toEqual({ status: 201, json: { slug: 'tade-tade-example', org: 'acme' } })
    const sent = JSON.parse(asked.find((one) => one.url.endsWith('/sentry-apps/'))?.body ?? '{}')
    expect(sent).toMatchObject({
      organization: 'acme',
      isInternal: true,
      webhookUrl: 'https://tade.example/hooks/sentry',
      events: ['issue'],
    })
    const config = readFileSync(join(home, 'config.yaml'), 'utf8')
    expect(config).toContain(`client_secret: ${'f'.repeat(64)}`)
    expect(config).toContain('token: sntrys_FAKEintegrationFAKEintegration01')
    expect(config).toContain('org: acme')
    // The organisation's own token is used once, and kept nowhere.
    expect(config).not.toContain(ORG_TOKEN)
    expect(JSON.stringify(lines)).not.toContain('FAKE')
    expect(lines.map((one) => one.detail?.path)).toEqual([
      'extensions.sentry.client_secret',
      'extensions.sentry.token',
      'extensions.sentry.org',
    ])
  })
})

describe('Connect Jira in one form', () => {
  it('reads the account’s id, registers the webhook where the account is an admin, and says where it is not', async () => {
    const { FakeJira, EMAIL, TOKEN, TADE } = await import('@tade/integrations-jira/fake')
    const jira = new FakeJira()
    const fetchAt = jira.fetch
    const { home, lines, call } = await desk({
      origin: () => 'https://tade.example',
      fetch: fetchAt,
    })
    const wrong = await call('/v1/setup/jira/connect', {
      site: 'tade-fake.atlassian.net',
      email: EMAIL,
      token: 'ATATT-not-the-token-0000',
    })
    expect(wrong).toMatchObject({
      status: 422,
      json: { why: expect.stringContaining('did not take that email and token') },
    })
    const done = await call('/v1/setup/jira/connect', {
      site: 'tade-fake.atlassian.net',
      email: EMAIL,
      token: TOKEN,
    })
    expect(done).toMatchObject({ status: 201, json: { account: TADE, registered: true } })
    expect(jira.webhooks).toEqual([
      {
        name: 'Tade (tade.example)',
        url: 'https://tade.example/hooks/jira',
        events: ['comment_created', 'jira:issue_updated'],
        secret: expect.stringMatching(/^[0-9a-f]{48}$/),
      },
    ])
    const config = readFileSync(join(home, 'config.yaml'), 'utf8')
    expect(config).toContain(`jira_account_id: ${TADE}`)
    expect(config).toContain(`jira_webhook_secret: ${jira.webhooks[0]?.secret}`)
    expect(JSON.stringify(lines)).not.toContain(TOKEN)
    expect(JSON.stringify(lines)).not.toContain(jira.webhooks[0]?.secret ?? 'missing')
    // Not an admin: connected, and the webhook left to one, said.
    jira.admin = false
    const other = await desk({ origin: () => 'https://tade.example', fetch: fetchAt })
    const plain = await other.call('/v1/setup/jira/connect', {
      site: 'https://tade-fake.atlassian.net',
      email: EMAIL,
      token: TOKEN,
    })
    expect(plain).toMatchObject({ status: 201, json: { account: TADE, registered: false } })
    expect(readFileSync(join(other.home, 'config.yaml'), 'utf8')).not.toContain(
      'jira_webhook_secret',
    )
  })
})

describe('the live check, the moment a connection’s keys are kept', () => {
  it('asks Linear as the app and says the workspace, or says why Linear did not take it', async () => {
    const { FakeLinear, CLIENT_ID, CLIENT_SECRET } = await import('@tade/integrations-linear/fake')
    const linear = await new FakeLinear().start()
    try {
      const { call } = await desk({
        origin: () => 'https://tade.example',
        checks: {
          linear: { graphql: `${linear.url}/graphql`, token: `${linear.url}/oauth/token` },
        },
      })
      const kept = await call('/v1/setup/hooks', {
        values: { 'linear.client_id': CLIENT_ID, 'linear.client_secret': CLIENT_SECRET },
      })
      expect(kept).toMatchObject({
        status: 200,
        json: { checked: { ok: true, said: expect.stringMatching(/^Linear took it/) } },
      })
      const wrong = await call('/v1/setup/hooks', {
        values: { 'linear.client_secret': 'not-the-secret-0123456789' },
      })
      expect(wrong.json.checked).toMatchObject({
        ok: false,
        said: expect.stringMatching(/^Linear did not take it/),
      })
    } finally {
      await linear.close()
    }
  })

  it('asks Notion what is shared with the integration, and says how many pages', async () => {
    const notion = (async (input: string | URL, init?: RequestInit) => {
      const token = new Headers(init?.headers).get('authorization')
      if (String(input) !== 'https://notion.test/v1/search')
        return Response.json({}, { status: 404 })
      return token === 'Bearer ntn_FAKEFAKEFAKEFAKEFAKEFAKE'
        ? Response.json({ results: [{}, {}, {}], has_more: false })
        : Response.json({ message: 'API token is invalid.' }, { status: 401 })
    }) as typeof fetch
    const { call } = await desk({ fetch: notion, checks: { notion: 'https://notion.test' } })
    const kept = await call('/v1/setup/hooks', {
      values: { 'notion.token': 'ntn_FAKEFAKEFAKEFAKEFAKEFAKE' },
    })
    expect(kept.json.checked).toEqual({ ok: true, said: 'Notion took it: 3 pages shared.' })
    const wrong = await call('/v1/setup/hooks', {
      values: { 'notion.token': 'ntn_WRONGWRONGWRONGWRONGWRONG' },
    })
    expect(wrong.json.checked).toEqual({
      ok: false,
      said: 'Notion did not take it (401): API token is invalid.',
    })
  })
})

describe('Notion’s verification token', () => {
  it('is kept with one press of the owner’s once Notion sent it, and refused before', async () => {
    let offered: string | null = null
    const { home, call } = await desk({
      offered: (source) => (source === 'notion' ? offered : null),
    })
    const before = await call('/v1/setup/notion/verified', {})
    expect(before).toMatchObject({
      status: 409,
      json: { why: expect.stringContaining('press Verify') },
    })
    offered = 'secret_FAKEFAKEFAKEFAKEFAKEFAKE'
    expect(await call('/v1/setup/notion/verified', {})).toEqual({
      status: 200,
      json: { kept: ['hooks.notion'], applies: 'now' },
    })
    expect(readFileSync(join(home, 'config.yaml'), 'utf8')).toContain(
      'webhook_token: secret_FAKEFAKEFAKEFAKEFAKEFAKE',
    )
  })
})
