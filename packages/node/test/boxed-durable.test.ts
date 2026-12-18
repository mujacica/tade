import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../test/fixtures/fake-anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// Tade's own agent in a box (`BOXED_HARNESSES.durable`): its Pi Durable Harness
// on the node, beside the box, and every command it runs inside the box,
// through the box's environment. Its model is a scripted one on this machine,
// reached only through the node's egress proxy, which attaches the node's key
// outside the box — so the test reads, in the model's own requests and in the
// box's environment, that no model credential went into the box. On `none`,
// which contains nothing but is a folder of its own; skipped where there is no
// tmux to hold its lane on the node.

const installed = spawnSync('tmux', ['-V'], { encoding: 'utf8' }).status === 0
const KEY = 'sk-ant-api03-FAKE-boxed-durable'
// Short: a box's channel sockets are under it, and a socket's path is held to about a hundred bytes.
const dir = mkdtempSync('/tmp/tbd-')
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

describe.skipIf(!installed)('Tade’s own agent beside a box', () => {
  let model: FakeAnthropic | null = null
  afterAll(async () => {
    await model?.close()
  })

  it('runs its commands in the box, reaches its model through the box’s way out, and puts no credential in the box', async () => {
    model = await startFakeAnthropic({
      tool: {
        name: 'bash',
        input: { command: 'echo "inside $(pwd)" > made.txt; env', description: 'Write a file' },
      },
      finalText: 'Written.',
    })
    const home = join(dir, 'node')
    const node = await NodeAgent.open({
      home,
      name: 'beside',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: model.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    const id = `durable-${process.pid}`
    try {
      const ask = nodeHandler(node).ask
      await ask('start', {
        box: id,
        task: 'tade/durable',
        person: null,
        harness: 'durable',
        route: 'anthropic',
        approvals: 'bypass',
      })
      await ask('launch', {
        box: id,
        lane: 'tade/durable/agent',
        prompt: 'write the file',
        model: 'family/default',
        cols: 120,
        rows: 40,
      })
      await until(
        async () => (await node.read(['turn_done'])).length > 0,
        'the end of its turn',
        90_000,
      )
      const box = await node.provider.reopen(id)
      if (!box) throw new Error('its box is gone')
      // It ran in the box, in the box's folder.
      const made = new TextDecoder().decode(await box.read('made.txt'))
      expect(made).toBe(`inside ${box.info.workdir}\n`)
      // Its model was reached through the proxy, which attached the key and wrote what it cost.
      expect(model.requests.length).toBeGreaterThan(0)
      expect(model.requests[0]?.model).toBe('claude-opus-5-5')
      expect((await node.read(['usage'])).length).toBeGreaterThan(0)
      // What the command saw of its environment, which the model was handed back: no key, no placeholder.
      const said = JSON.stringify(model.requests.at(-1))
      expect(said).toContain('inside ')
      expect(said).not.toContain(KEY)
      expect(said).not.toContain('ANTHROPIC_API_KEY')
      // Nothing in the box holds it either, and the box was never shown the agent host's socket.
      const found = await box.exec(['sh', '-c', `grep -rl -- '${KEY}' . 2>/dev/null; true`])
      expect(found.stdout.trim()).toBe('')
      const host = readdirSync(join(home, 's'))
      expect(host.length).toBe(1)
      expect(existsSync(join(box.info.workdir, 'run'))).toBe(false)
      const turn = (await node.read(['turn_done'])).at(-1)
      expect(turn?.detail).toMatchObject({ status: 'ok' })
      const lock = join(home, 's', host[0] as string, 'run', 'durable', 'host.lock')
      const hostPid = Number(readFileSync(lock, 'utf8'))
      await node.stop(id)
      // Its agent host on the node ended with it, rather than idling on with nothing to hold.
      await until(
        () => {
          try {
            process.kill(hostPid, 0)
            return false
          } catch {
            return true
          }
        },
        'its agent host to end',
        20_000,
      )
      // Its lanes' tmux on the node went with it.
      expect(existsSync(join(home, 'o'))).toBe(true)
      expect(readdirSync(join(home, 'o'))).toEqual([])
    } catch (cause) {
      const log = join(home, 's')
      if (existsSync(log)) {
        for (const one of readdirSync(log)) {
          const at = join(log, one, 'run', 'durable', 'host.log')
          if (existsSync(at))
            (cause as Error).message +=
              `\n--- host log ---\n${readFileSync(at, 'utf8').slice(-4000)}`
        }
      }
      throw cause
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  }, 150_000)
})
