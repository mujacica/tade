import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { afterAll, describe, expect, it } from 'vitest'
import { type FakeAnthropic, startFakeAnthropic } from '../../../test/fixtures/fake-anthropic.ts'
import { nodeHandler } from '../src/link.ts'
import { NodeAgent } from '../src/node.ts'

// The real Claude Code, unmodified, in a box lane: started by the node on the
// line its own adapter writes, with nobody at its screen, its model calls
// leaving only through the node's proxy to a scripted model on this machine —
// never a real key, subscription or provider. It must get from launch to the
// end of its turn by itself: no first-run screen, no trust question, no
// question about bypassing its permissions, no key to approve. And what it
// does reaches the node's journal through its supervision, carried into the
// box: its turn, the call its gate held for a person, and what was decided.
//
// On `none`, which contains nothing, and on gVisor, where the box is shown
// only its supervision's folder and Tade's own code beside the machine's
// programs, and reaches the model only through its egress socket. Where Claude
// Code is not installed here, or runsc cannot make a box, it is said and skipped.

const installed = spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0

const KEY = 'sk-ant-api03-FAKE-boxed-claude'
const dir = mkdtempSync(join(tmpdir(), 'tade-boxed-'))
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

describe.skipIf(!installed).each(['none', 'gvisor'])('Claude Code in a %s box lane', (provider) => {
  let model: FakeAnthropic | null = null
  afterAll(async () => {
    await model?.close()
  })

  it('starts with nobody at its screen, and its gate is held and answered from outside the box', async (ctx) => {
    if (provider === 'gvisor') {
      const probe = await new GvisorProvider({ root: join(dir, 'probe') }).probe()
      if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    }
    model = await startFakeAnthropic({
      tool: { name: 'Bash', input: { command: 'echo hi > gated.txt', description: 'write' } },
      finalText: 'Could not write it.',
    })
    const node = await NodeAgent.open({
      home: join(dir, provider),
      name: 'boxed',
      provider,
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: model.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    let shown = ''
    try {
      const ask = nodeHandler(node, () => undefined).ask
      await ask('start', {
        box: `real-${process.pid}`,
        task: 'tade/real',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        approvals: 'policy',
      })
      await ask('launch', {
        box: `real-${process.pid}`,
        lane: 'tade/real/agent',
        prompt: 'write the file',
        cols: 120,
        rows: 40,
      })
      node.attach(
        'tade/real/agent',
        'watch',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      // Nothing is typed: it reaches its model and asks to run its tool by itself.
      await until(
        async () => (await node.read(['permission_request'])).length > 0,
        'its gate to hold the write',
        60_000,
      )
      const [held] = await node.read(['permission_request'])
      expect(held).toMatchObject({
        task: 'tade/real',
        detail: { tool: 'Bash', summary: 'Bash: echo hi > gated.txt' },
      })
      await ask('decide', {
        lane: 'tade/real/agent',
        request: held?.detail.requestId as string,
        allow: false,
        reason: 'not today',
      })
      await until(
        async () => (await node.read(['turn_done'])).length > 0,
        'the end of its turn',
        60_000,
      )
      const said = await node.read([
        'run_started',
        'turn_started',
        'turn_done',
        'permission_denied',
      ])
      expect(said.map((one) => one.type)).toEqual([
        'run_started',
        'turn_started',
        'permission_denied',
        'turn_done',
      ])
      expect(said.at(-1)?.detail).toEqual({ status: 'ok' })
      // Its model calls went out through the proxy, which wrote what they cost.
      expect(model.requests.length).toBeGreaterThan(0)
      expect((await node.read(['usage'])).length).toBeGreaterThan(0)
      // Refused outside the box, so never run in it.
      const box = await node.provider.reopen(`real-${process.pid}`)
      expect((await box?.exec(['test', '-e', 'gated.txt']))?.code).toBe(1)
      await node.stop(`real-${process.pid}`)
    } catch (cause) {
      ;(cause as Error).message += `\n--- its screen ---\n${shown.slice(-4000)}`
      throw cause
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  }, 150_000)
})
