import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { Lending, type NodeAsk } from '@tade/server/lending'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'
import { VENDOR, withVendor } from './fakes/vendor.ts'

// A team member's orchestrator lent their own key (design §7.1, §7.3: BYOK),
// and the owner's lent the team's — each through its own lent key, so a call
// carrying one person's lent key is never carried to another person's way out.
// Fakes only: a stand-in for Anthropic that lets in the member's key alone.
// What is lent to is a vendor's binary the test declares (`fakes/vendor.ts`).

const TEAM = 'sk-ant-api03-FAKE-team'
const BEAS = 'sk-ant-api03-FAKE-beas-own'
const dir = mkdtempSync(join(tmpdir(), 'tade-lend-person-'))
let anthropic: AnthropicFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: BEAS, reply: 'ok from the fake' })
})
afterAll(async () => {
  await anthropic.close()
  rmSync(dir, { recursive: true, force: true })
})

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

it('lends a member their own key and the owner the team’s, each on a key of its own', async () => {
  const secrets: Record<string, string> = { anthropic: TEAM, 'anthropic:u_2': BEAS }
  const node = await NodeAgent.open({
    home: join(dir, 'node'),
    name: 'ipax-test',
    provider: 'none',
    secret: (one) => secrets[one],
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
    makeIndex: makeScriptedIndex,
    harnesses: withVendor(),
  })
  const handler = nodeHandler(node)
  const lending = new Lending({
    node: async () => ((verb, body) => handler.ask(verb, body)) as NodeAsk,
  })
  try {
    const beas = await lending.lend(VENDOR, 'u_2')
    const owners = await lending.lend(VENDOR)
    if (typeof beas === 'string') throw new Error(beas)
    if (typeof owners === 'string') throw new Error(owners)
    expect(beas.env.ANTHROPIC_API_KEY).not.toBe(owners.env.ANTHROPIC_API_KEY)
    expect(Object.values(beas.env)).not.toContain(BEAS)

    // Bea's lent key reaches her own key, which the fake lets in.
    const hers = await message(beas.env, beas.env.ANTHROPIC_API_KEY)
    expect(hers.status).toBe(200)
    // The owner's reaches the team's, which this fake does not: a different way out.
    const theirs = await message(owners.env, owners.env.ANTHROPIC_API_KEY)
    expect(theirs.status).toBe(401)

    expect(lending.lentTo('u_2')).toBe(true)
    expect(lending.said('u_2')).toBe('your orchestrator runs on your Anthropic API key')
    expect(lending.said('u_3')).toBeNull()
  } finally {
    await lending.close()
    await node.close()
  }
})

it('lends a member the team’s key where they keep none of their own', async () => {
  const secrets: Record<string, string> = { anthropic: BEAS }
  const node = await NodeAgent.open({
    home: join(dir, 'team-only'),
    name: 'ipax-test',
    provider: 'none',
    secret: (one) => secrets[one],
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
    makeIndex: makeScriptedIndex,
    harnesses: withVendor(),
  })
  const handler = nodeHandler(node)
  const lending = new Lending({
    node: async () => ((verb, body) => handler.ask(verb, body)) as NodeAsk,
  })
  try {
    const lent = await lending.lend(VENDOR, 'u_3')
    if (typeof lent === 'string') throw new Error(lent)
    expect((await message(lent.env, lent.env.ANTHROPIC_API_KEY)).status).toBe(200)
  } finally {
    await lending.close()
    await node.close()
  }
})
