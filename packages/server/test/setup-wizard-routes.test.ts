import { mkdirSync, readFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { moveToTunnel, Setup, type SetupFacts, type SetupOptions } from '../src/setup.ts'
import { type SignInAsk, SignIns } from '../src/sign-in.ts'
import { readTunnel, TUNNEL_ENV } from '../src/tunnel.ts'
import { wizardOf } from '../src/wizard.ts'

// Setup's Address and Models (design §10.2) as `Setup` answers them, on its
// own over HTTP: a Cloudflare tunnel made from the desk, and a subscription
// signed in to in a box on this machine's node — what each refuses, and what
// each keeps and writes down. Cloudflare is a fake of its v4 API's envelope
// and the node a fake that answers the two sign-in verbs as `@tade/node` does;
// never a real account, token or subscription. The same two on a whole
// server are `setup-address-sign-in.test.ts`.

const CF_TOKEN = 'cf-FAKE-token-0123456789abcdefghijklmn'
const RUN_WITH = 'eyJhIjoiRkFLRSIsInQiOiJGQUtFIiwicyI6IkZBS0UifQ=='
/** Cloudflare's API as far as making a tunnel goes: one zone, nothing in it, and a token that must be this one. */
const cloudflare: typeof fetch = async (input, init) => {
  const url = new URL(String(input))
  const path = url.pathname.replace('/client/v4', '')
  const method = init?.method ?? 'GET'
  const ok = (result: unknown) => Response.json({ success: true, errors: [], result })
  if ((init?.headers as Record<string, string> | undefined)?.authorization !== `Bearer ${CF_TOKEN}`)
    return Response.json(
      { success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null },
      { status: 403 },
    )
  if (path === '/zones')
    return ok(
      url.searchParams.get('name') === 'example.com'
        ? [{ id: 'zone-1', name: 'example.com', account: { id: 'acct-1' } }]
        : [],
    )
  if (path === '/zones/zone-1/dns_records') return ok(method === 'GET' ? [] : { id: 'record-1' })
  if (path === '/accounts/acct-1/cfd_tunnel') return ok(method === 'GET' ? [] : { id: 'tunnel-1' })
  if (path.endsWith('/configurations')) return ok({ version: 1 })
  if (path.endsWith('/token')) return ok(RUN_WITH)
  return Response.json(
    { success: false, errors: [{ code: 7003, message: 'no route' }] },
    { status: 404 },
  )
}

/** This machine's node, answering `sign-in` and `sign-in-code`. */
function fakeNode() {
  const asked: string[] = []
  const bodies: unknown[] = []
  let account = 'claude'
  const ask = (async (verb: string, body: unknown) => {
    asked.push(verb)
    bodies.push(body)
    if (verb === 'sign-in') {
      account = (body as { account: string }).account
      return { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/x' }
    }
    // The name the node keeps it under is its account's vendor's.
    if ((body as { code: string }).code === 'good#s')
      return { kept: account === 'claude' ? 'subscription' : 'subscription.openai' }
    throw new Error('claude setup-token ended (1) before a token: OAuth error')
  }) as SignInAsk
  return { ask, asked, bodies }
}

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

/** `Setup` behind a listener, signed in as the owner, whose passkey holds for a body carrying `{}`. */
async function desk(given: Partial<SetupOptions> = {}) {
  const home = tmp('tade-setup-routes-')
  const lines: EventInput[] = []
  const setup = new Setup({
    home,
    origin: () => 'http://127.0.0.1:7480',
    nodeHome: join(home, 'node'),
    fetch: cloudflare,
    append: async (line) => lines.push(line),
    signedIn: () => 'u_owner',
    passkey: () => true,
    mode: () => 'personal',
    ...given,
  })
  const http = createServer((req, res) => {
    void setup.route(req, res, new URL(req.url ?? '/', 'http://desk')).then((answered) => {
      if (!answered) res.writeHead(404).end()
    })
  })
  open.push(http)
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`
  const post = async (path: string, body: Record<string, unknown>) => {
    const answer = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
  }
  const get = async (path: string) => {
    const answer = await fetch(`${url}${path}`)
    return { status: answer.status, json: (await answer.json()) as Record<string, unknown> }
  }
  return { home, lines, post, get }
}

describe('the webhooks step, a token Notion delivered', () => {
  it('is shown in Notion’s guide to the signed-in owner, as the server kept it', async () => {
    const token = `secret_${'Vf2'.repeat(15)}`
    const { get } = await desk({ offered: (source) => (source === 'notion' ? token : null) })
    const answered = await get('/v1/setup')
    expect(answered.status).toBe(200)
    const notion = (
      answered.json as { wizard: { apps: { id: string; offered: string | null }[] } }
    ).wizard.apps.find((one) => one.id === 'notion')
    expect(notion?.offered).toBe(token)
  })

  it('is asked of nobody signed out', async () => {
    const { get } = await desk({ signedIn: () => null, offered: () => 'secret_x' })
    expect((await get('/v1/setup')).status).toBe(401)
  })
})

describe('Address, a tunnel made on the desk', () => {
  it('needs a listener to deliver to', async () => {
    const none = await desk()
    const refused = await none.post('/v1/setup/address/tunnel', {
      name: 'tade.example.com',
      token: CF_TOKEN,
    })
    expect(refused).toEqual({
      status: 409,
      json: { why: 'this server has no listener for a tunnel to deliver to' },
    })
    expect(readTunnel(none.home)).toBeNull()
    expect(none.lines).toEqual([])
  })

  it('says Cloudflare’s refusal in its words and keeps nothing', async () => {
    const here = await desk({ serves: 'http://127.0.0.1:7480' })
    const wrong = await here.post('/v1/setup/address/tunnel', {
      name: 'tade.example.com',
      token: 'cf-WRONG-token-0123456789abcdefghijklmn',
    })
    expect(wrong.status).toBe(422)
    expect(wrong.json.why).toMatch(
      /^Cloudflare would not find the zone .*Authentication error \(10000\)/,
    )
    const quick = await here.post('/v1/setup/address/tunnel', {
      name: 'abc.trycloudflare.com',
      token: CF_TOKEN,
    })
    expect(quick.status).toBe(422)
    expect(quick.json.why).toContain('quick tunnel')
    expect(readTunnel(here.home)).toBeNull()
    expect(here.lines).toEqual([])
  })

  it('makes it, keeps its token apart, writes the change down without it and answers the line that moves to it', async () => {
    const here = await desk({ serves: 'http://127.0.0.1:7480' })
    const made = await here.post('/v1/setup/address/tunnel', {
      name: ' Tade.Example.com ',
      token: ` ${CF_TOKEN} `,
    })
    expect(made).toEqual({
      status: 201,
      json: { name: 'tade.example.com', run: moveToTunnel('tade.example.com') },
    })
    expect(readTunnel(here.home)).toEqual({
      name: 'tade.example.com',
      tunnel: 'tunnel-1',
      account: 'acct-1',
      zone: 'zone-1',
    })
    expect(here.lines).toEqual([
      {
        type: 'config_changed',
        actor: 'u_owner',
        detail: { path: 'tunnel', was: '', now: 'tade.example.com', by: 'desk' },
      },
    ])
    expect(JSON.stringify(here.lines)).not.toContain(RUN_WITH)
    expect(JSON.stringify(here.lines)).not.toContain(CF_TOKEN)
    expect(readFileSync(join(here.home, TUNNEL_ENV), 'utf8')).toBe(`TUNNEL_TOKEN=${RUN_WITH}\n`)
  })

  it('makes it with nothing pasted once signed in to Cloudflare, with the zone’s token its certificate carries', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs')
    const here = await desk({ serves: 'http://127.0.0.1:7480' })
    // Not signed in: said, and nothing asked of Cloudflare.
    const before = await here.post('/v1/setup/address/tunnel', {
      name: 'tade.example.com',
      login: true,
    })
    expect(before).toMatchObject({
      status: 422,
      json: { why: expect.stringContaining('sign in to Cloudflare first') },
    })
    // What `cloudflared tunnel login` leaves: a certificate carrying the zone's API token.
    mkdirSync(join(here.home, 'cloudflared'), { recursive: true })
    writeFileSync(
      join(here.home, 'cloudflared', 'cert.pem'),
      [
        '-----BEGIN ARGO TUNNEL TOKEN-----',
        Buffer.from(
          JSON.stringify({ zoneID: 'zone-1', accountID: 'acct-1', apiToken: CF_TOKEN }),
        ).toString('base64'),
        '-----END ARGO TUNNEL TOKEN-----',
        '',
      ].join('\n'),
    )
    expect((await here.post('/v1/setup/address/login/state', {})).json).toMatchObject({
      state: 'done',
    })
    const made = await here.post('/v1/setup/address/tunnel', {
      name: 'tade.example.com',
      login: true,
    })
    expect(made).toEqual({
      status: 201,
      json: { name: 'tade.example.com', run: moveToTunnel('tade.example.com') },
    })
    expect(readFileSync(join(here.home, TUNNEL_ENV), 'utf8')).toBe(`TUNNEL_TOKEN=${RUN_WITH}\n`)
    expect(JSON.stringify(here.lines)).not.toContain(CF_TOKEN)
  })

  it('says, until the server has moved to it, the line that moves it there', () => {
    const facts: SetupFacts = {
      passkey: true,
      mode: 'personal',
      origin: 'http://localhost:7480',
      github: null,
      models: [],
      sentry: { dsn: false, token: false },
      jev: false,
      hooks: {
        github: false,
        slack: false,
        linear: false,
        sentry: false,
        notion: false,
        jira: false,
      },
      tunnel: 'tade.example.com',
    }
    const address = (origin: string) => wizardOf({ ...facts, origin })
    const before = address('http://localhost:7480')
    expect(before.address.run).toBe(moveToTunnel('tade.example.com'))
    expect(before.rows.find((one) => one.id === 'address')).toMatchObject({
      done: false,
      summary: 'Tunnel for tade.example.com made · one command left',
    })
    const moved = address('https://tade.example.com')
    expect(moved.address.run).toBeNull()
    expect(moved.rows.find((one) => one.id === 'address')).toMatchObject({
      done: true,
      summary: 'tade.example.com',
    })
  })
})

describe('Models, a subscription signed in to in a box', () => {
  it('says so where there is no node to sign in from', async () => {
    const nobody = await desk()
    for (const path of [
      '/v1/setup/models/sign-in',
      '/v1/setup/models/sign-in/code',
      '/v1/setup/models/sign-in/state',
    ])
      expect(await nobody.post(path, {})).toEqual({
        status: 409,
        json: { why: 'the server knows of no node on this machine to sign in from' },
      })
  })

  it('signs a team member in to their own seat, kept as theirs, and nobody else on a personal server', async () => {
    const node = fakeNode()
    const roles: Record<string, 'owner' | 'member' | 'viewer'> = {
      u_1: 'owner',
      u_2: 'member',
      u_3: 'viewer',
    }
    let who = 'u_2'
    const team = await desk({
      mode: () => 'team',
      signedIn: () => who,
      roleOf: (user) => roles[user] ?? null,
      signIns: new SignIns({ node: async () => node.ask }),
    })
    expect((await team.post('/v1/setup/models/sign-in', {})).status).toBe(200)
    // A member's seat is theirs (`subscription:u_2`), never the owner's.
    expect(node.bodies.at(-1)).toEqual({ account: 'claude', person: 'u_2' })
    who = 'u_1'
    expect((await team.post('/v1/setup/models/sign-in', {})).status).toBe(200)
    expect(node.bodies.at(-1)).toEqual({ account: 'claude', person: null })
    who = 'u_3'
    expect(await team.post('/v1/setup/models/sign-in', {})).toEqual({
      status: 403,
      json: { why: 'a viewer reads, and sets nothing up' },
    })
    // On a personal server only its owner signs in.
    const personal = await desk({
      signedIn: () => 'u_2',
      roleOf: (user) => roles[user] ?? null,
      signIns: new SignIns({ node: async () => node.ask }),
    })
    expect(await personal.post('/v1/setup/models/sign-in', {})).toEqual({
      status: 403,
      json: { why: 'a personal server signs in its owner alone' },
    })
    expect(node.asked.filter((verb) => verb === 'sign-in')).toHaveLength(2)
  })

  it('begins at the press, carries the code back once, and writes it down without the token', async () => {
    const node = fakeNode()
    const here = await desk({ signIns: new SignIns({ node: async () => node.ask }) })
    const begun = await here.post('/v1/setup/models/sign-in', {})
    expect(begun.status).toBe(200)
    expect(begun.json.link).toBe('https://claude.ai/oauth/x')
    const handle = begun.json.handle as string
    // Its stage is asked only while its code is being finished.
    expect(await here.post('/v1/setup/models/sign-in/state', { handle })).toEqual({
      status: 422,
      json: { why: 'nothing is finishing by that' },
    })

    const done = await here.post('/v1/setup/models/sign-in/code', { handle, code: ' good#s ' })
    expect(done).toEqual({ status: 200, json: { kept: true } })
    // The sign-in, written down; the model defaults a fresh server is given come after it (`model-defaults.ts`).
    expect(here.lines.filter((one) => String(one.detail?.path).startsWith('node.'))).toEqual([
      {
        type: 'config_changed',
        actor: 'u_owner',
        detail: { path: 'node.subscription', was: '', now: 'set', by: 'desk' },
      },
    ])
    // Good once: the node's words, and nobody's handle twice.
    const again = await here.post('/v1/setup/models/sign-in/code', { handle, code: 'good#s' })
    expect(again).toEqual({
      status: 422,
      json: { why: 'nothing is signing in by that: begin again' },
    })
    const refused = (await here.post('/v1/setup/models/sign-in', {})).json.handle
    expect(
      await here.post('/v1/setup/models/sign-in/code', { handle: refused, code: 'stale#s' }),
    ).toEqual({
      status: 422,
      json: { why: 'claude setup-token ended (1) before a token: OAuth error' },
    })
    // Nothing more written down for a refusal: the one sign-in and the defaults it gave.
    expect(here.lines.filter((one) => String(one.detail?.path).startsWith('node.'))).toHaveLength(1)
    // Claude's sign-in unless another account is named.
    expect(node.bodies[0]).toEqual({ account: 'claude', person: null })
  })

  it('signs in to the account asked for, and writes down the vendor’s name it was kept under', async () => {
    const node = fakeNode()
    const here = await desk({ signIns: new SignIns({ node: async () => node.ask }) })
    expect(await here.post('/v1/setup/models/sign-in', { account: 'No Such!' })).toEqual({
      status: 400,
      json: { why: 'malformed' },
    })
    // Only what a boxed agent runs on: a removed harness's name is no account.
    expect(await here.post('/v1/setup/models/sign-in', { account: 'pi' })).toEqual({
      status: 400,
      json: { why: 'there is no sign-in for pi on the desk' },
    })
    expect(node.asked).toEqual([])
    const begun = await here.post('/v1/setup/models/sign-in', { account: 'chatgpt' })
    expect(node.bodies.at(-1)).toEqual({ account: 'chatgpt', person: null })
    const handle = begun.json.handle as string
    expect(await here.post('/v1/setup/models/sign-in/code', { handle, code: 'good#s' })).toEqual({
      status: 200,
      json: { kept: true },
    })
    // The sign-in, written down; the model defaults a fresh server is given come after it (`model-defaults.ts`).
    expect(here.lines.filter((one) => String(one.detail?.path).startsWith('node.'))).toEqual([
      {
        type: 'config_changed',
        actor: 'u_owner',
        detail: { path: 'node.subscription.openai', was: '', now: 'set', by: 'desk' },
      },
    ])
  })

  it('reads a desk loaded before the accounts were named: a harness it once signed in through is its account', async () => {
    const node = fakeNode()
    const here = await desk({ signIns: new SignIns({ node: async () => node.ask }) })
    await here.post('/v1/setup/models/sign-in', { harness: 'codex' })
    expect(node.bodies.at(-1)).toEqual({ account: 'chatgpt', person: null })
    await here.post('/v1/setup/models/sign-in', { harness: 'claude-code' })
    expect(node.bodies.at(-1)).toEqual({ account: 'claude', person: null })
  })
})

describe('step 5, a person’s own key on a team’s server', () => {
  const KEY = 'sk-ant-api03-FAKE-own-key-0123456789'
  const taken: typeof fetch = async () => new Response('{}', { status: 200 })
  const roles: Record<string, 'owner' | 'admin' | 'member'> = {
    u_1: 'owner',
    u_2: 'member',
    u_4: 'admin',
  }

  it('keeps a member’s own key as theirs, and refuses them the team’s', async () => {
    let who = 'u_2'
    const team = await desk({
      mode: () => 'team',
      fetch: taken,
      signedIn: () => who,
      roleOf: (user) => roles[user] ?? null,
    })
    // The node's home, where its keys are kept, as a node on this machine has one.
    mkdirSync(join(team.home, 'node'), { recursive: true })
    const keys = () => readFileSync(join(team.home, 'node', 'keys.env'), 'utf8')
    expect(
      await team.post('/v1/setup/models', {
        route: 'anthropic',
        value: KEY,
        mine: true,
      }),
    ).toEqual({ status: 200, json: { kept: true, tried: true } })
    expect(keys()).toBe(`TADE_NODE_KEY_ANTHROPIC_U_2=${KEY}\n`)
    // Written down by name, never the key.
    expect(team.lines.at(-1)).toMatchObject({
      type: 'config_changed',
      actor: 'u_2',
      detail: { path: 'node.anthropic:u_2', was: '', now: 'set' },
    })
    expect(JSON.stringify(team.lines)).not.toContain(KEY)
    expect(await team.post('/v1/setup/models', { route: 'anthropic', value: KEY })).toEqual({
      status: 403,
      json: {
        why: 'a member keeps only their own key and their own seat: the server’s setup is an admin’s',
      },
    })
    // An admin keeps the team's; nobody keeps a team subscription.
    who = 'u_4'
    expect((await team.post('/v1/setup/models', { route: 'anthropic', value: KEY })).status).toBe(
      200,
    )
    expect(keys()).toContain(`TADE_NODE_KEY_ANTHROPIC=${KEY}`)
    expect(
      (
        await team.post('/v1/setup/models', {
          route: 'subscription',
          value: 'sk-ant-oat01-FAKE-token-0123456789abcdefghij',
        })
      ).status,
    ).toBe(409)
    // The owner's key is the server's own.
    who = 'u_1'
    expect(
      (
        await team.post('/v1/setup/models', {
          route: 'anthropic',
          value: KEY,
          mine: true,
        })
      ).status,
    ).toBe(409)
    // Taken away again by its person.
    who = 'u_2'
    expect(
      await team.post('/v1/setup/models', { route: 'anthropic', value: '', mine: true }),
    ).toEqual({ status: 200, json: { kept: false } })
    expect(keys()).not.toContain('ANTHROPIC_U_2')
  })

  it('keeps nobody’s own key on a personal server', async () => {
    const personal = await desk({ fetch: taken })
    expect(
      await personal.post('/v1/setup/models', {
        route: 'anthropic',
        value: KEY,
        mine: true,
      }),
    ).toEqual({
      status: 409,
      json: { why: 'a personal server keeps its owner’s keys alone: leave out mine' },
    })
  })
})
