import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../test/fixtures/fake-anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// A node restarted under Tade's own agent in a box, mid-turn. Its lane is a
// terminal of the node's own and ends with it, while the agent works on in its
// agent host: the node started again takes the run back and opens a lane onto
// it again, and the turn goes on to its end. Before, the node looked for lanes
// that outlived it — tmux's — found none, and the agent worked on with nothing
// watching or supervising it. On `none`, and a scripted model reached through
// the node's egress proxy.

const KEY = 'sk-ant-api03-FAKE-restart-durable'
// Short: a box's channel sockets are under it, and a socket's path is held to about a hundred bytes.
const dir = mkdtempSync('/tmp/trd-')
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

async function until(what: () => boolean | Promise<boolean>, label: string, ms: number) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

describe('a node restarted under a durable agent mid-turn', () => {
  let model: FakeAnthropic | null = null
  afterAll(async () => {
    await model?.close()
  })

  it('takes the agent back from its agent host, opens its lane again, and the turn goes on', async () => {
    model = await startFakeAnthropic({
      tool: {
        name: 'bash',
        // Mid-turn while the node restarts: begun, then finished after it is back.
        input: {
          command:
            'touch begun; while [ ! -e carry-on.flag ]; do sleep 0.1; done; echo finished > made.txt',
          description: 'Wait, then write a file',
        },
      },
      finalText: 'Written.',
    })
    const home = join(dir, 'node')
    const relayPort = await freePort()
    const open = () =>
      NodeAgent.open({
        home,
        name: 'restarted',
        provider: 'none',
        secret: (name) => (name === 'anthropic' ? KEY : undefined),
        routes: withUpstreams(ROUTES, { anthropic: model?.url ?? '' }),
        makeIndex: makeScriptedIndex,
        relayPort,
      })
    const id = `restart-${process.pid}`
    const lane = 'tade/restart/agent'
    let node = await open()
    try {
      const ask = nodeHandler(node).ask
      await ask('start', {
        box: id,
        task: 'tade/restart',
        person: null,
        harness: 'durable',
        route: 'anthropic',
        approvals: 'bypass',
      })
      await ask('launch', {
        box: id,
        lane,
        prompt: 'write the file',
        model: 'family/default',
        cols: 120,
        rows: 40,
      })
      const box = await node.provider.reopen(id)
      if (!box) throw new Error('its box is gone')
      const has = (path: string) =>
        box.read(path).then(
          () => true,
          () => false,
        )
      await until(() => has('begun'), 'its command to begin', 90_000)
      expect(await node.read(['turn_done'])).toHaveLength(0)
      expect(await has('made.txt')).toBe(false)

      await node.close()
      node = await open()

      // Found again, its lane open onto it and its run supervised.
      expect(node.held()).toEqual([
        expect.objectContaining({ box: id, lanes: [{ lane, alive: true }] }),
      ])
      // Its agent dials its channel again by itself, and says it is mid-turn when it has.
      await until(
        async () => (await node.read(['turn_started'])).length === 2,
        'its agent to be heard again',
        30_000,
      )
      // And it keeps working: the command it was running ends, and its turn after it.
      await box.write('carry-on.flag', '')
      await until(
        async () =>
          (await node.read(['turn_done'])).some(
            (line) => (line.detail as { status?: string }).status === 'ok',
          ),
        'its turn to end',
        90_000,
      )
      expect(new TextDecoder().decode(await box.read('made.txt'))).toBe('finished\n')
      expect(node.held()).toEqual([
        expect.objectContaining({ box: id, lanes: [{ lane, alive: true }] }),
      ])
      // Its lane shows the agent: what a terminal opened on it is sent.
      let shown = ''
      const terminal = await node.attach(
        lane,
        'watch',
        (bytes) => {
          shown += new TextDecoder().decode(bytes)
        },
        () => {},
      )
      if (typeof terminal === 'string') throw new Error(terminal)
      await until(() => shown.includes('Written.'), 'its lane to show the turn', 20_000)
      terminal.close()
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  }, 240_000)
})
