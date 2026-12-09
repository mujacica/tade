import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { afterAll, describe, expect, it } from 'vitest'
import { BOXED_HARNESSES, type BoxedHarness } from '../src/harnesses.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent, tmuxFolder } from '../src/node.ts'

// A box's lane whose agent has gone, opened over `tade/1`: answered at once,
// saying it has gone and how, rather than waited on for ever — and a node
// whose home is a long way down still runs its boxes' lanes, because a box
// with no boundary keeps its tmux socket in a short folder of the node's.
// The agent is a stand-in that exits straight away, as a harness that is not
// installed does; nothing here reaches a provider.

const dir = mkdtempSync(join(tmpdir(), 'tade-gone-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

// What a box whose harness is missing does: says so, and exits 127.
const CLAUDE = join(dir, 'claude')
writeFileSync(CLAUDE, `#!/bin/sh\necho 'claude: command not found'\nexit 127\n`)
chmodSync(CLAUDE, 0o755)

const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  'claude-code': {
    ...(BOXED_HARNESSES['claude-code'] as BoxedHarness),
    adapter: (at) =>
      (BOXED_HARNESSES['claude-code'] as BoxedHarness).adapter({ ...at, bin: CLAUDE }),
  },
}
const secret = (name: string) => (name === 'anthropic' ? 'sk-ant-api03-FAKE-gone' : undefined)

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

async function until(what: () => boolean, label: string, ms = 15_000) {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function device(server: Server, kind: 'local' | 'node', node?: NodeAgent) {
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

describe('a box’s lane whose agent has gone, over tade/1', () => {
  it('answers at once that it has gone and how, under a node home a long way down', async () => {
    // 58 bytes: as deep as a node's agents' channels allow (`canSupervise`),
    // where a socket in the box's own home (`<home>/boxes/<box>/home/…`) would
    // be past 140.
    const home = join(dir, 'deep-'.padEnd(Math.max(5, 57 - dir.length), 'x'))
    const server = await Server.open({
      home: join(dir, 'server'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    const node = await NodeAgent.open({
      home,
      name: 'ipax-gone',
      provider: 'none',
      secret,
      routes: withUpstreams(ROUTES, { anthropic: 'http://127.0.0.1:9' }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    const clients: LinkClient[] = []
    try {
      clients.push(await device(server, 'node', node))
      await until(() => server.nodes.linked.length === 1, 'the node held')
      const task = 'tade/a-task-whose-name-is-long-enough-to-fill-its-box-id'
      const started = await server.nodes.start({
        task,
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        prompt: 'say ok',
      })
      const lane = started.lane
      // Its socket went in the node's short folder for it, not the box's deep home.
      const [held] = node.held()
      expect(held?.box).toBe(started.box)
      expect(Buffer.byteLength(join(tmuxFolder(home, started.box), 'lanes'))).toBeLessThan(100)
      await until(
        () => node.held().some((one) => one.lanes.some((it) => it.lane === lane && !it.alive)),
        'the agent gone',
      )

      const laptop = await device(server, 'local')
      clients.push(laptop)
      let shown = ''
      let closed: string | null = null
      const asked = Date.now()
      await laptop.open(lane, 'take', {
        bytes: (data) => (shown += new TextDecoder().decode(data)),
        closed: (why) => (closed = why),
      })
      await until(() => closed !== null, 'told it has gone', 5_000)
      expect(Date.now() - asked).toBeLessThan(5_000)
      expect(closed).toBe('its program exited with 127')
      // What it last showed came with it: why it went.
      expect(shown).toContain('command not found')
    } finally {
      for (const one of clients) await one.close()
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
      await server.close()
    }
  }, 60_000)
})
