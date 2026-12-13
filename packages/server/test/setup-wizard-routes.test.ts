import { readFileSync } from 'node:fs'
import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { EventInput } from '@tade/core/events'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  moveToTunnel,
  Setup,
  type SetupFacts,
  type SetupOptions,
  setupSteps,
} from '../src/setup.ts'
import { type SignInAsk, SignIns } from '../src/sign-in.ts'
import { readTunnel, TUNNEL_ENV } from '../src/tunnel.ts'

// The wizard's steps 3 and 5 (design §10.2) as `Setup` answers them, on its
// own over HTTP: a Cloudflare tunnel made from the desk, and a subscription
// signed in to in a box on this machine's node — what each refuses, and what
// each keeps and writes down. Cloudflare is a fake of its v4 API's envelope
// and the node a fake that answers the two sign-in verbs as `@tade/node` does;
// never a real account, token or subscription. The same two steps on a whole
// server are `setup-address-sign-in.test.ts`.

const CF_TOKEN = 'cf-FAKE-token-0123456789abcdefghijklmn'
const RUN_WITH = 'eyJhIjoiRkFLRSIsInQiOiJGQUtFIiwicyI6IkZBS0UifQ=='
const PROVED = { ceremony: 'proved', assertion: {} }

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
  let harness = 'claude-code'
  const ask = (async (verb: string, body: unknown) => {
    asked.push(verb)
    bodies.push(body)
    if (verb === 'sign-in') {
      harness = (body as { harness: string }).harness
      return { id: 'signin-0123456789ab', link: 'https://claude.ai/oauth/x' }
    }
    // The name the node keeps it under is its harness's vendor's.
    if ((body as { code: string }).code === 'good#s')
      return { kept: harness === 'claude-code' ? 'subscription' : 'subscription.openai' }
    throw new Error('claude setup-token ended (1) before a token: OAuth error')
  }) as SignInAsk
  return { ask, asked, bodies }
}

const open: HttpServer[] = []
afterEach(async () => {
  for (const one of open.splice(0)) await new Promise((done) => one.close(done))
})

/** `Setup` behind a listener, signed in as the owner, whose passkey holds for a body carrying `PROVED`. */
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
    challengeFor: () => null,
    proveFor: async (ceremony, _assertion, act) =>
      ceremony === 'proved' ? null : `not approved for ${act}`,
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
    const notion = (answered.json.hooks as { source: string; how: string[] }[]).find(
      (one) => one.source === 'notion',
    )
    expect(notion?.how.join(' ')).toContain(token)
  })

  it('is asked of nobody signed out', async () => {
    const { get } = await desk({ signedIn: () => null, offered: () => 'secret_x' })
    expect((await get('/v1/setup')).status).toBe(401)
  })
})

describe('step 3, a tunnel made on the desk', () => {
  it('needs the owner’s passkey and a listener to deliver to', async () => {
    const none = await desk()
    expect((await none.post('/v1/setup/address/tunnel', { name: 'tade.example.com' })).status).toBe(
      403,
    )
    const refused = await none.post('/v1/setup/address/tunnel', {
      ...PROVED,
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
      ...PROVED,
      name: 'tade.example.com',
      token: 'cf-WRONG-token-0123456789abcdefghijklmn',
    })
    expect(wrong.status).toBe(422)
    expect(wrong.json.why).toMatch(
      /^Cloudflare would not find the zone .*Authentication error \(10000\)/,
    )
    const quick = await here.post('/v1/setup/address/tunnel', {
      ...PROVED,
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
      ...PROVED,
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

  it('says, until the server has moved to it, the line that moves it there', () => {
    const facts: SetupFacts = {
      passkey: true,
      mode: 'personal',
      origin: 'http://localhost:7480',
      github: null,
      models: [],
      sentry: { dsn: false, token: false },
      jev: false,
      hooks: { github: false, slack: false, linear: false, sentry: false, notion: false },
      tunnel: 'tade.example.com',
    }
    const address = (origin: string) =>
      setupSteps({ ...facts, origin }).find((one) => one.id === 'address')
    expect(address('http://localhost:7480')).toMatchObject({
      done: false,
      says: expect.stringContaining(moveToTunnel('tade.example.com')),
    })
    expect(address('https://tade.example.com')).toEqual(
      expect.objectContaining({
        done: true,
        says: 'https://tade.example.com, through a Cloudflare tunnel',
      }),
    )
  })
})

describe('step 5, a subscription signed in to in a box', () => {
  it('says so where there is no node to sign in from, and in team mode', async () => {
    const nobody = await desk()
    for (const path of [
      '/v1/setup/models/sign-in',
      '/v1/setup/models/sign-in/code',
      '/v1/setup/models/sign-in/state',
    ])
      expect(await nobody.post(path, PROVED)).toEqual({
        status: 409,
        json: { why: 'the server knows of no node on this machine to sign in from' },
      })
    const node = fakeNode()
    const team = await desk({
      mode: () => 'team',
      signIns: new SignIns({ node: async () => node.ask }),
    })
    expect(await team.post('/v1/setup/models/sign-in', PROVED)).toEqual({
      status: 409,
      json: { why: 'team mode takes keys only: a subscription is one person’s' },
    })
    expect(node.asked).toEqual([])
  })

  it('begins with the passkey, carries the code back once, and writes it down without the token', async () => {
    const node = fakeNode()
    const here = await desk({ signIns: new SignIns({ node: async () => node.ask }) })
    expect((await here.post('/v1/setup/models/sign-in', {})).status).toBe(403)
    const begun = await here.post('/v1/setup/models/sign-in', PROVED)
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
    expect(here.lines).toEqual([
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
    const refused = (await here.post('/v1/setup/models/sign-in', PROVED)).json.handle
    expect(
      await here.post('/v1/setup/models/sign-in/code', { handle: refused, code: 'stale#s' }),
    ).toEqual({
      status: 422,
      json: { why: 'claude setup-token ended (1) before a token: OAuth error' },
    })
    expect(here.lines).toHaveLength(1)
    // Claude Code's sign-in unless another harness is named.
    expect(node.bodies[0]).toEqual({ harness: 'claude-code', person: null })
  })

  it('signs in through the harness asked for, and writes down the vendor’s name it was kept under', async () => {
    const node = fakeNode()
    const here = await desk({ signIns: new SignIns({ node: async () => node.ask }) })
    expect(await here.post('/v1/setup/models/sign-in', { ...PROVED, harness: 'No Such!' })).toEqual(
      { status: 400, json: { why: 'malformed' } },
    )
    const begun = await here.post('/v1/setup/models/sign-in', { ...PROVED, harness: 'codex' })
    expect(node.bodies.at(-1)).toEqual({ harness: 'codex', person: null })
    const handle = begun.json.handle as string
    expect(await here.post('/v1/setup/models/sign-in/code', { handle, code: 'good#s' })).toEqual({
      status: 200,
      json: { kept: true },
    })
    expect(here.lines).toEqual([
      {
        type: 'config_changed',
        actor: 'u_owner',
        detail: { path: 'node.subscription.openai', was: '', now: 'set', by: 'desk' },
      },
    ])
  })
})
