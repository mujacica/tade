import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Forge } from '@tade/forges-core'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { GithubMakings, MAKING_MS } from '../src/github-making.ts'
import { keysPath, readNodeKeys, secretsFrom, writeNodeKey } from '../src/node-keys.ts'
import { Server } from '../src/server.ts'
import { hookGuides, type SetupFacts, setupSteps } from '../src/setup.ts'

// The wizard's steps 1–7 (design §10.2) and the webhooks (§8.6) as step 8, on a real server over HTTP: each a
// fold over the home, each write the owner's passkey for exactly that step,
// written through the one write path and down in the journal without its
// value. GitHub, and the providers a model key is tried against, are fakes
// that answer as their documented shapes do — no real app, account or key.

// biome-ignore lint/suspicious/noExplicitAny: JSON answers and the config as YAML, read field by field as the test reads them
type Loose = any

const FACTS: SetupFacts = {
  passkey: false,
  mode: 'personal',
  origin: 'http://localhost:7480',
  github: null,
  models: [],
  sentry: { dsn: false, token: false },
  jev: false,
  hooks: { github: false, slack: false, linear: false, sentry: false, notion: false, jira: false },
}

describe('the steps', () => {
  it('are eight, read off what is there, and only the passkey is needed before the rest', () => {
    const fresh = setupSteps(FACTS)
    expect(fresh.map((one) => one.id)).toEqual([
      'owner',
      'mode',
      'address',
      'github',
      'models',
      'sentry',
      'jev',
      'hooks',
    ])
    expect(fresh.filter((one) => one.done).map((one) => one.id)).toEqual(['mode'])
    // Team mode is built: a personal server says how to switch, not that it cannot.
    expect(fresh.find((one) => one.id === 'mode')?.says).toBe(
      'personal: one owner, your subscriptions allowed. tade server mode team lets others in',
    )
    expect(fresh.find((one) => one.id === 'address')?.says).toContain(
      '--origin https://<name> --caddy',
    )
    const all = setupSteps({
      passkey: true,
      mode: 'personal',
      origin: 'https://next.tade.example',
      github: { id: '1', slug: 'tade-next' },
      models: ['openrouter'],
      sentry: { dsn: true, token: true },
      jev: true,
      hooks: {
        github: true,
        slack: false,
        linear: false,
        sentry: true,
        notion: false,
        jira: false,
      },
    })
    expect(all.every((one) => one.done)).toBe(true)
    expect(all.find((one) => one.id === 'models')?.says).toBe('keys for openrouter')
    // Without a node the server knows of, the step says where keys go instead.
    expect(
      setupSteps({ ...FACTS, models: null }).find((one) => one.id === 'models')?.says,
    ).toContain('keys.env')
  })

  it('counts a subscription as a model, whichever vendor’s, and says which', () => {
    const models = (facts: Partial<SetupFacts>) =>
      setupSteps({ ...FACTS, ...facts }).find((one) => one.id === 'models')
    expect(models({})).toMatchObject({ done: false })
    expect(models({})?.says).toContain('sign in to your Claude or ChatGPT subscription')
    expect(models({ subscriptions: ['codex'] })).toMatchObject({
      done: true,
      says: 'subscriptions: ChatGPT (Codex)',
    })
    // Claude's is the `subscription` key, signed in to or pasted, and said once.
    expect(
      models({ models: ['anthropic', 'subscription'], subscriptions: ['claude-code', 'codex'] })
        ?.says,
    ).toBe('keys for anthropic; subscriptions: Claude, ChatGPT (Codex)')
    expect(models({ models: ['subscription'] })?.says).toBe('subscriptions: Claude')
  })

  it('says what the server’s orchestrator runs on, and plainly when it has nothing', () => {
    const models = (facts: Partial<SetupFacts>) =>
      setupSteps({ ...FACTS, ...facts }).find((one) => one.id === 'models')
    // A Claude subscription is agents' alone: the orchestrator is lent keys only.
    expect(
      models({
        models: ['subscription'],
        orchestrator:
          'your orchestrator (claude-code) has no way to a model: this node holds no Anthropic API key or OpenRouter key for its owner',
      })?.says,
    ).toBe(
      'subscriptions: Claude; your orchestrator (claude-code) has no way to a model: this node holds no Anthropic API key or OpenRouter key for its owner',
    )
    expect(
      models({
        models: ['openrouter'],
        orchestrator: 'your orchestrator runs on your OpenRouter key',
      })?.says,
    ).toBe('keys for openrouter; your orchestrator runs on your OpenRouter key')
    // Never started, nothing is said of it.
    expect(models({ models: ['openrouter'], orchestrator: null })?.says).toBe('keys for openrouter')
  })
})

describe('the webhooks step', () => {
  it('says each source’s URL and what to make there, and that the watches look on their own clocks without one', () => {
    // No public name: nothing can ring it, and polling is all there is.
    const here = setupSteps(FACTS).find((one) => one.id === 'hooks')
    expect(here).toMatchObject({ done: false })
    expect(here?.says).toContain('every watch looks on its own clock')
    const unnamed = hookGuides(FACTS.origin, FACTS.hooks)
    expect(unnamed.map((one) => one.url)).toEqual([null, null, null, null, null, null])
    expect(unnamed.find((one) => one.source === 'sentry')?.how.join(' ')).toContain(
      'https://<name>/hooks/sentry',
    )

    const origin = 'https://next.tade.example'
    const named = hookGuides(origin, { ...FACTS.hooks, github: true, sentry: true })
    expect(named.map((one) => [one.source, one.url, one.set, one.write])).toEqual([
      ['sentry', `${origin}/hooks/sentry`, true, 'hooks.sentry'],
      ['github', `${origin}/hooks/github`, true, null],
      ['slack', `${origin}/hooks/slack`, false, 'hooks.slack'],
      ['linear', `${origin}/hooks/linear`, false, 'hooks.linear'],
      ['notion', `${origin}/hooks/notion`, false, 'hooks.notion'],
      ['jira', `${origin}/hooks/jira`, false, 'hooks.jira'],
    ])
    const sentry = named[0]!.how.join(' ')
    expect(sentry).toContain('Internal Integration')
    expect(sentry).toContain('under Webhooks tick issue. Save.')
    expect(sentry).toContain('$SENTRY_CLIENT_SECRET')
    // GitHub's is made with the App, so there is nothing of the person's to do once it is.
    expect(named[1]!.how).toEqual([])
    expect(hookGuides(origin, FACTS.hooks)[1]!.how.join(' ')).toContain('step 4')
    expect(named[2]!.how.join(' ')).toContain('app_mention')
    expect(named[3]!.how.join(' ')).toContain('Issues and Comments')

    expect(named[4]!.how.join(' ')).toContain(`subscription to ${origin}/hooks/notion`)
    expect(named[4]!.tokens).toEqual([
      { write: 'notion.token', title: 'Notion connection’s token', set: false },
    ])

    const step = setupSteps({ ...FACTS, origin, hooks: { ...FACTS.hooks, sentry: true } }).find(
      (one) => one.id === 'hooks',
    )
    expect(step).toMatchObject({ done: true })
    expect(step?.says).toBe(
      'sentry heard at once, and every watch still looks on its own clock for what a delivery missed',
    )
  })
})

describe('Notion’s guide', () => {
  const origin = 'https://next.tade.example'
  const token = `secret_${'Zq7'.repeat(15)}`

  it('shows the verification token Notion delivered, until a secret is held', () => {
    const guide = (set: boolean, offered: string | null) =>
      hookGuides(origin, { ...FACTS.hooks, notion: set }, undefined, undefined, {
        token: true,
        offered,
      }).find((one) => one.source === 'notion')!
    const waiting = guide(false, null).how.join(' ')
    expect(waiting).toContain('which appears here')
    expect(waiting).not.toContain('secret_')
    const offered = guide(false, token).how.join(' ')
    expect(offered).toContain(`verification token ${token}`)
    expect(offered).toContain('$NOTION_WEBHOOK_TOKEN')
    expect(guide(true, token).how.join(' ')).not.toContain(token)
    expect(guide(false, null).tokens[0]?.set).toBe(true)
  })

  it('without a public name, says the reconcile finds every edit', () => {
    const [notion] = hookGuides(FACTS.origin, FACTS.hooks).filter((one) => one.source === 'notion')
    expect(notion?.url).toBeNull()
    expect(notion?.how.join(' ')).toContain('half-hourly reconcile')
  })
})

describe('a node’s keys', () => {
  it('are read again on every ask, its environment winning, and written 0600 a line each', () => {
    const file = keysPath(tmp('tade-node-keys-'))
    const secret = secretsFrom({}, file)
    expect(secret('openrouter')).toBeUndefined()
    writeNodeKey(file, 'openrouter', 'sk-or-v1-FAKE')
    writeNodeKey(file, 'anthropic', 'sk-ant-api03-FAKE')
    expect(secret('openrouter')).toBe('sk-or-v1-FAKE')
    writeNodeKey(file, 'openrouter', 'sk-or-v1-FAKE-2')
    expect(secret('openrouter')).toBe('sk-or-v1-FAKE-2')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toBe(
      'TADE_NODE_KEY_ANTHROPIC=sk-ant-api03-FAKE\nTADE_NODE_KEY_OPENROUTER=sk-or-v1-FAKE-2\n',
    )
    expect(secretsFrom({ TADE_NODE_KEY_OPENROUTER: 'from-env' }, file)('openrouter')).toBe(
      'from-env',
    )
    writeNodeKey(file, 'anthropic', undefined)
    expect([...readNodeKeys(file).keys()]).toEqual(['TADE_NODE_KEY_OPENROUTER'])
    expect(() => writeNodeKey(file, 'x', 'two\nlines')).toThrow('one line')
  })
})

/** The person, with their passkey, at the desk. */
class Person {
  readonly passkey: SoftAuthenticator
  readonly url: string
  token = ''
  /** At `url`, with the passkey they made before a restart, or a new one. */
  constructor(url: string, passkey = new SoftAuthenticator(-7)) {
    this.url = url
    this.passkey = passkey
  }
  async post(
    path: string,
    body: unknown,
    token = this.token,
  ): Promise<{ status: number; json: Loose }> {
    const response = await fetch(new URL(path, this.url), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  async steps(): Promise<{ status: number; json: Loose }> {
    const response = await fetch(new URL('/v1/setup', this.url), {
      headers: this.token ? { authorization: `Bearer ${this.token}` } : {},
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }
  private ceremony(options: Loose) {
    return {
      challenge: options.challenge as string,
      origin: new URL(this.url).origin,
      rpId: (options.rp?.id ?? options.rpId) as string,
    }
  }

  async makePasskey(home: string): Promise<void> {
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())![1]
    const asked = await this.post('/v1/owner/passkey/options', { setup }, '')
    const made = await this.post(
      '/v1/owner/passkey',
      {
        setup,
        ceremony: asked.json.ceremony,
        credential: this.passkey.make(this.ceremony(asked.json.options)),
      },
      '',
    )
    expect(made.json).toEqual({ ok: true })
  }

  /** The passkey for one act the server set a challenge for, then the press. */
  async prove(path: string, challenge: string, extra: Record<string, unknown> = {}) {
    const asked = await this.post(challenge, {})
    if (asked.status !== 200) return asked
    this.passkey.counter++
    return this.post(path, {
      ceremony: asked.json.ceremony,
      assertion: this.passkey.prove({
        ...this.ceremony(asked.json.options),
        counter: this.passkey.counter,
      }),
      ...extra,
    })
  }

  async signIn(): Promise<void> {
    const key = makeDeviceKey()
    this.token = ''
    const done = await this.prove('/v1/desk/passkey', '/v1/desk/passkey/options', {
      key: key.publicKey,
      label: 'a browser',
    })
    expect(done.status).toBe(201)
    this.token = done.json.token as string
  }
}

/**
 * GitHub as its manifest flow answers: a form to post, and a code exchanged
 * once for the app. `exchanged` counts the asks; `hold` keeps the next answer
 * back until it is let go, and `down` makes GitHub unreachable.
 */
function fakeGithub() {
  const codes = new Set(['code-1'])
  const forms: unknown[] = []
  const github = {
    exchanged: 0,
    down: false,
    hold: null as Promise<void> | null,
  }
  const forge = {
    capabilities: { apps: true },
    appForm(want: { state: string; made: string; hook: string | null; name: string }) {
      forms.push(want)
      return {
        url: `https://github.example/settings/apps/new?state=${want.state}`,
        fields: { manifest: JSON.stringify({ name: want.name, redirect_url: want.made }) },
        asks: [{ what: 'Contents: read', why: 'to read your code' }],
        events: [],
      }
    },
    async appMade(code: string) {
      github.exchanged++
      if (github.hold) await github.hold
      if (github.down)
        throw Object.assign(new Error('could not reach github.example'), { trouble: 'network' })
      if (!codes.delete(code))
        throw Object.assign(new Error('github.example does not know that code'), {
          trouble: 'missing',
        })
      return {
        id: '4242',
        slug: 'tade-next',
        name: 'Tade (next)',
        owner: 'someone',
        url: 'https://github.example/apps/tade-next',
        key: '-----BEGIN RSA PRIVATE KEY-----\nFAKE\n-----END RSA PRIVATE KEY-----\n',
        hookSecret: 'FAKE-hook-secret',
      }
    },
    appInstallUrl: (slug: string, state: string) =>
      `https://github.example/apps/${slug}/installations/new?state=${state}`,
  }
  return Object.assign(github, { forge: forge as unknown as Forge, forms })
}

/** A model provider that takes one key and refuses every other, and counts what it was asked. */
function fakeProviders() {
  const asked: Array<{ url: string; key: string | null }> = []
  const fetchFake = (async (input: string | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const key =
      headers.get('x-api-key') ?? headers.get('authorization')?.replace(/^Bearer /, '') ?? null
    asked.push({ url: String(input), key })
    return new Response('{}', { status: key?.endsWith('GOOD') ? 200 : 401 })
  }) as typeof fetch
  return { fetch: fetchFake, asked }
}

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function open(
  again: {
    home: string
    nodeHome: string
    github: ReturnType<typeof fakeGithub>
    passkey: SoftAuthenticator
  } | null = null,
) {
  const home = again?.home ?? tmp('tade-server-setup-')
  const nodeHome = again?.nodeHome ?? tmp('tade-server-setup-node-')
  const github = again?.github ?? fakeGithub()
  const providers = fakeProviders()
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: { port: 0, setup: { nodeHome, forge: () => github.forge, fetch: providers.fetch } },
  })
  running.push(server)
  const person = new Person(`http://127.0.0.1:${server.port}`, again?.passkey)
  return { home, nodeHome, server, person, github, providers }
}

const configOf = (home: string) =>
  (existsSync(join(home, 'config.yaml'))
    ? (parse(readFileSync(join(home, 'config.yaml'), 'utf8')) ?? {})
    : {}) as Loose

async function changes(server: Server) {
  return (
    await server.journal.range({ where: { types: ['config_changed'] }, order: 'asc', limit: 100 })
  ).map((one) => one.detail)
}

describe('the wizard on the desk', () => {
  it('answers nobody who is not signed in, and nothing is written without the passkey', async () => {
    const { home, person } = await open()
    expect((await person.steps()).status).toBe(401)
    await person.makePasskey(home)
    await person.signIn()
    const steps = (await person.steps()).json.steps as Array<{ id: string; done: boolean }>
    expect(steps.filter((one) => one.done).map((one) => one.id)).toEqual(['owner', 'mode'])
    // A session alone is not the passkey.
    const bare = await person.post('/v1/setup/jev', {
      values: { 'jev.key': 'FAKE-typesafe-key-123' },
    })
    expect(bare.status).toBe(403)
    // Nor is a passkey proved for another step.
    const asked = await person.post('/v1/setup/sentry/challenge', {})
    person.passkey.counter++
    const other = await person.post('/v1/setup/jev', {
      ceremony: asked.json.ceremony,
      assertion: person.passkey.prove({
        challenge: asked.json.options.challenge,
        origin: new URL(person.url).origin,
        rpId: asked.json.options.rpId,
        counter: person.passkey.counter,
      }),
      values: { 'jev.key': 'FAKE-typesafe-key-123' },
    })
    expect(other.status).toBe(403)
    expect(configOf(home).extensions?.jev).toBeUndefined()
  })

  it('keeps Sentry’s and Jev’s keys through the one write path, and writes down only that they are set', async () => {
    const { home, server, person } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const sentry = await person.prove('/v1/setup/sentry', '/v1/setup/sentry/challenge', {
      values: {
        'sentry.dsn': 'https://abc123@o1.ingest.sentry.example/42',
        'sentry.token': 'sntrys_FAKE_token_that_is_long_enough',
        'sentry.org': 'acme',
      },
    })
    expect(sentry.status).toBe(200)
    expect(sentry.json.applies).toBe('the next time the server starts')
    // How to start it again, read off this process: a test runs under no `tade-server` unit.
    expect(sentry.json.restart).toEqual({
      says: 'To use it now, stop the server where it runs (`tade server run`) and start it again the same way.',
      run: null,
    })
    const jev = await person.prove('/v1/setup/jev', '/v1/setup/jev/challenge', {
      values: { 'jev.key': 'FAKE-typesafe-key-123' },
    })
    expect(jev.status).toBe(200)
    const config = configOf(home)
    expect(config.telemetry.dsn).toBe('https://abc123@o1.ingest.sentry.example/42')
    expect(config.extensions.sentry).toEqual({
      token: 'sntrys_FAKE_token_that_is_long_enough',
      org: 'acme',
    })
    expect(config.extensions.jev.key).toBe('FAKE-typesafe-key-123')
    expect(statSync(join(home, 'config.yaml')).mode & 0o777).toBe(0o600)
    const said = await changes(server)
    expect(said.map((one) => one.path)).toEqual([
      'telemetry.dsn',
      'extensions.sentry.token',
      'extensions.sentry.org',
      'extensions.jev.key',
    ])
    expect(JSON.stringify(said)).not.toContain('FAKE')
    const steps = (await person.steps()).json.steps as Array<{ id: string; done: boolean }>
    expect(steps.find((one) => one.id === 'sentry')?.done).toBe(true)
    expect(steps.find((one) => one.id === 'jev')?.done).toBe(true)
    // Something that is not that step's, or not the shape of its key, is refused whole.
    const wrong = await person.prove('/v1/setup/jev', '/v1/setup/jev/challenge', {
      values: { 'sentry.org': 'acme' },
    })
    expect(wrong.status).toBe(400)
    const shape = await person.prove('/v1/setup/sentry', '/v1/setup/sentry/challenge', {
      values: { 'sentry.dsn': 'not a dsn' },
    })
    expect(shape.status).toBe(400)
  })

  it('keeps every webhook’s secret in one write, where the door reads it, and says which are held', async () => {
    const { home, server, person } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const SENTRY = 'f'.repeat(64)
    const SLACK = '8f742231b10e8888abcd99eeeeee85a5'
    const kept = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: {
        'hooks.sentry': SENTRY,
        'hooks.slack': SLACK,
        'hooks.linear': 'lin_wh_FAKEFAKEFAKEFAKEFAKE',
        'hooks.notion': 'secret_FAKEFAKEFAKEFAKEFAKEFAKE',
        'notion.token': 'ntn_FAKEFAKEFAKEFAKEFAKEFAKE',
      },
    })
    expect(kept.status).toBe(200)
    const config = configOf(home)
    expect(config.extensions.sentry.client_secret).toBe(SENTRY)
    expect(config.extensions.notion).toEqual({
      webhook_token: 'secret_FAKEFAKEFAKEFAKEFAKEFAKE',
      token: 'ntn_FAKEFAKEFAKEFAKEFAKEFAKE',
    })
    expect(config.extensions.intake).toEqual({
      slack_signing_secret: SLACK,
      linear_webhook_secret: 'lin_wh_FAKEFAKEFAKEFAKEFAKE',
    })
    const said = await changes(server)
    expect(said.map((one) => one.path)).toEqual([
      'extensions.sentry.client_secret',
      'extensions.intake.slack_signing_secret',
      'extensions.intake.linear_webhook_secret',
      'extensions.notion.webhook_token',
      'extensions.notion.token',
    ])
    expect(JSON.stringify(said)).not.toContain('FAKE')
    expect(JSON.stringify(said)).not.toContain(SENTRY)
    const answered = (await person.steps()).json
    expect(
      (answered.hooks as Array<{ source: string; set: boolean }>).map((one) => [
        one.source,
        one.set,
      ]),
    ).toEqual([
      ['sentry', true],
      ['github', false],
      ['slack', true],
      ['linear', true],
      ['notion', true],
      ['jira', false],
    ])
    // Not this step's, or not the shape of a secret, is refused whole.
    const other = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'jev.key': 'FAKE-typesafe-key-123' },
    })
    expect(other.status).toBe(400)
    const shape = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'hooks.sentry': 'not hex' },
    })
    expect(shape.status).toBe(400)
  })

  it('keeps Slack’s tokens beside its signing secret, where the server’s Slack reads them', async () => {
    const { home, server, person } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const guide = (await person.steps()).json.hooks.find(
      (one: Loose) => one.source === 'slack',
    ) as Loose
    expect(guide.tokens.map((one: Loose) => one.write)).toEqual(['slack.bot', 'slack.app'])
    expect(guide.how.join(' ')).toContain('$TADE_SLACK_BOT_TOKEN')
    expect(guide.how.join(' ')).toContain('$TADE_SLACK_APP_TOKEN')

    const BOT = 'xoxb-1111-2222-FAKEFAKEFAKE'
    const APP = 'xapp-1-A111-2222-FAKEFAKEFAKE'
    const kept = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'slack.bot': BOT, 'slack.app': APP },
    })
    expect(kept.status).toBe(200)
    expect(kept.json.applies).toBe('the next time the server starts')
    expect(configOf(home).extensions.intake).toEqual({
      slack_token: BOT,
      slack_app_token: APP,
    })
    expect(statSync(join(home, 'config.yaml')).mode & 0o777).toBe(0o600)
    const said = await changes(server)
    expect(said.map((one) => one.path)).toEqual([
      'extensions.intake.slack_token',
      'extensions.intake.slack_app_token',
    ])
    expect(JSON.stringify(said)).not.toContain('FAKE')
    const after = (await person.steps()).json.hooks.find(
      (one: Loose) => one.source === 'slack',
    ) as Loose
    expect(after.tokens.map((one: Loose) => one.set)).toEqual([true, true])

    // A token of the other kind, in either box, is refused whole.
    const swapped = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'slack.bot': APP },
    })
    expect(swapped.status).toBe(400)
    const other = await person.prove('/v1/setup/jev', '/v1/setup/jev/challenge', {
      values: { 'slack.app': APP },
    })
    expect(other.status).toBe(400)
  })

  it('keeps Linear’s agent app beside its webhook secret, and links to install it once its client ID is kept', async () => {
    const { home, server, person } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const linear = async () =>
      (await person.steps()).json.hooks.find((one: Loose) => one.source === 'linear') as Loose
    const before = await linear()
    expect(before.tokens.map((one: Loose) => [one.write, one.set])).toEqual([
      ['linear.client_id', false],
      ['linear.client_secret', false],
      ['linear.token', false],
    ])
    expect(before.how.join(' ')).toContain('$TADE_LINEAR_CLIENT_SECRET')
    expect(before.how.join(' ')).not.toContain('actor=app')

    const ID = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
    const SECRET = 'FAKE0f1e2d3c4b5a69788796a5b4c3d2e1'
    const kept = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'linear.client_id': ID, 'linear.client_secret': SECRET },
    })
    expect(kept.status).toBe(200)
    expect(configOf(home).extensions.intake).toEqual({
      linear_agent_client_id: ID,
      linear_agent_client_secret: SECRET,
    })
    expect(statSync(join(home, 'config.yaml')).mode & 0o777).toBe(0o600)
    const said = await changes(server)
    expect(said.map((one) => one.path)).toEqual([
      'extensions.intake.linear_agent_client_id',
      'extensions.intake.linear_agent_client_secret',
    ])
    expect(JSON.stringify(said)).not.toContain('FAKE')
    const after = await linear()
    expect(after.tokens.map((one: Loose) => one.set)).toEqual([true, true, false])
    expect(after.how.join(' ')).toContain(`client_id=${ID}`)
    expect(after.how.join(' ')).toContain('actor=app')

    // A personal API key is not the app's token, and is refused whole.
    const personal = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'linear.token': 'lin_api_FAKEFAKEFAKEFAKEFAKE' },
    })
    expect(personal.status).toBe(400)
  })

  it('keeps Jira’s account beside its webhook secret, and refuses a site that is not one', async () => {
    const { home, server, person } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const jira = async () =>
      (await person.steps()).json.hooks.find((one: Loose) => one.source === 'jira') as Loose
    const before = await jira()
    expect(before.tokens.map((one: Loose) => [one.write, one.set])).toEqual([
      ['jira.site', false],
      ['jira.email', false],
      ['jira.account', false],
      ['jira.token', false],
    ])
    expect(before.how.join(' ')).toContain('$TADE_JIRA_API_TOKEN')

    const TOKEN = 'ATATT3xFAKEFAKEFAKEFAKEFAKE'
    const kept = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: {
        'jira.site': 'https://acme.atlassian.net',
        'jira.email': 'tade@acme.test',
        'jira.account': '712020:0a1b2c3d-4e5f',
        'jira.token': TOKEN,
        'hooks.jira': 'jira-FAKE-webhook-secret',
      },
    })
    expect(kept.status).toBe(200)
    expect(configOf(home).extensions.intake).toEqual({
      jira_site: 'https://acme.atlassian.net',
      jira_email: 'tade@acme.test',
      jira_account_id: '712020:0a1b2c3d-4e5f',
      jira_api_token: TOKEN,
      jira_webhook_secret: 'jira-FAKE-webhook-secret',
    })
    // The secrets are not in what was written down; the site, email and id are names, and are.
    const said = JSON.stringify(await changes(server))
    expect(said).not.toContain('FAKE')
    expect(said).toContain('extensions.intake.jira_api_token')
    const after = await jira()
    expect(after.set).toBe(true)
    expect(after.tokens.map((one: Loose) => one.set)).toEqual([true, true, true, true])

    // A site over plain http, which a token would cross in the clear, is refused whole.
    const plain = await person.prove('/v1/setup/hooks', '/v1/setup/hooks/challenge', {
      values: { 'jira.site': 'http://acme.atlassian.net' },
    })
    expect(plain.status).toBe(400)
  })

  it('tries a model key once against its provider, and keeps it for the node only where it was taken', async () => {
    const { home, nodeHome, server, person, providers } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const refused = await person.prove('/v1/setup/models', '/v1/setup/models/challenge', {
      route: 'openrouter',
      value: 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEBAD',
    })
    expect(refused.status).toBe(422)
    expect(refused.json.why).toBe('openrouter.ai did not take that key (401)')
    expect(readNodeKeys(keysPath(nodeHome)).size).toBe(0)
    const taken = await person.prove('/v1/setup/models', '/v1/setup/models/challenge', {
      route: 'openrouter',
      value: 'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD',
    })
    expect(taken.status).toBe(200)
    expect(providers.asked.map((one) => one.url)).toEqual([
      'https://openrouter.ai/api/v1/key',
      'https://openrouter.ai/api/v1/key',
    ])
    expect(secretsFrom({}, keysPath(nodeHome))('openrouter')).toBe(
      'sk-or-v1-FAKEFAKEFAKEFAKEFAKEGOOD',
    )
    // A subscription's token is never tried from here: only its vendor's own program uses it.
    const subscription = await person.prove('/v1/setup/models', '/v1/setup/models/challenge', {
      route: 'subscription',
      value: 'sk-ant-oat01-FAKEFAKEFAKEFAKEFAKEFAKE',
    })
    expect(subscription.json).toEqual({ kept: true, tried: false })
    expect(providers.asked).toHaveLength(2)
    const steps = (await person.steps()).json.steps as Array<{ id: string; says: string }>
    expect(steps.find((one) => one.id === 'models')?.says).toBe(
      'keys for openrouter; subscriptions: Claude',
    )
    const said = await changes(server)
    expect(said.map((one) => [one.path, one.now])).toEqual([
      ['node.openrouter', 'set'],
      ['node.subscription', 'set'],
    ])
    expect(JSON.stringify(said)).not.toContain('FAKE')
  })

  it('keeps an OpenAI key for Codex on the key route, as the credential the egress route reads', async () => {
    const { home, nodeHome, person, providers } = await open()
    await person.makePasskey(home)
    await person.signIn()
    // The desk offers it, tried, from the one list it draws its choice from.
    const routes = (await person.steps()).json.routes as Array<{ route: string; tried: boolean }>
    expect(routes.find((one) => one.route === 'openai')?.tried).toBe(true)
    // Another vendor's `sk-` key is not an OpenAI key, and nothing is asked.
    const wrong = await person.prove('/v1/setup/models', '/v1/setup/models/challenge', {
      route: 'openai',
      value: 'sk-ant-api03-FAKEFAKEFAKEFAKEFAKEGOOD',
    })
    expect(wrong.status).toBe(400)
    expect(providers.asked).toHaveLength(0)
    const taken = await person.prove('/v1/setup/models', '/v1/setup/models/challenge', {
      route: 'openai',
      value: 'sk-proj-FAKE_FAKE-FAKEFAKEFAKEGOOD',
    })
    expect(taken.json).toEqual({ kept: true, tried: true })
    expect(providers.asked).toEqual([
      { url: 'https://api.openai.com/v1/models', key: 'sk-proj-FAKE_FAKE-FAKEFAKEFAKEGOOD' },
    ])
    expect(secretsFrom({}, keysPath(nodeHome))('openai')).toBe('sk-proj-FAKE_FAKE-FAKEFAKEFAKEGOOD')
    const steps = (await person.steps()).json.steps as Array<{ id: string; says: string }>
    expect(steps.find((one) => one.id === 'models')?.says).toBe('keys for openai')
  })

  it('makes a GitHub App with the manifest flow, the code exchanged once', async () => {
    const { home, server, person, github } = await open()
    await person.makePasskey(home)
    await person.signIn()
    const form = await person.prove('/v1/setup/github/form', '/v1/setup/github/challenge')
    expect(form.status).toBe(200)
    expect(form.json.url).toMatch(/^https:\/\/github\.example\/settings\/apps\/new\?state=/)
    const want = github.forms[0] as {
      state: string
      made: string
      hook: string | null
      writes?: boolean
    }
    expect(want.made).toBe(`${person.url}/setup/github/made`)
    // Made to write: the server's reviews go out as its bot (design §8.3).
    expect(want.writes).toBe(true)
    // On loopback there is no public name for GitHub to deliver to.
    expect(want.hook).toBeNull()
    const stray = await person.post('/v1/setup/github/made', { state: 'not-it', code: 'code-1' })
    expect(stray.status).toBe(404)
    expect(stray.json.why).toBe(
      'this server sent GitHub no such word, or it was more than ten minutes ago: make the app again',
    )
    const made = await person.post('/v1/setup/github/made', { state: want.state, code: 'code-1' })
    expect(made.status).toBe(201)
    expect(made.json.install).toMatch(
      /^https:\/\/github\.example\/apps\/tade-next\/installations\/new/,
    )
    const intake = configOf(home).extensions.intake
    expect(intake.github_app_id).toBe('4242')
    expect(intake.github_app_slug).toBe('tade-next')
    expect(intake.github_app_key).toContain('FAKE')
    // The same return again — a reload — is answered as made, and GitHub is not asked twice.
    const again = await person.post('/v1/setup/github/made', { state: want.state, code: 'code-1' })
    expect(again).toEqual(made)
    expect(github.exchanged).toBe(1)
    // Another code under the same word is not exchanged.
    expect(
      (await person.post('/v1/setup/github/made', { state: want.state, code: 'code-2' })).json,
    ).toEqual({ why: 'Tade (next) was made with this already' })
    // GitHub's install return carries no code: said as that, and a stray word
    // once the App is kept says it is kept, never that it was lost.
    expect(
      (await person.post('/v1/setup/github/made', { state: 'install-word', code: null })).json,
    ).toEqual({ why: 'GitHub sent no code back, so there is nothing to exchange' })
    expect(
      (await person.post('/v1/setup/github/made', { state: 'install-word', code: 'code-9' })).json
        .why,
    ).toContain('GitHub App tade-next is kept already')
    expect(github.exchanged).toBe(1)
    expect(statSync(join(home, 'github-making.json')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(home, 'github-making.json'), 'utf8')).not.toContain('FAKE')
    expect(JSON.stringify(await changes(server))).not.toContain('FAKE')
    const steps = (await person.steps()).json.steps as Array<{
      id: string
      says: string
      done: boolean
    }>
    expect(steps.find((one) => one.id === 'github')).toMatchObject({
      done: true,
      says: 'GitHub App tade-next',
    })
  })

  it('waits a second return on the first exchange, so GitHub is asked once', async () => {
    const { home, person, github } = await open()
    await person.makePasskey(home)
    await person.signIn()
    await person.prove('/v1/setup/github/form', '/v1/setup/github/challenge')
    const { state } = github.forms[0] as { state: string }
    let letGo = () => {}
    github.hold = new Promise<void>((resolve) => {
      letGo = resolve
    })
    const first = person.post('/v1/setup/github/made', { state, code: 'code-1' })
    // The first is with GitHub before the second is sent.
    await expect.poll(() => github.exchanged).toBe(1)
    const second = person.post('/v1/setup/github/made', { state, code: 'code-1' })
    letGo()
    const answers = await Promise.all([first, second])
    expect(answers.map((one) => one.status)).toEqual([201, 201])
    expect(answers[1]).toEqual(answers[0])
    expect(github.exchanged).toBe(1)
  })

  it('keeps the word when GitHub cannot be reached, says so, and makes it on a retry', async () => {
    const { home, person, github } = await open()
    await person.makePasskey(home)
    await person.signIn()
    await person.prove('/v1/setup/github/form', '/v1/setup/github/challenge')
    const { state } = github.forms[0] as { state: string }
    github.down = true
    const failed = await person.post('/v1/setup/github/made', { state, code: 'code-1' })
    expect(failed).toEqual({
      status: 502,
      json: { why: 'GitHub did not make it: could not reach github.example' },
    })
    expect(configOf(home).extensions?.intake?.github_app_id).toBeUndefined()
    github.down = false
    const made = await person.post('/v1/setup/github/made', { state, code: 'code-1' })
    expect(made.status).toBe(201)
    expect(configOf(home).extensions.intake.github_app_id).toBe('4242')
  })

  it('finishes a making across a restart, and answers its reload after another', async () => {
    const first = await open()
    await first.person.makePasskey(first.home)
    await first.person.signIn()
    await first.person.prove('/v1/setup/github/form', '/v1/setup/github/challenge')
    const { state } = first.github.forms[0] as { state: string }
    await first.server.close()
    // GitHub sends the browser back to a server that started again meanwhile.
    const second = await open({ ...first, passkey: first.person.passkey })
    await second.person.signIn()
    const made = await second.person.post('/v1/setup/github/made', { state, code: 'code-1' })
    expect(made.status).toBe(201)
    expect(made.json.name).toBe('Tade (next)')
    expect(configOf(first.home).extensions.intake.github_app_id).toBe('4242')
    await second.server.close()
    // And a reload of the return page after yet another restart says it was made.
    const third = await open({ ...first, passkey: first.person.passkey })
    await third.person.signIn()
    expect(await third.person.post('/v1/setup/github/made', { state, code: 'code-1' })).toEqual(
      made,
    )
    expect(first.github.exchanged).toBe(1)
  })

  it('lets a word GitHub never carried back go after ten minutes, and one that made an App ten after that', () => {
    const home = tmp('tade-github-making-')
    let now = 1_000_000
    const makings = new GithubMakings(home, () => now)
    const made = { name: 'Tade (next)', install: 'https://github.example/install' }
    makings.mint('never-back')
    makings.mint('back')
    now += MAKING_MS - 1
    return makings
      .finish('back', 'code-1', async () => made)
      .then(async (answer) => {
        expect(answer).toEqual({ ok: true, made })
        now += 2
        expect(await makings.finish('never-back', 'code-2', async () => made)).toMatchObject({
          status: 404,
        })
        // Made the moment before its word ran out, it answers for ten minutes from then.
        now += MAKING_MS - 3
        expect(await makings.finish('back', 'code-1', async () => made)).toEqual({
          ok: true,
          made,
        })
        now += 2
        expect(await makings.finish('back', 'code-1', async () => made)).toMatchObject({
          status: 404,
        })
      })
  })
})
