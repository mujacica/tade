import { mkdtempSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import type { LaunchSpec, WorkerSpec } from '@tade/harnesses-core'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, describe, expect, it } from 'vitest'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import type { BoxedHarness } from '../src/harnesses.ts'
import { NodeAgent } from '../src/node.ts'

// A route's fallback model, handed to a boxed agent's launch as its model is:
// carried over `tade/1`'s `launch` into the WorkerSpec its adapter on the node
// is given, so the harness in the box moves on a content-policy refusal as one
// on the host does. The agent itself is a stand-in that idles, so nothing here
// reaches a provider.

const KEY = 'sk-ant-api03-FAKE-fallback'

// Short, as a node's home must be: its agents' channels are sockets under it
// (`canSupervise`), and the suite's tmp folder is too deep for them.
const dir = mkdtempSync(join(tmpdir(), 'tade-fb-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** A fake that keeps what each launch was handed, and runs something alive in its lane. */
class CaptureAdapter extends FakeAdapter {
  readonly specs: WorkerSpec[] = []
  override launchSpec(spec: WorkerSpec): LaunchSpec {
    this.specs.push(spec)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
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

describe('the fallback a boxed launch is handed', () => {
  it('reaches the WorkerSpec its adapter launches, spelled as the route spells it', async () => {
    const adapter = new CaptureAdapter()
    const harness: BoxedHarness = {
      routes: ['anthropic'],
      why: '',
      env: () => ({}),
      files: () => ({}),
      adapter: () => adapter,
    }
    const node = await NodeAgent.open({
      home: join(dir, 'n'),
      name: 'fallback-test',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: 'http://127.0.0.1:9' }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
      harnesses: { capture: harness },
    })
    try {
      await node.start({
        id: 'box-fb',
        task: 'app/fix',
        person: null,
        harness: 'capture',
        route: { kind: 'anthropic' },
      })
      await node.launch({
        box: 'box-fb',
        lane: 'app/fix/agent',
        model: 'faux/opus',
        fallback: 'faux/haiku',
        cols: 80,
        rows: 24,
      })
      expect(adapter.specs[0]?.model).toEqual({ id: 'faux/opus' })
      expect(adapter.specs[0]?.fallback).toEqual({ id: 'faux/haiku' })
      // And nothing where none was handed: a wish nothing reads is not handed over.
      await node.launch({
        box: 'box-fb',
        lane: 'app/fix/again',
        model: 'faux/opus',
        cols: 80,
        rows: 24,
      })
      expect(adapter.specs[1]?.fallback).toBeUndefined()
    } finally {
      for (const one of node.held()) await node.stop(one.box).catch(() => {})
      await node.close()
    }
  })
})
