import { writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import {
  BOXED_HARNESSES,
  type BoxedHarness,
  NodeAgent,
  nodeHandler,
  openProvider,
} from '@tade/node'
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
import { openServerTade } from '../src/server-tade.ts'

// Agents the server's queue starts run in boxes on a node, never on the
// server's machine (design §6.2, §7) — end to end, over `tade/1`:
//
// a task queued on the server's own Tade before any node has linked waits for
// one, held and said so, and is started by its queue, by rule, once one has; its
// agent is launched in a box on the node linked to it, under its harness's own
// adapter, in a lane held by tmux inside the box; `box_started` is journalled;
// the lane opens from a linked device over `tade/1`; and stopping the agent
// takes the box down and journals `box_stopped`. Nothing about the agent is on
// the server's machine: no lane of its own, no process.
//
// In a `none` box everywhere, and in gVisor where runsc can make one. Real:
// the server, its journal, its Tade and queue, `tade/1`, the node, its proxy,
// the box and its tmux. Stand-ins: the model the orchestrator would use
// (`stand-in-model.ts`, never asked here), the agent (Claude Code's shape,
// `harnesses-claude`'s `claude-in-a-box.mjs`, in the package a box is shown)
// and the provider its model call reaches (a fake).

const KEY = 'sk-ant-api03-FAKE-server-boxes'
const STAND_IN_CLAUDE = join(
  import.meta.dirname,
  '../../harnesses/claude/test/fixtures/claude-in-a-box.mjs',
)
const PROJECT = 'tade'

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

describe.each(['none', 'gvisor'])('a queued task on the server, in a %s box', (provider) => {
  it('starts in a box on the node, opens over tade/1, and its stop is journalled', async (ctx) => {
    if (provider === 'gvisor') {
      const probe = await openProvider('gvisor', { root: tmp('tade-server-boxes-probe-') }).probe()
      if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    }
    const anthropic = await fakeAnthropic({
      key: KEY,
      reply: 'ok from the fake',
    })
    closing.push(() => anthropic.close())
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-server-boxes-')
    const standIn = await startStandIn()
    closing.push(() => standIn.close())
    const piDir = tmp('tade-server-boxes-pi-')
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
        // Its agents on Claude Code, by a key route: the node's proxy holds the key.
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
    // Up before anything else, so closing at the end stops it rather than its start.
    await until('the orchestrator up', () => tade.heart.orchestrator.started)

    // The node, holding the key: the only credential here, and a fake's.
    const secret = (name: string) => (name === 'anthropic' ? KEY : undefined)
    const node = await NodeAgent.open({
      // Short: the box's tmux socket goes under it, and a socket's path is held to 108 bytes.
      home: tmp('tade-n-'),
      name: 'ipax',
      provider,
      secret,
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    closing.push(async () => {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    })
    const link = async (kind: 'local' | 'node') => {
      const key = makeDeviceKey()
      const enrolled = await server.linked!.enrol(server.owner, {
        key: key.publicKey,
        label: kind === 'node' ? 'ipax' : 'the laptop',
        kind,
      })
      const client = new LinkClient({
        url: `http://127.0.0.1:${server.port}`,
        device: enrolled.id,
        sign: (text) => signWith(key.privateKey, text),
        backoff: () => 50,
        ...(kind === 'node' ? { node: nodeHandler(node, secret) } : {}),
      })
      closing.push(() => client.close())
      client.connect()
      await client.ready()
      return client
    }
    // Queued on the server's own Tade before any node has linked — a switch's
    // handed-over queue, on a server just started (TADE-16): held, waiting
    // for a node, and said so where the desk and the briefing read the queue.
    // Never tried, so never a failed start that only a person could clear.
    const task = `${PROJECT}/boxed`
    await tade.client.createTask({
      project: PROJECT,
      slug: 'boxed',
      intent: 'say ok from a box',
      harness: 'claude-code',
      start: { after: [], prompt: 'say ok', touches: [] },
    })
    expect(server.nodes.linked).toEqual([])
    expect(await tade.heart.queueTools().advance()).toEqual([])
    expect(await tade.heart.queueTools().describe()).toContain(
      `- ${task} — held: waiting for a node to link`,
    )
    expect(await tade.client.events({ types: ['queue_held', 'run_started'], task })).toEqual([])

    // A node links, and the queue starts it by its own rule.
    await link('node')
    await until('the node held', () => server.nodes.linked.length === 1)
    await until('its box on the node', async () => {
      await tade.heart.queueTools().advance()
      return node.held().some((box) => box.task === task)
    })
    const started = await tade.client.events({ types: ['box_started'], task })
    expect(started).toHaveLength(1)
    expect(started[0]?.detail).toMatchObject({
      node: expect.any(String),
      lane: `${task}/agent`,
      harness: 'claude-code',
      route: 'anthropic',
    })
    expect(await tade.client.events({ types: ['queue_started'], task })).toHaveLength(1)
    // Working, as everything that counts agents reads it, and nothing of it on this machine.
    expect(tade.client.runs().map((run) => run.task)).toContain(task)
    expect(tade.client.lanes().some((lane) => lane.task === task)).toBe(false)

    // Its lane, opened from a linked device over tade/1, from the node holding it.
    const laptop = await link('local')
    let shown = ''
    const terminal = await laptop.open(`${task}/agent`, 'take', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    await until('the agent’s answer', () => shown.includes('answer: ok from the fake'))
    terminal.write(new TextEncoder().encode('hello\r'))
    await until('what was typed, at the agent', () => shown.includes('got:hello'))
    // The key is the node's: it reached the provider, and the box never held it.
    expect(anthropic.heard.at(-1)?.headers['x-api-key']).toBe(KEY)

    // Stopped: the box gone on the node, and the stop journalled on the server.
    let ended: string | null = null
    await laptop.open(`${task}/agent`, 'watch', {
      bytes: () => {},
      closed: (why) => (ended = why),
    })
    await tade.client.stopAgent(task)
    expect(node.held()).toEqual([])
    await until('the watcher told', () => ended !== null)
    const stopped = await tade.client.events({ types: ['box_stopped'], task })
    expect(stopped).toHaveLength(1)
    expect(stopped[0]?.detail).toMatchObject({ box: started[0]?.detail.box })
    expect(tade.client.runs().map((run) => run.task)).not.toContain(task)
  }, 180_000)
})
