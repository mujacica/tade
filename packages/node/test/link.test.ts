import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spendFrom } from '@tade/core'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { fakeOpenRouter, type OpenRouterFake } from '../../egress/test/fakes/openrouter.ts'
import { BOXED_HARNESSES, type BoxedHarness } from '../src/harnesses.ts'
import { nodeHandler, subscriptionSecret } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// A server and a node over `tade/1`, end to end: the master asks the node to
// start a box and launch a task's agent in it, the agent's model calls leave
// only through the node's proxy to a fake provider, and a device linked to the
// server opens the agent's terminal — to watch, and to type into. Never a real
// key, subscription or provider.

const KEY = 'sk-ant-api03-FAKE-node-link'
const OR_KEY = 'sk-or-v1-FAKE-node-link'
const OAUTH = 'sk-ant-oat01-FAKE-subscription-token'

/**
 * Claude Code's request on the wire, not Claude Code: one Messages call to its
 * base URL with the key it was given, then what is typed echoed back. What the
 * real binary does through the proxy is `egress/test/harness.test.ts`'s.
 */
const AGENT = `
fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
  body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: process.argv[1] }] }),
}).then((r) => r.text()).then((text) => {
  console.log('answer: ' + (text.includes('ok from the fake') ? 'ok from the fake' : text.slice(0, 200)))
  console.log('sandbox: ' + process.env.IS_SANDBOX)
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', (typed) => { for (const line of typed.split(/\\r|\\n/)) if (line) console.log('got:' + line) })
}, (e) => { console.log('failed: ' + e.message); process.exit(1) })
`

/** pi's request on the wire: its OpenRouter provider read out of its own models.json, as pi reads it. */
const PI = `
const { baseUrl, apiKey } = JSON.parse(require('node:fs').readFileSync(process.env.HOME + '/.pi/agent/models.json', 'utf8')).providers.openrouter
fetch(baseUrl + '/chat/completions', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
  body: JSON.stringify({ model: 'deepseek/deepseek-v4', messages: [{ role: 'user', content: 'say ok' }] }),
}).then((r) => r.text()).then((t) => console.log(t), (e) => { console.log('failed: ' + e.message); process.exit(1) })
`

const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  'claude-code': {
    ...(BOXED_HARNESSES['claude-code'] as BoxedHarness),
    argv: ({ prompt }) => ['node', '-e', AGENT, prompt ?? ''],
  },
}

const dir = mkdtempSync(join(tmpdir(), 'tade-node-link-'))
let anthropic: AnthropicFake
let openrouter: OpenRouterFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
  openrouter = await fakeOpenRouter({ key: OR_KEY, reply: 'ok from the fake router' })
})
afterAll(async () => {
  await anthropic.close()
  await openrouter.close()
  rmSync(dir, { recursive: true, force: true })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

const SECRETS: Record<string, string> = {
  anthropic: KEY,
  openrouter: OR_KEY,
  [subscriptionSecret(null)]: OAUTH,
}
const secret = (name: string) => SECRETS[name]

async function openNode(name: string): Promise<NodeAgent> {
  return NodeAgent.open({
    home: join(dir, name),
    name,
    provider: 'none',
    secret,
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url, openrouter: openrouter.url }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    harnesses: HARNESSES,
  })
}

async function until(what: () => boolean | Promise<boolean>, label: string, ms = 15_000) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** A device of the server's owner, linked as the person would approve it, and its client. */
async function device(
  server: Server,
  kind: 'local' | 'node',
  node?: NodeAgent,
): Promise<LinkClient> {
  const key = makeDeviceKey()
  const enrolled = await server.linked!.enrol(server.owner, {
    key: key.publicKey,
    label: kind === 'node' ? 'ipax' : 'laptop',
    kind,
  })
  const client = new LinkClient({
    url: `http://127.0.0.1:${server.port}`,
    device: enrolled.id,
    sign: (text) => signWith(key.privateKey, text),
    backoff: () => 50,
    ...(node ? { node: nodeHandler(node, secret) } : {}),
  })
  client.connect()
  await client.ready()
  return client
}

describe('agents in boxes, over tade/1', () => {
  it('starts a task’s agent on a node, and its terminal opens from a linked device', async () => {
    const server = await Server.open({
      home: join(dir, 'server'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    const node = await openNode('ipax-e2e')
    const clients: LinkClient[] = []
    try {
      // Before a node is linked, nothing runs lanes, and a device is told why.
      const early = await device(server, 'local')
      clients.push(early)
      expect(early.welcome?.caps.terminal).toBe(false)
      expect(early.welcome?.why.terminal).toMatch(/no node is linked/)
      await expect(
        server.nodes.start({
          task: 'tade/e2e',
          person: null,
          harness: 'claude-code',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/no node is linked/)

      const linked = await device(server, 'node', node)
      clients.push(linked)
      expect(linked.welcome?.caps.node).toBe(true)
      await until(() => server.nodes.linked.length === 1, 'the node held')

      // A harness that cannot take a route never gets a box.
      await expect(
        server.nodes.start({
          task: 'tade/pi-on-key',
          person: null,
          harness: 'pi',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/pi cannot run on the anthropic route/)
      expect(node.held()).toEqual([])

      const started = await server.nodes.start({
        task: 'tade/e2e',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        prompt: 'say ok',
      })
      expect(started.lane).toBe('tade/e2e/agent')

      const laptop = await device(server, 'local')
      clients.push(laptop)
      expect(laptop.welcome?.caps.terminal).toBe(true)
      let shown = ''
      const terminal = await laptop.open('tade/e2e/agent', 'take', {
        bytes: (data) => (shown += new TextDecoder().decode(data)),
      })
      await until(() => shown.includes('answer: ok from the fake'), 'the agent’s answer')
      // Claude Code's own word that it runs in a sandbox, which it needs to run as a box's root.
      expect(shown).toContain('sandbox: 1')
      terminal.write(new TextEncoder().encode('hello\r'))
      await until(() => shown.includes('got:hello'), 'what was typed, at the agent')

      // Somebody opening it later sees what it showed, and cannot type into a lane they watch.
      let watched = ''
      const watcher = await laptop.open('tade/e2e/agent', 'watch', {
        bytes: (data) => (watched += new TextDecoder().decode(data)),
      })
      await until(() => watched.includes('got:hello'), 'the kept screen')
      watcher.write(new TextEncoder().encode('sneaky\r'))
      terminal.write(new TextEncoder().encode('again\r'))
      await until(() => shown.includes('got:again'), 'the second line')
      expect(shown).not.toContain('got:sneaky')
      await expect(laptop.open('tade/other/agent', 'watch', { bytes: () => {} })).rejects.toThrow(
        /no node holds a lane tade\/other\/agent/,
      )

      // The key is the node's: what reached the provider carried it, the box never did.
      expect(anthropic.heard.at(-1)?.headers['x-api-key']).toBe(KEY)
      // One call, one line, counted once — the proxy's, which is the record on a key route.
      await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      const usage = await node.read(['usage'])
      expect(usage[0]).toMatchObject({
        task: 'tade/e2e',
        actor: 'agent:tade/e2e',
        detail: { provider: 'anthropic', harness: 'claude-code', route: 'anthropic' },
      })
      const spent = spendFrom(usage)
      expect(spent.total.tokens).toBe(usage[0]?.detail.tokens)
      expect(spent.byTask['tade/e2e']?.tokens).toBe(usage[0]?.detail.tokens)

      // Stopped: the box is gone, and whoever watched is told.
      let ended: string | null = null
      await laptop.open('tade/e2e/agent', 'watch', {
        bytes: () => {},
        closed: (why) => (ended = why),
      })
      expect(await server.nodes.stop('tade/e2e')).toBe(true)
      await until(() => ended !== null, 'the watcher told')
      expect(ended).toMatch(/was stopped/)
      expect(node.held()).toEqual([])
      expect(await server.nodes.stop('tade/e2e')).toBe(false)
    } finally {
      for (const one of clients) await one.close()
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
      await server.close()
    }
  }, 60_000)
})

describe('a node, asked', () => {
  it('reads a body as its verb’s before it does anything', async () => {
    const node = await openNode('ipax-asked')
    try {
      const ask = nodeHandler(node, secret).ask
      await expect(ask('start', { box: 'Not A Box' })).rejects.toThrow(/that is not a start/)
      await expect(
        ask('launch', { box: 'nothing-here', lane: 'a/b/agent', cols: 80, rows: 24 }),
      ).rejects.toThrow(/no box called nothing-here/)
      expect(await ask('boxes', {})).toEqual({ boxes: [] })
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('puts a subscription’s own token in its owner’s box and nothing through the proxy', async () => {
    const node = await openNode('ipax-sub')
    try {
      const ask = nodeHandler(node, secret).ask
      // Somebody whose token this node does not hold is refused, saying how to give it one.
      await expect(
        ask('start', {
          box: 'sub-x',
          task: 'tade/sub',
          person: 'u_other',
          harness: 'claude-code',
          route: 'subscription',
        }),
      ).rejects.toThrow(/no subscription token for u_other: run claude setup-token/)
      // pi never runs on a subscription: only the vendor's own binary does.
      await expect(
        ask('start', {
          box: 'sub-pi',
          task: 'tade/sub',
          person: null,
          harness: 'pi',
          route: 'subscription',
        }),
      ).rejects.toThrow(/pi cannot run on the subscription route/)
      expect(
        await ask('start', {
          box: 'sub-1',
          task: 'tade/sub',
          person: null,
          harness: 'claude-code',
          route: 'subscription',
        }),
      ).toEqual({
        box: 'sub-1',
        provider: 'none',
        boundary: 'none',
      })
      const box = await node.provider.reopen('sub-1')
      const env = (await box!.exec(['sh', '-c', 'env'])).stdout
      expect(env).toContain(`CLAUDE_CODE_OAUTH_TOKEN=${OAUTH}`)
      expect(env).toContain('IS_SANDBOX=1')
      expect(env).not.toContain('ANTHROPIC_BASE_URL')
      expect(env).not.toContain(KEY)
      await node.stop('sub-1')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('runs pi on OpenRouter with its own configuration pointed at the proxy', async () => {
    const node = await openNode('ipax-pi')
    try {
      const ask = nodeHandler(node, secret).ask
      await ask('start', {
        box: 'pi-1',
        task: 'tade/pi',
        person: null,
        harness: 'pi',
        route: 'openrouter',
      })
      const box = await node.provider.reopen('pi-1')
      const ran = await box!.exec(['node', '-e', PI], { timeoutMs: 20_000 })
      expect(ran.stdout, ran.stderr).toContain('ok from the fake router')
      expect(openrouter.heard.at(-1)?.headers.authorization).toBe(`Bearer ${OR_KEY}`)
      expect((await box!.exec(['sh', '-c', 'env'])).stdout).not.toContain(OR_KEY)
      await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      const [usage] = await node.read(['usage'])
      expect(usage?.detail).toMatchObject({
        provider: 'openrouter',
        harness: 'pi',
        model: 'deepseek-v4',
      })
      // Launched, pi is the line its lane runs.
      expect(BOXED_HARNESSES.pi?.argv({ prompt: 'fix it', model: 'deepseek/deepseek-v4' })).toEqual(
        ['pi', '--provider', 'openrouter', '--model', 'deepseek/deepseek-v4', 'fix it'],
      )
      await node.stop('pi-1')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })
})
