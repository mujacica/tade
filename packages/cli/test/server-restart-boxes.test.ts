import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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
import { openServerTade } from '../src/server-tade.ts'

// A server restarted — an install, an upgrade — while its agents work in
// boxes on its node, which restarted with it and found their boxes again
// (`findAgain`). Its queue looks again and starts the work it knew was
// running: that is a coming back to the agent in the box that keeps it, with
// the work in its checkout, never a start refused for the box's name (as
// every agent on ipax was, on 2026-12-11) nor a second agent launched beside it.
//
// In a \`none\` box. Real: the server, its journal, its Tade and queue,
// \`tade/1\`, the node, its proxy, the box and its tmux. Stand-ins: the
// orchestrator's model (never asked), the agent and its provider (fakes).

const KEY = 'sk-ant-api03-FAKE-server-restart'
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

describe('a server restarted while its agent works in a box', () => {
  it('comes back to the agent in its box, keeping the work in it', async () => {
    const anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
    closing.push(() => anthropic.close())
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-server-restart-')
    const standIn = await startStandIn()
    closing.push(() => standIn.close())
    const piDir = tmp('tade-server-restart-pi-')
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
    const secret = (name: string) => (name === 'anthropic' ? KEY : undefined)
    const nodeHome = tmp('tade-n-')
    const relayPort = await freePort()
    const openNode = () =>
      NodeAgent.open({
        home: nodeHome,
        name: 'ipax',
        provider: 'none',
        secret,
        routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
        relayPort,
        harnesses: HARNESSES,
      })
    /** The server, its Tade and the node, opened on their homes and linked. */
    const open = async () => {
      const server = await Server.open({
        home,
        socket: false,
        journal: { batch: { events: 64, ms: 1 } },
        link: { port: 0 },
      })
      const tade = await openServerTade({ server, trouble: () => {} })
      await until('the orchestrator up', () => tade.heart.orchestrator.started)
      const node = await openNode()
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
      client.connect()
      await client.ready()
      await until('the node held', () => server.nodes.linked.length === 1)
      // Closed as a restart closes them: the agents in their boxes go on.
      const close = async () => {
        await client.close()
        await tade.close()
        await server.close()
        await node.close()
      }
      return { server, tade, node, close }
    }

    const task = `${PROJECT}/boxed`
    const before = await open()
    let now = before
    closing.push(async () => {
      for (const one of now.node.held()) await now.node.stop(one.box)
      await now.close()
    })
    await before.tade.client.createTask({
      project: PROJECT,
      slug: 'boxed',
      intent: 'say ok from a box',
      harness: 'claude-code',
      start: { after: [], prompt: 'say ok', touches: [] },
    })
    await until('its box on the node', async () => {
      await before.tade.heart.queueTools().advance()
      return before.node.held().some((box) => box.task === task)
    })
    const [held] = before.node.held()
    const workdir = held?.workdir as string
    writeFileSync(join(workdir, 'uncommitted.txt'), 'work in progress\n')
    await before.close()
    // The person listed a host while it was down: no start reaches a box
    // whose agent works on, so coming back to it hands it the list (on ipax,
    // five boxes kept none through every restart).
    appendFileSync(join(home, 'config.yaml'), 'boxes:\n  allow: [example.com:443]\n')

    // Started again on the same homes: the queue looks, and the agent is come back to.
    const after = await open()
    now = after
    await until('its agent come back to', async () => {
      await after.tade.heart.queueTools().advance()
      return (await after.tade.client.events({ types: ['box_reopened'], task })).length > 0
    })
    expect(await after.tade.client.events({ types: ['box_started'], task })).toHaveLength(1)
    // Come back to by the bring-back (`reopenBoxes`), never "started" again by
    // the queue: a box start counts as started, so the queue has only the one.
    const started = await after.tade.client.events({ types: ['queue_started'], task })
    expect(started).toHaveLength(1)
    expect(started[0]?.detail).not.toHaveProperty('reopened')
    expect(await after.tade.client.events({ types: ['queue_held'], task })).toEqual([])
    // The same box, the agent in it working still, and the work in it kept.
    expect(after.node.held()).toEqual([
      expect.objectContaining({
        box: held?.box,
        workdir,
        lanes: [{ lane: `${task}/agent`, alive: true }],
      }),
    ])
    expect(readFileSync(join(workdir, 'uncommitted.txt'), 'utf8')).toBe('work in progress\n')
    const [kept] = readdirSync(join(nodeHome, 'started'))
    const start = JSON.parse(readFileSync(join(nodeHome, 'started', kept as string), 'utf8')).start
    expect(start).toMatchObject({ id: held?.box, allow: ['example.com:443'] })
    const warned = await after.tade.client.events({ types: ['warning'] })
    expect(warned.map((one) => String(one.detail.message))).not.toContainEqual(
      expect.stringContaining('boxes.allow'),
    )
    expect(after.tade.client.runs().map((run) => run.task)).toContain(task)
  }, 180_000)
})
