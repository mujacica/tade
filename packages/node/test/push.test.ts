import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spendFrom, type TadeEvent } from '@tade/core'
import { ROUTES, withUpstreams } from '@tade/egress'
import { HeldFeeds } from '@tade/journal'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { makeDeviceKey } from '@tade/protocol/keys'
import { keepLinked } from '@tade/protocol/linked'
import type { FeedBatch, FeedTaken } from '@tade/protocol/node'
import { Server } from '@tade/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { NodeAgent } from '../src/node.ts'
import { FeedPush } from '../src/push.ts'
import { keyVariable, masterDir, runNode } from '../src/run.ts'

// A node's journal reaches its master over `tade/1`, end to end: `tade node
// run`'s own wiring, a server with its link on, one model call from an agent
// in a box through the node's proxy to a fake provider — never a real key —
// and the `usage` line the proxy wrote on the node held in the server's
// journal under the node's name, counted once by `spendFrom` however often the
// node gives, and caught up after the server was away.

const KEY = 'sk-ant-api03-FAKE-node-push'
const NODE = 'ipax-push'

/** Claude Code's request on the wire, not Claude Code: one Messages call to its base URL with the key it was given. */
const CALL = `
fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
  body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: 'say ok' }] }),
}).then((r) => r.text()).then((text) => console.log(text), (e) => { console.log('failed: ' + e.message); process.exit(1) })
`

const dir = mkdtempSync(join(tmpdir(), 'tade-node-push-'))
let anthropic: AnthropicFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
})
afterAll(async () => {
  await anthropic.close()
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

async function until(what: () => boolean | Promise<boolean>, label: string, ms = 20_000) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const openServer = (home: string, port = 0) =>
  Server.open({ home, socket: false, journal: { batch: { events: 64, ms: 1 } }, link: { port } })

/** What the server holds of the node's journal, of one type. */
const heldOf = (server: Server, type: TadeEvent['type']) =>
  server.journal.range({ where: { origin: NODE, types: [type] }, order: 'asc', limit: 1_000 })

describe('a node’s journal, given to its server over tade/1', () => {
  it('holds a boxed agent’s spend at the server, once, and catches up after the server was away', async () => {
    const serverHome = join(dir, 'server')
    const nodeHome = join(dir, 'node')
    let server = await openServer(serverHome)
    const port = server.port!
    // Linked as `tade node link` leaves it: the device enrolled at the server, its key at the node.
    const key = makeDeviceKey()
    const enrolled = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: NODE,
      kind: 'node',
    })
    await keepLinked(masterDir(nodeHome), {
      name: NODE,
      url: `http://127.0.0.1:${port}`,
      device: enrolled.id,
      user: server.owner,
      key,
      linked: new Date().toISOString(),
    })
    const node = await runNode({
      home: nodeHome,
      provider: 'none',
      env: { [keyVariable('anthropic')]: KEY },
      node: {
        routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
        relayPort: await freePort(),
        makeIndex: makeScriptedIndex,
      },
    })
    try {
      await node.link.ready()
      await until(() => server.nodes.linked.length === 1, 'the node held')

      // A box started by the master over the link, and one model call from inside it.
      const asked = server.nodes.of(enrolled.id)
      if (!asked) throw new Error('the server holds no node for the device')
      await asked.ask('start', {
        box: 'push-1',
        task: 'tade/push',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
      })
      const box = await node.agent.provider.reopen('push-1')
      const ran = await box!.exec(['node', '-e', CALL], { timeoutMs: 20_000 })
      expect(ran.stdout, ran.stderr).toContain('ok from the fake')
      // The key is the node's, and reached the fake provider only.
      await until(() => anthropic.heard.length > 0, 'the model call at the fake')
      expect(anthropic.heard.at(-1)?.headers['x-api-key']).toBe(KEY)

      // The proxy's line, written on the node, is held at the server under the node's name.
      await until(async () => (await heldOf(server, 'usage')).length === 1, 'usage at the server')
      const [mine] = await node.agent.read(['usage'])
      const [held] = await heldOf(server, 'usage')
      expect(held).toMatchObject({
        seq: mine?.seq,
        task: 'tade/push',
        actor: 'agent:tade/push',
        detail: { provider: 'anthropic', harness: 'claude-code', route: 'anthropic' },
      })

      // Given again and again, it is held once, and counted once.
      await node.push.kick()
      await node.push.kick()
      const usage = await heldOf(server, 'usage')
      expect(usage).toHaveLength(1)
      const spent = spendFrom(usage)
      expect(spent.total.tokens).toBe(mine?.detail.tokens)
      expect(spent.byTask['tade/push']?.tokens).toBe(mine?.detail.tokens)

      // The server goes away; what the node writes meanwhile waits, and is given once it is back.
      await server.close()
      await until(() => node.link.status !== 'open', 'the link down')
      node.agent.say('written while the server was away')
      server = await openServer(serverHome, port)
      await until(async () => {
        const warnings = await heldOf(server, 'warning')
        return warnings.some((one) => one.detail.message === 'written while the server was away')
      }, 'the line written while away, at the server')
      expect(await heldOf(server, 'usage')).toHaveLength(1)
      // The server holds a line before it answers, and the node moves its cursor on the answer.
      await until(() => node.agent.pushed.after === node.agent.seq, 'the node told it is all held')
    } finally {
      for (const one of node.agent.held()) await node.agent.stop(one.box)
      await node.stop()
      await server.close()
    }
  }, 60_000)
})

describe('giving a node’s journal', () => {
  /** A node agent as the pusher sees one: its cursor, the batches it makes, and what it says. */
  function agent() {
    const said: string[] = []
    let cursor = { after: 0, h: '0'.repeat(64) }
    return {
      said,
      pushed: () => cursor,
      fake: {
        get pushed() {
          return cursor
        },
        say: (message: string) => {
          said.push(message)
        },
        pushWith: async (give: (batch: FeedBatch) => Promise<FeedTaken>) => {
          const taken = await give({
            node: NODE,
            epoch: { id: '0123456789abcdef', at: '2026-12-09T09:00:00.000Z' },
            after: cursor.after,
            h: cursor.h,
            lines: [],
            to: { seq: cursor.after, h: cursor.h },
          })
          if ('took' in taken) {
            cursor = { after: taken.held.seq, h: taken.held.h }
            return { took: taken.took, refused: null }
          }
          if (!taken.want) throw new Error(`refused: ${taken.refused}`)
          cursor = { after: taken.want.seq, h: taken.want.h }
          return { took: 0, refused: taken.refused }
        },
      },
    }
  }

  it('says a give that failed in the node’s journal, once for a run of the same failure', async () => {
    const one = agent()
    const push = new FeedPush({
      // biome-ignore lint/suspicious/noExplicitAny: the three members the pusher reads, faked
      agent: one.fake as any,
      give: () => Promise.reject(new Error('the link dropped before the server said what it took')),
      linked: () => true,
    })
    await push.kick()
    await push.kick()
    expect(one.said).toHaveLength(1)
    expect(one.said[0]).toMatch(/was not given to its server .*link dropped.*given again/)
  })

  it('gives from where the server says its copy ends, and says it when refused there too', async () => {
    const one = agent()
    const want = { seq: 7, h: 'a'.repeat(64) }
    const asked: number[] = []
    const push = new FeedPush({
      // biome-ignore lint/suspicious/noExplicitAny: the three members the pusher reads, faked
      agent: one.fake as any,
      give: async (batch) => {
        asked.push(batch.after)
        return { refused: 'a line is out of order', want }
      },
      linked: () => true,
    })
    await push.kick()
    // Refused from 0, moved to 7; refused at 7 again: said, and left for the next connect.
    expect(asked).toEqual([0, 7])
    expect(one.pushed()).toEqual({ after: 7, h: want.h })
    expect(one.said).toEqual([
      "the server refused the node's journal from line 7 (a line is out of order); it is given again on the next connect",
    ])
  })

  it('gives nothing while the link is down, and never a batch larger than a frame', async () => {
    const one = agent()
    let gave = 0
    const down = new FeedPush({
      // biome-ignore lint/suspicious/noExplicitAny: the three members the pusher reads, faked
      agent: one.fake as any,
      give: async () => {
        gave++
        return { took: 0, held: { seq: 0, h: '0'.repeat(64) } }
      },
      linked: () => false,
    })
    await down.kick()
    expect(gave).toBe(0)
    expect(one.said).toEqual([])

    const large = agent()
    const huge = new FeedPush({
      agent: {
        ...large.fake,
        get pushed() {
          return large.pushed()
        },
        pushWith: async (give: (batch: FeedBatch) => Promise<FeedTaken>) => {
          await give({
            node: NODE,
            epoch: { id: '0123456789abcdef', at: '2026-12-09T09:00:00.000Z' },
            after: 3,
            h: '0'.repeat(64),
            lines: ['x'.repeat(70_000)],
            to: { seq: 4, h: '0'.repeat(64) },
          })
          return { took: 1, refused: null }
        },
        // biome-ignore lint/suspicious/noExplicitAny: the three members the pusher reads, faked
      } as any,
      give: async () => {
        gave++
        return { took: 1, held: { seq: 4, h: '0'.repeat(64) } }
      },
      linked: () => true,
    })
    await huge.kick()
    expect(gave).toBe(0)
    expect(large.said[0]).toMatch(
      /line 4 .*more than a tade\/1 frame carries.*no further than line 3/,
    )
    // Given up on, rather than tried again and again.
    await huge.kick()
    expect(large.said).toHaveLength(1)
  })

  it('gives a line the node wrote far larger than a frame, cut to fit as it was written', async () => {
    const master = new HeldFeeds({ root: join(dir, 'master-large'), index: makeScriptedIndex() })
    await master.openAll()
    const node = await NodeAgent.open({
      home: join(dir, 'node-large'),
      name: NODE,
      provider: 'none',
      secret: () => undefined,
      makeIndex: makeScriptedIndex,
    })
    try {
      node.say(`the agent's tool call was ${'x'.repeat(200_000)}`)
      node.say('written after it')
      await expect.poll(async () => (await node.read(['warning'])).length).toBe(2)
      const push = new FeedPush({
        agent: node,
        give: async (batch) => {
          const taken = await master.take(batch)
          if ('took' in taken)
            return { took: taken.took, held: { seq: taken.held.seq, h: taken.held.h } }
          return { refused: taken.refused, want: taken.want }
        },
        linked: () => true,
      })
      await push.kick()
      // Nothing was stuck on it: the master holds every line, the one after it too.
      expect(node.pushed.after).toBe(node.seq)
      expect((await master.summary(NODE))?.n).toBe(2)
      const [cut, after] = await node.read(['warning'])
      expect(cut?.detail.message).toMatch(
        /^the agent's tool call was x+… \(cut from 200026 characters/,
      )
      expect(after?.detail.message).toBe('written after it')
    } finally {
      await node.close()
      await master.close()
    }
  })
})
