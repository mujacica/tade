import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { subscriptionRoute } from '../src/link.ts'
import {
  CODEX_CLIENT_ID,
  CODEX_REFRESH_EVERY_MS,
  claimsOf,
  claudeCredential,
  codexCredential,
  REFRESH_AHEAD_MS,
  Subscriptions,
} from '../src/subscriptions.ts'

// A refreshable subscription kept on the node and refreshed there only, with
// a fake of OpenAI's token endpoint that answers as Codex's own refresh is
// answered — a new access token, a rotated refresh token — and never a real
// account, sign-in or token.

const NOW = Date.parse('2026-12-10T12:00:00Z')

/** A JWT of these claims, unsigned: what a vendor's token looks like to anyone who only reads it. */
function jwt(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${part({ alg: 'none' })}.${part(claims)}.sig`
}

function auth(access: string, refresh: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    OPENAI_API_KEY: null,
    tokens: {
      id_token: jwt({ email: 'fake@example.com' }),
      access_token: access,
      refresh_token: refresh,
    },
    last_refresh: new Date(NOW - 60_000).toISOString(),
    ...extra,
  })
}

const access = (n: number, expiresAt: number) =>
  jwt({
    exp: Math.floor(expiresAt / 1000),
    n,
    'https://api.openai.com/auth': { chatgpt_account_id: 'acct-FAKE' },
  })

/** The fake token endpoint: each refresh token works once, and is rotated. */
let endpoint: http.Server
let url = ''
const heard: Record<string, unknown>[] = []
let valid = new Set<string>()
let issued = 0
let refuse = false

beforeAll(async () => {
  endpoint = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
    })
    req.on('end', () => {
      const body = JSON.parse(raw) as Record<string, unknown>
      heard.push(body)
      const token = String(body.refresh_token)
      if (refuse || req.url !== '/oauth/token' || !valid.has(token)) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end('{"error":"invalid_grant"}')
        return
      }
      valid.delete(token)
      issued += 1
      const next = `refresh-${issued}`
      valid.add(next)
      // Slow enough that two asks at once both find it going.
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            access_token: access(issued, NOW + 3_600_000),
            refresh_token: next,
            id_token: jwt({ email: 'fake@example.com', n: issued }),
          }),
        )
      }, 30)
    })
  })
  await new Promise<void>((resolve) => endpoint.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}/oauth/token`
})
afterAll(() => new Promise((resolve) => endpoint.close(resolve)))

function held(start: Record<string, string>, opts: { env?: Record<string, string> } = {}) {
  const file = new Map(Object.entries(start))
  const kept: [string, string][] = []
  const subscriptions = new Subscriptions({
    // The node's rule: its environment wins over what it keeps.
    secret: (name) => opts.env?.[name] ?? file.get(name),
    keep: (name, value) => {
      kept.push([name, value])
      file.set(name, value)
    },
    credentials: { openai: codexCredential(url) },
    now: () => NOW,
  })
  return { subscriptions, file, kept }
}

describe('a refreshable subscription on the node', () => {
  it('hands on a current access token and its account, and refreshes nothing that is current', async () => {
    const token = access(0, NOW + 3_600_000)
    const { subscriptions, kept } = held({ 'subscription.openai': auth(token, 'refresh-0') })
    const before = heard.length
    expect(await subscriptions.attach('openai', null)).toEqual({
      token,
      headers: { 'chatgpt-account-id': 'acct-FAKE' },
    })
    expect(heard.length).toBe(before)
    expect(kept).toEqual([])
    // Somebody whose subscription the node does not hold has none, and nothing is asked.
    expect(await subscriptions.attach('openai', 'u_other')).toBeUndefined()
  })

  it('refreshes one about to end once, however many calls ask at once, and keeps the rotated one', async () => {
    valid = new Set(['refresh-start'])
    const stale = access(-1, NOW + REFRESH_AHEAD_MS - 1)
    const { subscriptions, kept, file } = held({
      'subscription.openai:u_ada': auth(stale, 'refresh-start', { account_kept: 'as it was' }),
    })
    const before = heard.length
    const [a, b, c] = await Promise.all([
      subscriptions.attach('openai', 'u_ada'),
      subscriptions.attach('openai', 'u_ada'),
      subscriptions.attach('openai', 'u_ada'),
    ])
    expect(heard.length - before).toBe(1)
    expect(heard.at(-1)).toEqual({
      client_id: CODEX_CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: 'refresh-start',
      scope: 'openid profile email',
    })
    expect(a).toEqual(b)
    expect(b).toEqual(c)
    expect(claimsOf(a?.token as string)?.n).toBe(issued)
    // Kept in place of the old, under the same name, everything else in it as it was.
    expect(kept.map(([name]) => name)).toEqual(['subscription.openai:u_ada'])
    const now = JSON.parse(file.get('subscription.openai:u_ada') as string)
    expect(now.tokens.refresh_token).toBe(`refresh-${issued}`)
    expect(now.account_kept).toBe('as it was')
    expect(now.last_refresh).toBe(new Date(NOW).toISOString())
    // And the next call is current: nothing asked again.
    await subscriptions.attach('openai', 'u_ada')
    expect(heard.length - before).toBe(1)
  })

  it('never refreshes a rotated token again where its environment still says the old one', async () => {
    valid = new Set(['refresh-env'])
    const stale = auth(access(-2, NOW - 1), 'refresh-env')
    const { subscriptions } = held({}, { env: { 'subscription.openai': stale } })
    const first = await subscriptions.attach('openai', null)
    const before = heard.length
    // The refresh token it began with is spent; asking with it again would fail.
    expect(await subscriptions.attach('openai', null)).toEqual(first)
    expect(heard.length).toBe(before)
  })

  it('reads a token that says no end by when it was last refreshed, as Codex does', () => {
    const credential = codexCredential(url)
    const opaque = 'opaque-access-token'
    const fresh = auth(opaque, 'r', { last_refresh: new Date(NOW - 1000).toISOString() })
    expect(credential.current(fresh, NOW)).toEqual({ token: opaque })
    const old = auth(opaque, 'r', {
      last_refresh: new Date(NOW - CODEX_REFRESH_EVERY_MS - 1).toISOString(),
    })
    expect(credential.current(old, NOW)).toBeNull()
    // An account it names itself wins over its token's.
    const named = JSON.parse(auth(access(0, NOW + 3_600_000), 'r'))
    named.tokens.account_id = 'acct-own'
    expect(credential.current(JSON.stringify(named), NOW)?.headers).toEqual({
      'chatgpt-account-id': 'acct-own',
    })
  })

  it('says what is wrong rather than handing on something stale or broken', async () => {
    const stale = auth(access(-3, NOW - 1), 'refresh-refused')
    refuse = true
    try {
      const { subscriptions, kept } = held({ 'subscription.openai': stale })
      await expect(subscriptions.attach('openai', null)).rejects.toThrow(
        /OpenAI refused to refresh the Codex sign-in \(401\): sign in to Codex again/,
      )
      expect(kept).toEqual([])
    } finally {
      refuse = false
    }
    await expect(
      held({ 'subscription.openai': 'not json' }).subscriptions.attach('openai', null),
    ).rejects.toThrow(/not JSON/)
    await expect(
      held({ 'subscription.openai': '{"tokens":{}}' }).subscriptions.attach('openai', null),
    ).rejects.toThrow(/no ChatGPT tokens/)
    await expect(
      held({ 'subscription.nobody': 'x' }).subscriptions.attach('nobody', null),
    ).rejects.toThrow(/no way to keep a subscription to nobody current/)
    // A node that cannot keep what a refresh gives never spends a refresh token.
    const keepless = new Subscriptions({
      secret: () => stale,
      credentials: { openai: codexCredential(url) },
      now: () => NOW,
    })
    const before = heard.length
    await expect(keepless.attach('openai', null)).rejects.toThrow(/cannot keep a credential/)
    expect(heard.length).toBe(before)
  })
})

describe('a Claude subscription on the node', () => {
  it('attaches its setup-token token as kept, and never refreshes it', async () => {
    const token = 'sk-ant-oat01-FAKE-claude-plan-0123456789'
    const subscriptions = new Subscriptions({
      secret: (name) => (name === 'subscription:u_ada' ? `${token}\n` : undefined),
      keep: () => {
        throw new Error('nothing is kept: a Claude token is not refreshed')
      },
      now: () => NOW,
    })
    expect(await subscriptions.attach('anthropic', 'u_ada')).toEqual({ token })
    expect(await subscriptions.attach('anthropic', null)).toBeUndefined()
    // Asked to all the same, it says to sign in again rather than handing back the same token.
    await expect(claudeCredential().refresh(token, fetch, NOW)).rejects.toThrow(
      'a Claude setup-token token is never refreshed: sign in to Claude again',
    )
  })

  it('refuses what is kept where it is not a setup-token token, rather than sending it', async () => {
    const subscriptions = new Subscriptions({
      secret: () => 'sk-ant-api03-a-key-not-a-plan',
      now: () => NOW,
    })
    await expect(subscriptions.attach('anthropic', null)).rejects.toThrow(
      'the Claude sign-in kept here is not a claude setup-token token: sign in again',
    )
  })
})

describe('the route a subscription box leaves by', () => {
  const secrets: Record<string, string> = {
    subscription: 'sk-ant-oat01-FAKE',
    'subscription.openai:u_ada': auth('a', 'r'),
  }
  const secret = (name: string) => secrets[name]

  it('keeps every vendor’s credential on the node: the route names the vendor and nothing else', () => {
    const claude = subscriptionRoute('anthropic', null, secret)
    expect(claude).toEqual({ kind: 'subscription', vendor: 'anthropic' })
    expect(JSON.stringify(claude)).not.toContain('sk-ant')
    const codex = subscriptionRoute('openai', 'u_ada', secret)
    expect(codex).toEqual({ kind: 'subscription', vendor: 'openai' })
    expect(JSON.stringify(codex)).not.toContain('"r"')
  })

  it('refuses somebody the node holds nothing of, saying how they would give it one', () => {
    expect(() => subscriptionRoute('anthropic', 'u_ada', secret)).toThrow(
      /no subscription to anthropic for u_ada: sign in to it from the server's setup, which keeps it on the node as subscription:u_ada$/,
    )
    expect(() => subscriptionRoute('openai', null, secret)).toThrow(
      /no subscription to openai for its owner: .* as subscription\.openai$/,
    )
  })
})
