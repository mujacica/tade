import { writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { BOXED_HARNESSES, type BoxedHarness, NodeAgent, nodeHandler } from '@tade/node'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  STAND_IN,
  startStandIn,
  writeStandInModels,
} from '../../../test/fixtures/stand-in-model.ts'
import { ROUTES, withUpstreams } from '../../egress/src/index.ts'
import { fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { FeedPush } from '../../node/src/push.ts'
import { openServerTade } from '../src/server-tade.ts'

// On ipax, 12 Dec 2026, five agents were reopened in boxes on a node with no
// Anthropic key and failed every model call for two hours: their server saw
// lanes running and steers accepted, and nobody was told. Now a node never
// starts an agent that could only fail, its server hears why as its own, the
// task reads blocked with the sentence, and the orchestrator is told.
//
// In a `none` box. Real: the server, its journal, its Tade and queue, `tade/1`,
// the node and its proxy. Stand-ins: the orchestrator's model, the agent and
// its provider — and no key at all, which is the point.

const STAND_IN_CLAUDE = join(
  import.meta.dirname,
  '../../harnesses/claude/test/fixtures/claude-in-a-box.mjs',
)
const PROJECT = 'tade'
const SAYS = 'the anthropic route has no key on this node'

const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  'claude-code': {
    ...(BOXED_HARNESSES['claude-code'] as BoxedHarness),
    adapter: (at) =>
      (BOXED_HARNESSES['claude-code'] as BoxedHarness).adapter({ ...at, bin: STAND_IN_CLAUDE }),
  },
}

const closing: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function until(what: string, check: () => boolean | Promise<boolean>, ms = 60_000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

describe('a server whose node holds no credential for its agent’s route', () => {
  it('starts nothing, hears why as its own, reads the task blocked and tells the orchestrator once', async () => {
    const anthropic = await fakeAnthropic({ key: 'sk-ant-api03-FAKE-never-held' })
    closing.push(() => anthropic.close())
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-server-refused-')
    const standIn = await startStandIn()
    closing.push(() => standIn.close())
    const piDir = tmp('tade-server-refused-pi-')
    writeStandInModels(piDir, standIn.url)
    vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
    closing.push(async () => vi.unstubAllEnvs())
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'projects:',
        `  ${PROJECT}:`,
        `    root: ${repo.root}`,
        'orchestrator:',
        `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
        'workers:',
        '  routes:',
        '    default:',
        '      harness: claude-code',
        '      provider: anthropic',
        '',
      ].join('\n'),
    )
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    closing.push(() => server.close())
    const tade = await openServerTade({ server, trouble: () => {} })
    closing.push(() => tade.close())
    await until('the orchestrator up', () => tade.heart.orchestrator.started)
    const node = await NodeAgent.open({
      home: tmp('tade-n-'),
      name: 'ipax',
      provider: 'none',
      // No key and no subscription: what ipax had.
      secret: () => undefined,
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    closing.push(async () => {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    })
    const key = makeDeviceKey()
    const enrolled = await server.linked!.enrol(server.owner, {
      key: key.publicKey,
      label: 'ipax',
      kind: 'node',
    })
    const client = new LinkClient({
      url: `http://127.0.0.1:${server.port}`,
      device: enrolled.id,
      sign: (text) => signWith(key.privateKey, text),
      backoff: () => 50,
      node: nodeHandler(node),
    })
    closing.push(() => client.close())
    // The node's journal goes to its server as `tade node run` sends it.
    const push = new FeedPush({
      agent: node,
      give: (batch) => client.give(batch),
      linked: () => client.status === 'open',
    })
    const unwatch = node.onWritten(() => void push.kick())
    closing.push(async () => {
      unwatch()
      await push.stop()
    })
    client.connect()
    await client.ready()
    void push.kick()
    await until('the node held', () => server.nodes.linked.length === 1)

    const task = `${PROJECT}/boxed`
    await tade.client.createTask({
      project: PROJECT,
      slug: 'boxed',
      intent: 'say ok from a box',
      harness: 'claude-code',
      start: { after: [], prompt: 'say ok', touches: [] },
    })
    // The queue tries it: it is refused before a box is made.
    await until('its refusal heard by the server', async () => {
      await tade.heart.queueTools().advance()
      return (await tade.client.events({ types: ['egress_refused'], task })).length > 0
    })
    expect(node.held()).toEqual([])
    expect(await node.provider.list()).toEqual([])
    expect(anthropic.heard).toHaveLength(0)

    // Heard as the server's own, naming the node and the cure.
    const heard = await tade.client.events({ types: ['egress_refused'], task })
    expect(heard).toEqual([
      expect.objectContaining({
        actor: 'node:ipax',
        detail: expect.objectContaining({
          why: 'no credential',
          what: 'started',
          says: `${SAYS}, and it holds no anthropic subscription for its owner`,
          node: 'ipax',
        }),
      }),
    ])

    // The task reads blocked, with the sentence, and not as queued work that will start by itself.
    await until('the task blocked', () =>
      tade.heart.state.panes.some((pane) => pane.task === task && pane.state === 'blocked'),
    )
    expect(tade.heart.state.panes.find((pane) => pane.task === task)?.reason).toBe(
      `model calls refused: ${SAYS}, and it holds no anthropic subscription for its owner`,
    )
    // And the orchestrator was told, once, with what would mend it.
    const told = tade.heart.state.transcript.entries.filter(
      (entry) => 'text' in entry && entry.text.includes(`${task}'s agent cannot work`),
    )
    expect(told).toHaveLength(1)
    expect(told[0] && 'text' in told[0] ? told[0].text : '').toContain(
      "To mend it, give this node a key for the anthropic route, or sign its owner in to their anthropic subscription on the server's setup",
    )
  }, 180_000)
})
