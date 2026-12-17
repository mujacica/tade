import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Lending, type NodeAsk } from '../src/lending.ts'

// The server's half of lending its orchestrator a way to a model: the carrier
// on loopback, what is said when there is nothing to lend, and Claude Code's
// "Not logged in" said as what to do. The node is a stand-in that answers
// `lend` with a socket of its own — a fake proxy that echoes what reached it.

const dir = mkdtempSync(join(tmpdir(), 'tade-lending-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A stand-in for the node's egress proxy, on a Unix socket: answers with what it was sent. */
async function fakeProxy(socket: string): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
    })
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ path: req.url, method: req.method, body }))
    })
  })
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return server
}

/** A node that lends `socket`, recording what it was asked. */
function fakeNode(socket: string, asked: unknown[]): NodeAsk {
  return (async (verb: string, body: { base: string; key: string }) => {
    asked.push({ verb, body })
    return {
      socket,
      route: 'anthropic',
      env: { ANTHROPIC_BASE_URL: `${body.base}/anthropic`, ANTHROPIC_API_KEY: body.key },
    }
  }) as unknown as NodeAsk
}

describe('Lending', () => {
  it('asks the node with a loopback base and a key of its own, and carries a call byte for byte', async () => {
    const socket = join(dir, 'a.sock')
    const proxy = await fakeProxy(socket)
    const asked: unknown[] = []
    const lending = new Lending({ node: async () => fakeNode(socket, asked) })
    try {
      const lent = await lending.lend('claude-code')
      if (typeof lent === 'string') throw new Error(lent)
      expect(asked).toEqual([
        {
          verb: 'lend',
          body: {
            harness: 'claude-code',
            person: null,
            base: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/),
            key: lent.env.ANTHROPIC_API_KEY,
          },
        },
      ])
      const answer = await fetch(`${lent.env.ANTHROPIC_BASE_URL}/v1/messages?beta=true`, {
        method: 'POST',
        headers: { 'x-api-key': lent.env.ANTHROPIC_API_KEY as string },
        body: '{"model":"x"}',
      })
      expect(await answer.json()).toEqual({
        path: '/anthropic/v1/messages?beta=true',
        method: 'POST',
        body: '{"model":"x"}',
      })
      // As a bearer too, which is how OpenRouter's route is handed it.
      const bearer = await fetch(`${lent.env.ANTHROPIC_BASE_URL}/v1/models`, {
        headers: { authorization: `Bearer ${lent.env.ANTHROPIC_API_KEY}` },
      })
      expect(bearer.status).toBe(200)
    } finally {
      await lending.close()
      await new Promise((resolve) => proxy.close(resolve))
    }
  })

  it('says the node gave it nowhere it can reach, and why there is no node', async () => {
    const lending = new Lending({
      node: async () => fakeNode('/nowhere/egress.sock', []),
      reachable: () => false,
    })
    try {
      expect(await lending.lend('claude-code')).toContain('is not on this machine')
      const none = new Lending({ node: async () => 'the node on this machine is not linked' })
      expect(await none.lend('claude-code')).toBe('the node on this machine is not linked')
      expect(none.said()).toBe(
        'your orchestrator (claude-code) has no way to a model: the node on this machine is not linked',
      )
      await none.close()
    } finally {
      await lending.close()
    }
  })

  it('answers a call with nothing lent to carry it to, in the words the harness reads', async () => {
    const socket = join(dir, 'gone.sock')
    const proxy = await fakeProxy(socket)
    const lending = new Lending({ node: async () => fakeNode(socket, []) })
    try {
      const lent = await lending.lend('claude-code')
      if (typeof lent === 'string') throw new Error(lent)
      await new Promise((resolve) => proxy.close(resolve))
      const answer = await fetch(`${lent.env.ANTHROPIC_BASE_URL}/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': lent.env.ANTHROPIC_API_KEY as string },
        body: '{}',
      })
      expect(answer.status).toBe(502)
      expect(await answer.json()).toMatchObject({
        type: 'error',
        error: { type: 'api_error', message: expect.stringContaining('is tade-node running?') },
      })
    } finally {
      await lending.close()
    }
  })

  it('says Claude Code\'s own "Not logged in" as what to do, and leaves anything else as it was', async () => {
    const lending = new Lending({ node: async () => 'no node here' })
    await lending.lend('claude-code')
    expect(lending.plainly('Not logged in · Please run /login')).toBe(
      'Your orchestrator has no sign-in: finish Setup › Models on the desk with an Anthropic or OpenRouter key (no node here).',
    )
    expect(lending.plainly('Invalid API key · Please run /login')).toContain(
      'Your orchestrator has no sign-in',
    )
    // Anybody but the owner is sent to You, which they see, never to Setup, which they may not.
    await lending.lend('claude-code', 'ann')
    expect(lending.plainly('Not logged in · Please run /login', 'ann')).toBe(
      "Your orchestrator has no sign-in: sign in to your own subscription or keep your own Anthropic or OpenRouter key on You on the desk, or ask an admin for the team's (no node here).",
    )
    // A reply that only mentions /login is the orchestrator's own words.
    expect(lending.plainly('Type /login on your phone to sign in.')).toBe(
      'Type /login on your phone to sign in.',
    )
    await lending.close()
  })
})
