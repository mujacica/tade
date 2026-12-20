import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { readApiKeySpend } from '../src/api-key-spend.ts'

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
