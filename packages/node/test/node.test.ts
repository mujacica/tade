import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROUTES, withUpstreams } from '@tade/egress'
import { HeldFeeds } from '@tade/journal'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { listen } from '@tade/server/socket'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { TADE_ROOT } from '../src/code.ts'
import { NodeAgent } from '../src/node.ts'
import { openProvider, SANDBOX_PROVIDERS } from '../src/providers.ts'
import { supervisionFolder } from '../src/supervised.ts'
import { nodeUnit } from '../src/unit.ts'

const KEY = 'sk-ant-api03-FAKE-node'
const dir = mkdtempSync(join(tmpdir(), 'tade-node-'))
let anthropic: AnthropicFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
})
afterAll(async () => {
  await anthropic.close()
  rmSync(dir, { recursive: true, force: true })
})

/** A port nothing listens on, for a relay on a box that shares the host's network. */
function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo
      s.close(() => resolve(port))
    })
  })
}

/** A call to the Anthropic route from inside a box, the way a harness makes one: by its base URL. */
const CALL = `fetch(process.env.ANTHROPIC_BASE_URL+'/v1/messages',{method:'POST',headers:{'content-type':'application/json','x-api-key':process.env.ANTHROPIC_API_KEY},body:JSON.stringify({model:'claude-sonnet-5-5',max_tokens:8,messages:[{role:'user',content:'say ok'}]})}).then(r=>r.text()).then(t=>console.log(t),e=>{console.log('failed: '+e.message);process.exit(1)})`

describe('the provider registry', () => {
  it('names every provider, and says which there are for a name it has not', () => {
    expect(Object.keys(SANDBOX_PROVIDERS).sort()).toEqual(['firecracker', 'gvisor', 'none'])
    expect(openProvider('none', { root: join(dir, 'x') }).name).toBe('none')
    expect(() => openProvider('docker', { root: dir })).toThrow(
      'there is no sandbox provider called docker: there is firecracker, gvisor, none',
    )
  })
})

describe('a node, on boxes that contain nothing', () => {
  it('starts a box whose only way out is its socket, and whose calls are its usage', async () => {
    const node = await NodeAgent.open({
      home: join(dir, 'node-none'),
      name: 'ipax-test',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    try {
      const box = await node.start({
        id: 'box-1',
        task: 'tade/node-test',
        person: 'u_amir',
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      const ran = await box.exec(['node', '-e', CALL], { timeoutMs: 20_000 })
      expect(ran.stdout).toContain('ok from the fake')
      // The key is the node's: what reached the provider has it, the box never did.
      expect(anthropic.heard.at(-1)?.headers['x-api-key']).toBe(KEY)
      const env = await box.exec(['sh', '-c', 'env'])
      expect(env.stdout).not.toContain(KEY)
      expect(env.stdout).toContain('ANTHROPIC_API_KEY=tade-egress-placeholder')
      await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      const [usage] = await node.read(['usage'])
      expect(usage).toMatchObject({
        task: 'tade/node-test',
        actor: 'agent:tade/node-test',
        for: 'u_amir',
        detail: { provider: 'anthropic', harness: 'claude-code' },
      })
      // Started again as it was: the same box, adopted, never refused for its name.
      const again = {
        id: 'box-1',
        task: 'tade/node-test',
        person: 'u_amir',
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      } as const
      expect(await node.start(again)).toBe(box)
      expect(await node.read(['warning'])).toEqual([])
      // For somebody else: not theirs to work in, so cleared, made again, and said.
      expect(await node.start({ ...again, person: null })).not.toBe(box)
      const [said] = await node.read(['warning'])
      expect(said?.detail.message).toMatch(/was made for somebody else, so it was cleared/)
      await node.stop('box-1')
      await node.stop('box-1')
      expect(await node.provider.list()).toEqual([])
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('takes down what it began when a box cannot be made', async () => {
    const node = await NodeAgent.open({
      home: join(dir, 'node-bad'),
      name: 'ipax-test',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    try {
      // A key in the environment is refused by the provider: nothing is left open.
      await expect(
        node.start({
          id: 'box-2',
          task: 'tade/x',
          person: null,
          harness: 'claude-code',
          route: { kind: 'anthropic' },
          env: { LEAK: 'sk-ant-api03-nope' },
        }),
      ).rejects.toThrow()
      await expect(
        node.start({
          id: 'box-2',
          task: 'tade/x',
          person: null,
          harness: 'claude-code',
          route: { kind: 'anthropic' },
        }),
      ).resolves.toBeTruthy()
      await node.stop('box-2')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('pushes its journal to the master, which takes it once and in order', async () => {
    const master = new HeldFeeds({ root: join(dir, 'master-machines'), index: makeScriptedIndex() })
    await master.openAll()
    const socket = join(dir, 'master.sock')
    const server = await listen(socket, {
      hello: async () => ({}),
      append: async () => ({}),
      take: async (given) => ({ taken: await master.take(given) }),
      enrol: async () => {
        throw new Error('this master enrols nothing')
      },
    })
    const node = await NodeAgent.open({
      home: join(dir, 'node-push'),
      name: 'ipax-push',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      master: socket,
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
    })
    try {
      const box = await node.start({
        id: 'box-3',
        task: 'tade/push',
        person: null,
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      // A refusal is a line in the node's journal: an unknown route, asked for from inside the box.
      await box.exec(
        [
          'node',
          '-e',
          `fetch('http://127.0.0.1:'+process.env.HTTPS_PROXY.split(':').pop()+'/nowhere').then(r=>console.log(r.status))`,
        ],
        { timeoutMs: 20_000 },
      )
      await expect.poll(() => node.read(['egress_refused'])).toHaveLength(1)
      expect(await node.push()).toBe(1)
      expect(await node.push()).toBe(0)
      expect((await master.summary('ipax-push'))?.n).toBe(1)
      await node.stop('box-3')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
      server.close()
      await master.close()
    }
    // A node opened again on the same home is the same node, and starts from where the master's copy ends.
    const again = await NodeAgent.open({
      home: join(dir, 'node-push'),
      name: 'ipax-push',
      provider: 'none',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      makeIndex: makeScriptedIndex,
    })
    await again.close()
    await expect(
      NodeAgent.open({
        home: join(dir, 'node-push'),
        name: 'someone-else',
        provider: 'none',
        secret: (name) => (name === 'anthropic' ? KEY : undefined),
        makeIndex: makeScriptedIndex,
      }),
    ).rejects.toThrow(/another node's/)
    expect(JSON.parse(readFileSync(join(dir, 'node-push', 'node.json'), 'utf8')).name).toBe(
      'ipax-push',
    )
  })
})

describe('a node on gVisor', () => {
  it('reaches a model only through the box’s socket, and nothing else at all', async (ctx) => {
    const probe = await new GvisorProvider({ root: join(dir, 'probe') }).probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    const node = await NodeAgent.open({
      home: join(dir, 'node-gv'),
      name: 'ipax-gv',
      provider: 'gvisor',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      makeIndex: makeScriptedIndex,
    })
    try {
      const box = await node.start({
        id: `gv-${process.pid}`,
        task: 'tade/gv',
        person: null,
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      try {
        const ran = await box.exec(['node', '-e', CALL], { timeoutMs: 30_000 })
        expect(ran.stdout, ran.stderr).toContain('ok from the fake')
        // The fake is on the host's loopback; from inside, only the relay reaches it.
        const direct = await box.exec(
          [
            'node',
            '-e',
            `fetch('${anthropic.url}/v1/messages').then(()=>console.log('reached'),()=>console.log('no way'))`,
          ],
          { timeoutMs: 20_000 },
        )
        expect(direct.stdout.trim()).toBe('no way')
        await expect.poll(() => node.read(['usage'])).toHaveLength(1)
      } finally {
        await node.stop(box.info.id)
      }
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  }, 120_000)

  // Shown Tade's packages its hooks run and nothing else of the checkout, and
  // the mount points those needed in the image gone with the box.
  it('shows a box the code its hooks run, never the checkout’s .git, and takes its mount points out after', async (ctx) => {
    const probe = await new GvisorProvider({ root: join(dir, 'probe') }).probe()
    if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    const home = join(dir, 'node-code')
    const node = await NodeAgent.open({
      home,
      name: 'ipax-code',
      provider: 'gvisor',
      secret: (name) => (name === 'anthropic' ? KEY : undefined),
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      makeIndex: makeScriptedIndex,
    })
    const image = join(home, 'boxes', 'image')
    const id = `code-${process.pid}`
    try {
      const box = await node.start({
        id,
        task: 'tade/code',
        person: null,
        harness: 'claude-code',
        route: { kind: 'anthropic' },
      })
      const hook = join(TADE_ROOT, 'packages', 'harnesses', 'claude', 'src', 'hook.mjs')
      expect((await box.exec(['test', '-r', hook])).code).toBe(0)
      // A checkout's history, there on the host, and not in the box.
      expect(existsSync(join(TADE_ROOT, '.git'))).toBe(true)
      const git = await box.exec(['ls', '-A', join(TADE_ROOT, '.git')])
      expect(git.code).not.toBe(0)
      const top = await box.exec(['ls', '-A', TADE_ROOT])
      expect(top.stdout.trim().split('\n').sort()).toEqual(['node_modules', 'packages'])
      const made = join(image, supervisionFolder(home, id))
      expect(existsSync(made)).toBe(true)
      await node.stop(id)
      expect(existsSync(made)).toBe(false)
      expect(existsSync(join(image, home))).toBe(false)
      // Shared by every box, and no box is left to need it.
      expect(existsSync(join(image, TADE_ROOT))).toBe(false)
      expect(existsSync(join(image, 'usr'))).toBe(true)
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  }, 120_000)
})

describe('the unit a node runs under', () => {
  // Its boxes are in scopes of their own (`scopesFor`), never under it.
  it('stops the node alone and delegates nothing, so its boxes are never its to end', () => {
    const unit = nodeUnit({
      execStart: '/usr/bin/node /opt/tade/node.ts',
      home: '/var/lib/tade-node',
    })
    expect(unit).not.toContain('Delegate=')
    expect(unit).toContain('KillMode=mixed')
    expect(unit).toContain('Environment=TADE_NODE_HOME=/var/lib/tade-node')
    expect(() => nodeUnit({ execStart: 'x\nExecStartPre=rm -rf /', home: '/h' })).toThrow(
      /line break/,
    )
  })
})
