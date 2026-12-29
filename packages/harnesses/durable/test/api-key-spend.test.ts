import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { openRouterBearer, openRouterStart, readApiKeySpend } from '../src/api-key-spend.ts'
import { tadeSpecs } from '../src/tools.ts'

// OpenRouter's own figures, read from a fake of its two endpoints. The key is
// seen by that server in the Authorization header and nowhere in what comes back.

const NOW = Date.parse('2026-09-13T12:00:00Z')

async function fake(
  answer: (req: IncomingMessage, res: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(answer)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    await run(base)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

describe('API-key provider readings', () => {
  it('checks the actual OpenRouter key without asserting quota the provider did not report', async () => {
    const key = 'selected-key-not-for-display'
    const root = 'https://openrouter.ai/api/v1'
    const look = (left: number, keyStatus = 200, creditsStatus = 200) => ({
      fetch: (async (url, init) => {
        expect(init?.headers).toMatchObject({ authorization: `Bearer ${key}` })
        expect(init?.redirect).toBe('error')
        if (url === `${root}/key`) {
          return Response.json(
            { data: { limit: 10, limit_remaining: left, is_free_tier: false } },
            { status: keyStatus },
          )
        }
        expect(url).toBe(`${root}/credits`)
        return Response.json(
          { data: { total_credits: 20, total_usage: 5 } },
          { status: creditsStatus },
        )
      }) satisfies typeof fetch,
    })
    expect(await openRouterStart(key, root, 'vendor/model', look(3))).toEqual({
      kind: 'ready',
      apiKey: true,
    })
    expect(await openRouterStart(key, root, 'vendor/model', look(3, 200, 403))).toEqual({
      kind: 'ready',
      apiKey: true,
      unknownQuota: true,
    })
    expect(await openRouterStart(key, root, 'vendor/model', look(3, 503))).toEqual({
      kind: 'ready',
      unknownQuota: true,
    })
    expect(await openRouterStart(key, root, 'vendor/model', look(0))).toMatchObject({
      kind: 'blocked',
      because: expect.stringContaining('limit is exhausted'),
    })
    expect(await openRouterStart(key, root, 'vendor/model', look(3, 401))).toMatchObject({
      kind: 'blocked',
      because: expect.stringContaining('rejected the selected API credential'),
    })
    expect(
      await openRouterStart(key, 'https://example.invalid', 'vendor/model', {
        fetch: async () => {
          throw new Error('must not probe an unrelated endpoint')
        },
      }),
    ).toEqual({ kind: 'ready', unknownQuota: true })
  })
  it('blocks an exhausted paid balance, not a free model or free-tier key', async () => {
    const fetchFor =
      (free: boolean): typeof fetch =>
      async (url) =>
        Response.json({
          data: String(url).endsWith('/key')
            ? { limit: null, is_free_tier: free }
            : { total_credits: 20, total_usage: 20 },
        })
    // Anthropic Messages uses /api as its base; quota endpoints still live under /api/v1.
    const base = 'https://openrouter.ai/api'
    const key = 'fake-openrouter-key'
    expect(await openRouterStart(key, base, 'vendor/paid', { fetch: fetchFor(false) })).toEqual({
      kind: 'blocked',
      because: 'the OpenRouter credit balance is exhausted',
    })
    expect(
      await openRouterStart(key, base, 'vendor/model:free', { fetch: fetchFor(false) }),
    ).toEqual({
      kind: 'ready',
      apiKey: true,
      unknownQuota: true,
    })
    expect(await openRouterStart(key, base, 'openrouter/free', { fetch: fetchFor(true) })).toEqual({
      kind: 'ready',
      apiKey: true,
    })
  })

  it('reads OpenRouter’s key and credits endpoints, and names every key without showing one', async () => {
    const secret = 'or-secret-never-draw-this'
    const hits: string[] = []
    await fake(
      (req, res) => {
        hits.push(req.url ?? '')
        expect(req.headers.authorization).toBe(`Bearer ${secret}`)
        res.setHeader('content-type', 'application/json')
        if (req.url === '/api/v1/key') {
          res.end(JSON.stringify({ data: { usage: 12.5, limit: 50, limit_remaining: 20 } }))
        } else if (req.url === '/api/v1/credits') {
          res.end(JSON.stringify({ data: { total_credits: 100, total_usage: 54 } }))
        } else {
          res.statusCode = 404
          res.end('{}')
        }
      },
      async (base) => {
        const rows = await readApiKeySpend({
          home: tmp('tade-or-home-'),
          env: { OPENROUTER_API_KEY: secret, MISTRAL_API_KEY: 'mistral-secret' },
          baseUrl: `${base}/api/v1`,
          now: () => NOW,
        })
        expect(rows.find((one) => one.provider === 'openrouter')).toEqual({
          provider: 'openrouter',
          credential: { kind: 'env-key', variable: 'OPENROUTER_API_KEY' },
          reportedUsd: 12.5,
          creditRemaining: 46,
          limit: 50,
          limitRemaining: 20,
          reportedAt: NOW,
          problem: null,
        })
        expect(rows.find((one) => one.provider === 'mistral')?.reportedUsd).toBeNull()
        expect(JSON.stringify(rows)).not.toContain(secret)
        expect(JSON.stringify(rows)).not.toContain('mistral-secret')
        expect(hits.sort()).toEqual(['/api/v1/credits', '/api/v1/key'])
      },
    )
  })

  it('uses the saved key pi would use, and accepts the endpoints’ bare shape too', async () => {
    const home = tmp('tade-or-saved-')
    const dir = join(home, '.pi', 'agent')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'auth.json'),
      JSON.stringify({ openrouter: { type: 'api_key', key: 'saved-secret' } }),
    )
    await fake(
      (req, res) => {
        expect(req.headers.authorization).toBe('Bearer saved-secret')
        res.setHeader('content-type', 'application/json')
        res.end(
          JSON.stringify(
            req.url === '/api/v1/key'
              ? { usage: 1.25, limit: 5, limit_remaining: 3.75 }
              : { total_credits: 10, total_usage: 2 },
          ),
        )
      },
      async (base) => {
        const rows = await readApiKeySpend({ home, env: {}, baseUrl: `${base}/api/v1` })
        expect(rows[0]).toMatchObject({
          provider: 'openrouter',
          credential: { kind: 'api-key' },
          reportedUsd: 1.25,
          creditRemaining: 8,
          limitRemaining: 3.75,
        })
        expect(JSON.stringify(rows)).not.toContain('saved-secret')
      },
    )
  })

  it('keeps a failed or unknown answer as a problem, never a throw or a nought', async () => {
    await fake(
      (req, res) => {
        res.setHeader('content-type', 'application/json')
        if (req.url === '/api/v1/key') {
          res.statusCode = 401
          res.end('{}')
        } else {
          res.end(JSON.stringify({ data: { somethingElse: true } }))
        }
      },
      async (base) => {
        const rows = await readApiKeySpend({
          home: tmp('tade-or-broken-'),
          env: { OPENROUTER_API_KEY: 'broken-secret' },
          baseUrl: `${base}/api/v1`,
        })
        expect(rows[0]?.reportedUsd).toBeNull()
        expect(rows[0]?.creditRemaining).toBeNull()
        expect(rows[0]?.reportedAt).toBeNull()
        expect(rows[0]?.problem).toContain('answered 401')
        expect(rows[0]?.problem).toContain('unknown shape')
        expect(JSON.stringify(rows)).not.toContain('broken-secret')
      },
    )
  })
})

describe('the OpenRouter key a thread’s title is asked with', () => {
  const signedIn = (auth: unknown) => {
    const home = tmp('tade-or-bearer-')
    const dir = join(home, '.pi', 'agent')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'auth.json'), JSON.stringify({ openrouter: auth }))
    return home
  }

  it('is the key pi got by signing in to OpenRouter, while it holds', async () => {
    const home = signedIn({ type: 'oauth', access: 'sk-or-v1-abc', refresh: '', expires: 2_000 })
    expect(await openRouterBearer(home, {}, 1_000)).toEqual({
      key: 'sk-or-v1-abc',
      baseUrl: 'https://openrouter.ai/api/v1',
    })
    // Expired, it is no key; the environment's is.
    expect(await openRouterBearer(home, { OPENROUTER_API_KEY: 'env-key' }, 3_000)).toEqual({
      key: 'env-key',
      baseUrl: 'https://openrouter.ai/api/v1',
    })
  })

  it('is never a token that is not an OpenRouter key, and a saved key wins as pi’s own order says', async () => {
    expect(
      await openRouterBearer(signedIn({ type: 'oauth', access: 'eyJhbGciOi', expires: 9e15 }), {}),
    ).toBeNull()
    expect(await openRouterBearer(signedIn({ type: 'api_key', key: 'saved' }), {})).toMatchObject({
      key: 'saved',
    })
  })
})

describe('the tools a durable agent is lent', () => {
  it('lends the search of the person’s threads to a thread agent, and to nobody else', () => {
    const names = (task: string) => tadeSpecs([], task).map((one) => one.name)
    expect(names('here/k7f2')).toContain('tade_search_threads')
    expect(names('app/refunds')).not.toContain('tade_search_threads')
    expect(names('chats/3')).not.toContain('tade_search_threads')
    expect(names('')).not.toContain('tade_search_threads')
    // Every agent keeps the rest.
    expect(names('here/k7f2')).toContain('tade_search_said')
  })
})
