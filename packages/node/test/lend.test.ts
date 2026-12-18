import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { Lending, type NodeAsk } from '@tade/server/lending'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'
import { VENDOR, withVendor } from './fakes/vendor.ts'

// A server's orchestrator lent its node's way to a model (`NodeAgent.lend`,
// `@tade/server`'s `Lending`): the whole path with fakes only — the server's
// carrier on loopback, the node's handler reading the `lend` body, its egress
// proxy attaching the key, and a stand-in for Anthropic's API that lets in
// that key alone. No real key, subscription or harness anywhere: what is lent
// to is a vendor's binary the test declares (`fakes/vendor.ts`), which says it
// is pointed at a route by its environment alone (`BoxedHarness.lent`).

const KEY = 'sk-ant-api03-FAKE-lent'
const dir = mkdtempSync(join(tmpdir(), 'tade-lend-'))
let anthropic: AnthropicFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
})
afterAll(async () => {
  await anthropic.close()
  rmSync(dir, { recursive: true, force: true })
})

async function nodeWith(name: string, secrets: Record<string, string>): Promise<NodeAgent> {
  return NodeAgent.open({
    home: join(dir, name),
    name: 'ipax-test',
    provider: 'none',
    secret: (one) => secrets[one],
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
    makeIndex: makeScriptedIndex,
    harnesses: withVendor(),
  })
}

/** The node as the server asks it over `tade/1`: every body read as its verb's first. */
function asking(node: NodeAgent): NodeAsk {
  const handler = nodeHandler(node)
  return ((verb, body) => handler.ask(verb, body)) as NodeAsk
}

const message = (env: Readonly<Record<string, string>>, key: string | undefined) =>
  fetch(`${env.ANTHROPIC_BASE_URL}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: JSON.stringify({
      model: 'claude-sonnet-5-5',
      max_tokens: 8,
      messages: [{ role: 'user', content: 'say ok' }],
    }),
  })

describe('a way to a model lent to the server’s orchestrator', () => {
  it('carries its calls to the node, which attaches the key and writes down what they spent', async () => {
    const secrets = { anthropic: KEY }
    const node = await nodeWith('lends', secrets)
    const lending = new Lending({ node: async () => asking(node) })
    try {
      expect(lending.said()).toBeNull()
      const lent = await lending.lend(VENDOR)
      if (typeof lent === 'string') throw new Error(lent)
      expect(lent.route).toBe('anthropic')
      // A base URL on the server's loopback and the server's own key: never the node's.
      expect(lent.env.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/anthropic$/)
      expect(lent.env.ANTHROPIC_API_KEY).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      expect(Object.values(lent.env)).not.toContain(KEY)
      expect(lending.said()).toBe('your orchestrator runs on your Anthropic API key')
      expect(lending.lent).toBe(true)

      const answer = await message(lent.env, lent.env.ANTHROPIC_API_KEY)
      expect(answer.status).toBe(200)
      expect(await answer.text()).toContain('ok from the fake')
      await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      const [usage] = await node.read(['usage'])
      expect(usage).toMatchObject({ task: 'tade/orchestrator' })
    } finally {
      await lending.close()
      await node.close()
    }
  })

  it('refuses a call that does not carry the key it lent, before the node sees it', async () => {
    const secrets = { anthropic: KEY }
    const node = await nodeWith('refuses', secrets)
    const lending = new Lending({ node: async () => asking(node) })
    try {
      const lent = await lending.lend(VENDOR)
      if (typeof lent === 'string') throw new Error(lent)
      for (const key of [undefined, 'not-the-lent-key-at-all', KEY]) {
        const answer = await message(lent.env, key)
        expect(answer.status).toBe(401)
        expect(await answer.json()).toMatchObject({ error: { type: 'authentication_error' } })
      }
      expect(await node.read(['usage'])).toHaveLength(0)
    } finally {
      await lending.close()
      await node.close()
    }
  })

  it('says why there is nothing to lend: a subscription alone is never lent', async () => {
    // The owner's Claude subscription, and no key: what agents run on, and not the orchestrator.
    const secrets = { subscription: 'sk-ant-oat01-FAKE-subscription-token' }
    const node = await nodeWith('only-subscription', secrets)
    const lending = new Lending({ node: async () => asking(node) })
    try {
      const lent = await lending.lend(VENDOR)
      expect(lent).toBe(
        'this node holds no Anthropic API key or OpenRouter key for its owner, and a subscription is used only for an agent in a box, never lent',
      )
      expect(lending.lent).toBe(false)
      expect(lending.said()).toBe(
        `your orchestrator (vendor) has no way to a model: ${lent as string}`,
      )
      expect(lending.runsOn()).toBeNull()
      // A harness that declares no route it can be lent is lent nothing: Tade's own, as it stands,
      // and what to do instead is its own sign-in — never a harness that is gone.
      const durable = await lending.lend('durable')
      expect(durable).toBe(
        'this node lends no way to a model to durable running outside a box: on a server, sign its orchestrator in there with `tade accounts sign-in --orchestrator`',
      )
      expect(durable).not.toContain('claude-code')
    } finally {
      await lending.close()
      await node.close()
    }
  })

  it('lends OpenRouter where that is the key the node holds, as a bearer', async () => {
    const secrets = { openrouter: 'sk-or-v1-FAKE' }
    const node = await nodeWith('openrouter', secrets)
    const lending = new Lending({ node: async () => asking(node) })
    try {
      const lent = await lending.lend(VENDOR)
      if (typeof lent === 'string') throw new Error(lent)
      expect(lent.route).toBe('openrouter')
      expect(lent.env.ANTHROPIC_BASE_URL).toMatch(/\/openrouter\/api$/)
      expect(lent.env.ANTHROPIC_API_KEY).toBe('')
      expect(lent.env.ANTHROPIC_AUTH_TOKEN).toMatch(/^[A-Za-z0-9_-]{16,}$/)
      expect(lending.runsOn()).toBe('your OpenRouter key')
    } finally {
      await lending.close()
      await node.close()
    }
  })
})
