import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeDeviceKey } from '@tade/protocol/keys'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { SoftAuthenticator } from '../../web/test/authenticator.ts'
import { keysPath, readNodeKeys, writeNodeKey } from '../src/node-keys.ts'
import { Server } from '../src/server.ts'
import { type SignInAsk, SignIns } from '../src/sign-in.ts'

// Setup's Address and Models on a real server over HTTP (design §10.2): a named
// Cloudflare tunnel made from the desk, and the owner's subscription signed
// in to in a box on this machine's node — Claude's, or ChatGPT's for Codex.
// Cloudflare is a fake of its v4 API and the node a fake that answers the two
// sign-in verbs as `@tade/node` does (whose own half runs a fake `claude
// setup-token` in a box: `packages/node/test/sign-in.test.ts`) — never a
// real account, token or subscription.

// biome-ignore lint/suspicious/noExplicitAny: JSON answers, read field by field as the test reads them
type Loose = any

const CF_TOKEN = 'cf-FAKE-token-0123456789abcdefghijklmn'
const RUN_WITH = 'eyJhIjoiRkFLRSIsInQiOiJGQUtFIiwicyI6IkZBS0UifQ=='
const OAT = 'sk-ant-oat01-FAKEfakeFAKE_token-0123456789abcdef'
/** What the node keeps of a Codex sign-in: `auth.json`, as one line. */
const CODEX_AUTH = JSON.stringify({ tokens: { access_token: 'at', refresh_token: 'rt_FAKE' } })

/** The person, with their passkey, at the desk. */
class Person {
  readonly passkey = new SoftAuthenticator(-7)
  token = ''
  readonly url: string
  constructor(url: string) {
    this.url = url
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
  async steps(): Promise<Loose[]> {
    const response = await fetch(new URL('/v1/setup', this.url), {
      headers: { authorization: `Bearer ${this.token}` },
    })
    return ((await response.json()) as Loose).wizard.rows
  }
  /** What the Address row's screen is told, where the tunnel's line is. */
  async address(): Promise<Loose> {
    const response = await fetch(new URL('/v1/setup', this.url), {
      headers: { authorization: `Bearer ${this.token}` },
    })
    return ((await response.json()) as Loose).wizard.address
  }
  private ceremony(options: Loose) {
    return {
      challenge: options.challenge as string,
      origin: new URL(this.url).origin,
      rpId: (options.rp?.id ?? options.rpId) as string,
    }
  }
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
  async setUp(home: string): Promise<void> {
    const setup = /#k=(.+)$/.exec(readFileSync(join(home, 'setup-url'), 'utf8').trim())?.[1]
    const asked = await this.post('/v1/owner/passkey/options', { setup }, '')
    await this.post(
      '/v1/owner/passkey',
      {
        setup,
        ceremony: asked.json.ceremony,
        credential: this.passkey.make(this.ceremony(asked.json.options)),
      },
      '',
    )
    const signed = await this.prove('/v1/desk/passkey', '/v1/desk/passkey/options', {
      key: makeDeviceKey().publicKey,
      label: 'a browser',
    })
    this.token = signed.json.token as string
  }

  /** A write as the signed-in session: no act asks for the passkey again (the two doors). */
  act(path: string, body: Record<string, unknown> = {}) {
    return this.post(path, body)
  }
}

/** Cloudflare's v4 API, holding the zone example.com and nothing at the name. */
function fakeCloudflare() {
  const heard: string[] = []
  const ok = (result: unknown) => Response.json({ success: true, errors: [], messages: [], result })
  const fetchFake = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const path = url.pathname.replace('/client/v4', '')
    const method = init?.method ?? 'GET'
    heard.push(`${method} ${path}`)
    if (
      (init?.headers as Record<string, string> | undefined)?.authorization !== `Bearer ${CF_TOKEN}`
    )
      return Response.json(
        { success: false, errors: [{ code: 10000, message: 'Authentication error' }] },
        { status: 403 },
      )
    if (path === '/zones')
      return ok(
        url.searchParams.get('name') === 'example.com'
          ? [{ id: 'z', name: 'example.com', account: { id: 'a' } }]
          : [],
      )
    if (method === 'GET' && path.endsWith('/dns_records')) return ok([])
    if (method === 'GET' && path.endsWith('/cfd_tunnel')) return ok([])
    if (method === 'POST' && path.endsWith('/cfd_tunnel')) return ok({ id: 'tunnel-1' })
    if (path.endsWith('/token')) return ok(RUN_WITH)
    return ok({})
  }) as typeof fetch
  return { fetch: fetchFake, heard }
}

/** This machine's node, as far as signing in goes: it keeps the token in the node's keys, as `@tade/node` does. */
function fakeNode(nodeHome: string) {
  const ask = (async (verb: string, body: Loose) => {
    if (verb === 'sign-in')
      return body.account === 'chatgpt'
        ? {
            id: 'signin-0123456789ac',
            link: 'https://auth.openai.com/codex/device',
            code: 'FAKE-0K7Q2',
          }
        : { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/authorize?state=s' }
    // A device sign-in is given no code: it finishes once the person entered its own on the page.
    if (body.id === 'signin-0123456789ac') {
      if ('code' in body) throw new Error('this sign-in takes no code')
      writeNodeKey(keysPath(nodeHome), 'subscription.openai', CODEX_AUTH)
      return { kept: 'subscription.openai' }
    }
    if (body.code !== 'good#s')
      throw new Error('claude setup-token ended (1) before a token: OAuth error')
    writeNodeKey(keysPath(nodeHome), 'subscription', OAT)
    return { kept: 'subscription' }
  }) as SignInAsk
  return ask
}

const running: Server[] = []
afterEach(async () => {
  for (const one of running.splice(0)) await one.close().catch(() => {})
})

async function open() {
  const home = tmp('tade-server-step3-')
  const nodeHome = tmp('tade-server-step5-node-')
  const cloudflare = fakeCloudflare()
  const server = await Server.open({
    home,
    socket: false,
    journal: { batch: { events: 64, ms: 1 } },
    link: {
      port: 0,
      setup: {
        nodeHome,
        fetch: cloudflare.fetch,
        signIns: new SignIns({ node: async () => fakeNode(nodeHome) }),
      },
    },
  })
  running.push(server)
  const person = new Person(`http://127.0.0.1:${server.port}`)
  await person.setUp(home)
  const changes = async () =>
    (
      await server.journal.range({ where: { types: ['config_changed'] }, order: 'asc', limit: 100 })
    ).map((one) => one.detail)
  return { home, nodeHome, server, person, cloudflare, changes }
}

describe('Address, a Cloudflare tunnel made on the desk', () => {
  it('makes the tunnel for the signed-in owner, keeps its token apart, and says the line that moves to it', async () => {
    const { home, server, person, cloudflare, changes } = await open()
    const address = () => person.steps().then((steps) => steps.find((one) => one.id === 'address'))
    expect(await address()).toMatchObject({ done: false, summary: 'This machine only' })

    // Not for anybody who is not signed in: the session is the passkey login.
    expect(
      (
        await person.post(
          '/v1/setup/address/tunnel',
          { name: 'tade.example.com', token: CF_TOKEN },
          '',
        )
      ).status,
    ).toBe(401)
    expect(cloudflare.heard).toEqual([])

    const refused = await person.act('/v1/setup/address/tunnel', {
      name: 'tade.example.com',
      token: 'cf-WRONG-token-0123456789abcdefghijklmn',
    })
    expect(refused.status).toBe(422)
    expect(refused.json.why).toContain('Authentication error')
    expect(existsSync(join(home, 'tunnel.env'))).toBe(false)

    const made = await person.act('/v1/setup/address/tunnel', {
      name: 'Tade.Example.com',
      token: CF_TOKEN,
    })
    expect(made.status).toBe(201)
    expect(made.json).toEqual({
      name: 'tade.example.com',
      run: 'sudo sh server-install.sh --origin https://tade.example.com --tunnel',
    })
    // The tunnel delivers to this server's own listener.
    expect(readFileSync(join(home, 'tunnel.env'), 'utf8')).toBe(`TUNNEL_TOKEN=${RUN_WITH}\n`)
    expect(JSON.stringify(made.json)).not.toContain(RUN_WITH)
    // Still not done: the server is reached where it was until the install moves it.
    expect(await address()).toMatchObject({ done: false })
    expect((await person.address()).run).toContain('--origin https://tade.example.com --tunnel')
    expect(await changes()).toContainEqual({
      path: 'tunnel',
      was: '',
      now: 'tade.example.com',
      by: 'desk',
    })
    expect(JSON.stringify(await changes())).not.toContain(RUN_WITH)
    expect(server.port).toBeGreaterThan(0)
  })
})

describe('Models, signing in to a subscription in a box', () => {
  it('hands on the node’s link, carries the code back, and never sees the token', async () => {
    const { nodeHome, person, changes } = await open()
    // Nobody signed in begins nothing; signed in, the session is the whole of it (the two doors).
    const bare = await person.post('/v1/setup/models/sign-in', {}, '')
    expect(bare.status).toBe(401)

    const begun = await person.act('/v1/setup/models/sign-in')
    expect(begun.status).toBe(200)
    expect(begun.json.link).toBe('https://claude.ai/oauth/authorize?state=s')
    const wrong = await person.post('/v1/setup/models/sign-in/code', {
      handle: begun.json.handle,
      code: 'stale#s',
    })
    expect(wrong.status).toBe(422)
    expect(wrong.json.why).toContain('OAuth error')
    // That sign-in is over: its handle finds nothing.
    const again = await person.post('/v1/setup/models/sign-in/code', {
      handle: begun.json.handle,
      code: 'good#s',
    })
    expect(again.json.why).toContain('begin again')

    const second = await person.act('/v1/setup/models/sign-in')
    const done = await person.post('/v1/setup/models/sign-in/code', {
      handle: second.json.handle,
      code: 'good#s',
    })
    expect(done.status).toBe(200)
    expect(done.json).toEqual({ kept: true })
    expect(readNodeKeys(keysPath(nodeHome)).get('TADE_NODE_KEY_SUBSCRIPTION')).toBe(OAT)
    const models = (await person.steps()).find((one) => one.id === 'models')
    expect(models).toMatchObject({ done: true, summary: 'Claude subscription' })
    expect(await changes()).toContainEqual({
      path: 'node.subscription',
      was: '',
      now: 'set',
      by: 'desk',
    })
    expect(JSON.stringify(await changes())).not.toContain('sk-ant')
  })
})

describe('Models, signing in to a ChatGPT subscription in a box', () => {
  it('offers Claude and ChatGPT, hands on the link and the code to enter there, and shows the sign-in kept', async () => {
    const { nodeHome, person, changes } = await open()
    const said = await fetch(new URL('/v1/setup', person.url), {
      headers: { authorization: `Bearer ${person.token}` },
    }).then((response) => response.json() as Promise<Loose>)
    expect(said.signIns).toEqual([
      { account: 'claude', title: 'Claude' },
      { account: 'chatgpt', title: 'ChatGPT' },
    ])
    const nobody = await person.act('/v1/setup/models/sign-in', {
      account: 'pi',
    })
    expect(nobody.status).toBe(400)

    const begun = await person.act('/v1/setup/models/sign-in', {
      account: 'chatgpt',
    })
    expect(begun.status).toBe(200)
    expect(begun.json).toMatchObject({
      link: 'https://auth.openai.com/codex/device',
      code: 'FAKE-0K7Q2',
    })
    // Finished with no code: the person entered it on OpenAI's page.
    const done = await person.post('/v1/setup/models/sign-in/code', { handle: begun.json.handle })
    expect(done.status).toBe(200)
    expect(done.json).toEqual({ kept: true })
    expect(readNodeKeys(keysPath(nodeHome)).get('TADE_NODE_KEY_SUBSCRIPTION_OPENAI')).toBe(
      CODEX_AUTH,
    )
    const models = (await person.steps()).find((one) => one.id === 'models')
    expect(models).toMatchObject({ done: true, summary: 'ChatGPT subscription' })
    expect(await changes()).toContainEqual({
      path: 'node.subscription.openai',
      was: '',
      now: 'set',
      by: 'desk',
    })
    expect(JSON.stringify(await changes())).not.toContain('rt_FAKE')
  })
})
