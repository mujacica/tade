import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { EgressProxy, ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { checkoutFolder } from '../src/checkout.ts'
import {
  type BoxStart,
  egressSocket,
  NodeAgent,
  SET_ASIDE_KEPT_MS,
  setAsideAt,
} from '../src/node.ts'
import { supervisionFolder } from '../src/supervised.ts'
import { HurtBoxes } from './fakes/boxes.ts'
import { VENDOR, withVendor } from './fakes/vendor.ts'

// A node owns its boxes' lives: whatever state it finds one in — stopped by a
// reboot, wedged, gone, or impossible to start — it brings it back before
// anything is asked of it, and its task's work and conversation with it,
// which live in the node's folders rather than in the box. A person hears
// only of a box that could not be brought back, in one sentence. Every box
// here is a fake's (`HurtBoxes`): nothing is contained, and nothing real is
// started.

const KEY = 'sk-ant-api03-FAKE-recover'
const homes: string[] = []
afterAll(() => {
  for (const one of homes) rmSync(one, { recursive: true, force: true })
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

/** A node on `fake`'s boxes in `home`: opened again on the same home and fake, it is the node restarted. */
async function nodeOn(
  home: string,
  fake: HurtBoxes,
  relayPort: number,
  held: Record<string, string> = {},
): Promise<NodeAgent> {
  return NodeAgent.open({
    home,
    name: 'ipax-test',
    provider: () => fake,
    secret: (name) => (name === 'anthropic' ? KEY : held[name]),
    routes: withUpstreams(ROUTES, { anthropic: 'http://127.0.0.1:9' }),
    makeIndex: makeScriptedIndex,
    relayPort,
    answerMs: 500,
    // A subscription is used through its vendor's own binary, which the test declares.
    harnesses: withVendor(),
  })
}

/** A node, a box started on it for a task with a repository, and the task's uncommitted work and conversation. */
async function started(id: string) {
  const base = tmp('tade-recover-')
  homes.push(base)
  const home = join(base, 'n')
  const fake = new HurtBoxes(join(home, 'boxes'))
  const repo = mkrepo()
  repo.commit('first', { 'README.md': 'hello\n' })
  const spec: BoxStart = {
    id,
    task: `tade/${id}`,
    person: 'u_amir',
    harness: 'durable',
    route: { kind: 'anthropic' },
    repo: { from: repo.root, branch: `tade/${id}`, base: repo.head() },
  }
  const port = await freePort()
  const node = await nodeOn(home, fake, port)
  const box = await node.start(spec)
  // What would be lost with the box, were it kept in the box: uncommitted
  // work in its checkout, and its agent's conversation in its supervision.
  writeFileSync(join(checkoutFolder(home, id), 'uncommitted.txt'), 'half done\n')
  writeFileSync(join(supervisionFolder(home, id), 'conversation.jsonl'), '{"said":"hi"}\n')
  return { home, fake, spec, port, node, box }
}

/** That the task's work and conversation are where they were. */
function keptWork(home: string, id: string): void {
  expect(readFileSync(join(checkoutFolder(home, id), 'uncommitted.txt'), 'utf8')).toBe(
    'half done\n',
  )
  expect(readFileSync(join(supervisionFolder(home, id), 'conversation.jsonl'), 'utf8')).toBe(
    '{"said":"hi"}\n',
  )
}

/** Why a box's way out refused a tunnel to `target`, as it says in its answer; null where it opened one. */
function refusedWhy(socket: string, target: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: socket, method: 'CONNECT', path: target })
    req.on('connect', (res, raw) => {
      raw.destroy()
      resolve(res.statusCode === 200 ? null : String(res.headers['x-tade-refused']))
    })
    req.on('error', reject)
    req.end()
  })
}

async function warnings(node: NodeAgent): Promise<string[]> {
  return (await node.read(['warning'])).map((one) => String(one.detail.message))
}

async function done(node: NodeAgent): Promise<void> {
  for (const one of node.held()) await node.stop(one.box).catch(() => {})
  await node.close()
}

describe('a node recovering its boxes', () => {
  it('starts a box a reboot stopped when it is restarted, and the task goes on in it', async () => {
    const { home, fake, spec, port, node } = await started('stopped-1')
    await node.close()
    fake.stopped.add(spec.id)
    const again = await nodeOn(home, fake, port)
    try {
      expect(fake.restarts).toEqual([spec.id])
      expect(again.held()).toMatchObject([{ box: spec.id, state: 'running' }])
      const box = await again.start(spec)
      expect((await box.exec(['echo', 'back'])).stdout).toBe('back\n')
      keptWork(home, spec.id)
      expect(fake.made).toEqual([spec.id])
      expect(await warnings(again)).toEqual([])
    } finally {
      await done(again)
    }
  })

  it('starts a box that stopped while it was held, before its task is started in it again', async () => {
    const { home, fake, spec, node, box } = await started('stopped-2')
    try {
      fake.stopped.add(spec.id)
      expect(await node.start(spec)).toBe(box)
      expect(fake.restarts).toEqual([spec.id])
      expect((await box.exec(['echo', 'back'])).stdout).toBe('back\n')
      keptWork(home, spec.id)
      expect(await warnings(node)).toEqual([])
    } finally {
      await done(node)
    }
  })

  it('starts a wedged box again: running, but not answering', async () => {
    const { home, fake, spec, node, box } = await started('wedged-1')
    try {
      fake.wedged.add(spec.id)
      expect(await node.start(spec)).toBe(box)
      expect(fake.restarts).toEqual([spec.id])
      expect((await box.exec(['echo', 'back'])).stdout).toBe('back\n')
      keptWork(home, spec.id)
      expect(await warnings(node)).toEqual([])
    } finally {
      await done(node)
    }
  })

  it('makes a box that went missing again from what its task keeps, when the node is restarted', async () => {
    const { home, fake, spec, port, node } = await started('missing-1')
    await node.close()
    await fake.lose(spec.id)
    const again = await nodeOn(home, fake, port)
    try {
      expect(fake.made).toEqual([spec.id, spec.id])
      expect(again.held()).toMatchObject([{ box: spec.id, state: 'running' }])
      const box = await again.start(spec)
      expect((await box.exec(['echo', 'back'])).stdout).toBe('back\n')
      expect(fake.made).toEqual([spec.id, spec.id])
      keptWork(home, spec.id)
      expect(await warnings(again)).toEqual([])
    } finally {
      await done(again)
    }
  })

  it('makes a box that went missing while it was held again, and never checks out over its work', async () => {
    const { home, fake, spec, node, box } = await started('missing-2')
    try {
      await fake.lose(spec.id)
      const remade = await node.start(spec)
      expect(remade).not.toBe(box)
      expect(fake.made).toEqual([spec.id, spec.id])
      expect((await remade.exec(['echo', 'back'])).stdout).toBe('back\n')
      keptWork(home, spec.id)
      expect(await warnings(node)).toEqual([])
    } finally {
      await done(node)
    }
  })

  it('makes a box that cannot be started again anew, keeping the work and the conversation', async () => {
    const { home, fake, spec, port, node } = await started('unstartable-1')
    await node.close()
    fake.stopped.add(spec.id)
    fake.unstartable.add(spec.id)
    const again = await nodeOn(home, fake, port)
    try {
      expect(fake.restarts).toEqual([])
      expect(fake.made).toEqual([spec.id, spec.id])
      const box = await again.start(spec)
      expect((await box.exec(['echo', 'back'])).stdout).toBe('back\n')
      keptWork(home, spec.id)
      expect(await warnings(again)).toEqual([])
    } finally {
      await done(again)
    }
  })

  it('makes a box anew where its provider cannot start one again at all', async () => {
    const base = tmp('tade-recover-')
    homes.push(base)
    const home = join(base, 'n')
    const fake = new HurtBoxes(join(home, 'boxes'), { restart: false })
    const node = await nodeOn(home, fake, await freePort())
    const spec: BoxStart = {
      id: 'norestart-1',
      task: 'tade/norestart-1',
      person: null,
      harness: 'durable',
      route: { kind: 'anthropic' },
    }
    try {
      const box = await node.start(spec)
      fake.stopped.add(spec.id)
      const remade = await node.start(spec)
      expect(remade).not.toBe(box)
      expect(fake.made).toEqual([spec.id, spec.id])
      expect(await warnings(node)).toEqual([])
    } finally {
      await done(node)
    }
  })

  it('hands a box it finds again its subscription token, which nothing kept of the box holds', async () => {
    const base = tmp('tade-recover-')
    homes.push(base)
    const home = join(base, 'n')
    const fake = new HurtBoxes(join(home, 'boxes'))
    const port = await freePort()
    const token = 'sk-ant-oat01-FAKE-held'
    const spec: BoxStart = {
      id: 'token-2',
      task: 'tade/token-2',
      person: 'u_amir',
      harness: VENDOR,
      route: { kind: 'subscription', vendor: 'anthropic', token },
    }
    const node = await nodeOn(home, fake, port, { 'subscription:u_amir': token })
    await node.start(spec)
    await node.close()
    const kept = join(home, 'boxes', spec.id, 'box.json')
    expect(readFileSync(kept, 'utf8')).not.toContain('FAKE')
    // As a node before its token was held apart kept it: in the open.
    const saved = JSON.parse(readFileSync(kept, 'utf8'))
    saved.env.CLAUDE_CODE_OAUTH_TOKEN = token
    writeFileSync(kept, JSON.stringify(saved))
    const again = await nodeOn(home, fake, port, { 'subscription:u_amir': token })
    try {
      expect(await warnings(again)).toEqual([])
      // Found where it was, not made again, and handed the token the node holds.
      expect(fake.made).toEqual([spec.id])
      const ran = await again.run({
        box: spec.id,
        line: 'printenv CLAUDE_CODE_OAUTH_TOKEN',
        ms: 10_000,
      })
      expect(ran.output).toBe(`${token}\n`)
      expect(readFileSync(kept, 'utf8')).not.toContain('FAKE')
    } finally {
      await done(again)
    }
  })

  it('keeps no subscription token with a box, and makes it again on the one the node holds now', async () => {
    const base = tmp('tade-recover-')
    homes.push(base)
    const home = join(base, 'n')
    const fake = new HurtBoxes(join(home, 'boxes'))
    const port = await freePort()
    const spec: BoxStart = {
      id: 'token-1',
      task: 'tade/token-1',
      person: 'u_amir',
      harness: VENDOR,
      route: { kind: 'subscription', vendor: 'anthropic', token: 'sk-ant-oat01-FAKE-was' },
    }
    const node = await nodeOn(home, fake, port, { 'subscription:u_amir': 'sk-ant-oat01-FAKE-was' })
    await node.start(spec)
    const started = join(home, 'started')
    const [file] = readdirSync(started)
    const kept = readFileSync(join(started, file as string), 'utf8')
    expect(kept).not.toContain('FAKE-was')
    expect(JSON.parse(kept).start.route).toEqual({ kind: 'subscription', vendor: 'anthropic' })
    await node.close()
    // The person gave the node a new token while it was down, and the box went.
    await fake.lose(spec.id)
    const again = await nodeOn(home, fake, port, { 'subscription:u_amir': 'sk-ant-oat01-FAKE-now' })
    try {
      expect(await warnings(again)).toEqual([])
      expect(fake.made).toEqual([spec.id, spec.id])
      const box = await again.start({
        ...spec,
        route: { kind: 'subscription', vendor: 'anthropic', token: 'sk-ant-oat01-FAKE-now' },
      })
      expect((await box.exec(['printenv', 'CLAUDE_CODE_OAUTH_TOKEN'])).stdout).toBe(
        'sk-ant-oat01-FAKE-now\n',
      )
      expect(fake.made).toEqual([spec.id, spec.id])
      expect(readFileSync(join(started, file as string), 'utf8')).not.toContain('FAKE')
      expect(await warnings(again)).toEqual([])
    } finally {
      await done(again)
    }
  })

  it('hands a box it took back the server’s boxes.allow as a start reads it now, and keeps it', async () => {
    const { home, fake, spec, port, node } = await started('allow-1')
    const socket = egressSocket(home, spec.id)
    // `localhost:1` listed is refused further on, for what it resolves to, with nothing dialled.
    const listed = /^resolves to (127\.0\.0\.1|::1), which is not public$/
    expect(await refusedWhy(socket, 'localhost:1')).toBe('not on the allow-list')
    await node.close()
    const again = await nodeOn(home, fake, port)
    const [file] = readdirSync(join(home, 'started'))
    const kept = () => JSON.parse(readFileSync(join(home, 'started', file as string), 'utf8'))
    try {
      // The person listed a host since the box was made: its next start hands it the list.
      await again.start({ ...spec, allow: ['localhost:1'] })
      expect(await refusedWhy(socket, 'localhost:1')).toMatch(listed)
      expect(kept().start.allow).toEqual(['localhost:1'])
      // And took it off again: a host taken off reaches the box the same way.
      await again.start(spec)
      expect(await refusedWhy(socket, 'localhost:1')).toBe('not on the allow-list')
      expect(kept().start.allow).toBeUndefined()
      // The same box all along, its work where it was.
      expect(fake.made).toEqual([spec.id])
      keptWork(home, spec.id)
      expect(await warnings(again)).toEqual([])
    } finally {
      await done(again)
    }
  })

  it('hands a box it holds the server’s boxes.allow where no start comes, as the server comes back to it', async () => {
    const { home, fake, spec, port, node } = await started('allow-2')
    const socket = egressSocket(home, spec.id)
    const listed = /^resolves to (127\.0\.0\.1|::1), which is not public$/
    await node.close()
    const again = await nodeOn(home, fake, port)
    const [file] = readdirSync(join(home, 'started'))
    const kept = () => JSON.parse(readFileSync(join(home, 'started', file as string), 'utf8'))
    try {
      // Taken back with the list it kept, none, and handed the server's as it reads now.
      await again.allow(spec.id, ['localhost:1'])
      expect(await refusedWhy(socket, 'localhost:1')).toMatch(listed)
      expect(kept().start.allow).toEqual(['localhost:1'])
      await again.allow(spec.id, [])
      expect(await refusedWhy(socket, 'localhost:1')).toBe('not on the allow-list')
      expect(kept().start.allow).toBeUndefined()
      await expect(again.allow('no-such-box', [])).rejects.toThrow(
        'there is no box no-such-box on this node',
      )
      expect(fake.made).toEqual([spec.id])
    } finally {
      await done(again)
    }
  })

  it('hands a box it holds a raised budget, from the server or a start, and keeps it', async () => {
    const { home, fake, spec, port, node } = await started('budget-1')
    const socket = egressSocket(home, spec.id)
    await node.close()
    const again = await nodeOn(home, fake, port)
    const [file] = readdirSync(join(home, 'started'))
    const kept = () => JSON.parse(readFileSync(join(home, 'started', file as string), 'utf8'))
    const told = vi.spyOn(EgressProxy.prototype, 'budgeting')
    try {
      // The +$10 of design §12.4, asked by the server while the agent works.
      await again.budget(spec.id, 20)
      expect(told).toHaveBeenLastCalledWith(socket, 20)
      expect(kept().start.budgetUsd).toBe(20)
      // A start that says a budget hands it over too; one that says none leaves it.
      await again.start({ ...spec, budgetUsd: 30 })
      expect(told).toHaveBeenLastCalledWith(socket, 30)
      await again.start(spec)
      expect(told).toHaveBeenCalledTimes(2)
      expect(kept().start.budgetUsd).toBe(30)
      await expect(again.budget('no-such-box', 10)).rejects.toThrow(
        'there is no box no-such-box on this node',
      )
      expect(fake.made).toEqual([spec.id])
    } finally {
      told.mockRestore()
      await done(again)
    }
  })

  it('says in one sentence which box could not be brought back, what was tried and why', async () => {
    const { home, fake, spec, node } = await started('broken-1')
    try {
      fake.stopped.add(spec.id)
      fake.unstartable.add(spec.id)
      fake.refuseMaking = true
      const refused = node.start(spec)
      await expect(refused).rejects.toThrow(
        'broken-1 was stopped, and starting it again failed: the runtime refused to start broken-1: its bundle is gone, and making it again from what its task keeps here failed: there is no room for broken-1 on this machine',
      )
      await expect.poll(() => warnings(node)).toHaveLength(1)
      expect((await warnings(node))[0]).toMatch(
        /^broken-1 was stopped, and starting it again failed: .*no room/,
      )
      // Nothing of its task's was taken down with it.
      keptWork(home, spec.id)
      expect(existsSync(checkoutFolder(home, spec.id))).toBe(true)
    } finally {
      fake.refuseMaking = false
      await done(node)
    }
  })

  it('sets aside a stopped box’s checkout that holds uncommitted work, and removes a clean one', async () => {
    const { home, fake, spec, node } = await started('orphan-1')
    try {
      await node.stop(spec.id)
      expect(existsSync(checkoutFolder(home, spec.id))).toBe(false)
      const [aside] = readdirSync(join(home, 'set-aside'))
      expect(aside).toMatch(/^orphan-1-/)
      expect(
        readFileSync(join(home, 'set-aside', aside as string, 'uncommitted.txt'), 'utf8'),
      ).toBe('half done\n')
      await expect
        .poll(() => warnings(node))
        .toEqual([
          `orphan-1 was stopped with work nobody committed in its checkout, so the checkout was kept at ${join(home, 'set-aside', aside as string)}`,
        ])
      // A checkout with nothing uncommitted goes with its box.
      const clean = { ...spec, id: 'orphan-2', task: 'tade/orphan-2' }
      await node.start(clean)
      await node.stop(clean.id)
      expect(existsSync(checkoutFolder(home, clean.id))).toBe(false)
      expect(readdirSync(join(home, 'set-aside'))).toEqual([aside])
      expect(fake.made).toEqual([spec.id, clean.id])
    } finally {
      await done(node)
    }
  })

  it('removes, and says, what was set aside longer ago than it is kept, and nothing else', async () => {
    const { home, spec, node } = await started('orphan-3')
    const folder = join(home, 'set-aside')
    const stamp = (ms: number) => new Date(ms).toISOString().replace(/[:.]/g, '-')
    const old = `gone-1-${stamp(Date.now() - SET_ASIDE_KEPT_MS - 60_000)}`
    const recent = `kept-1-${stamp(Date.now() - SET_ASIDE_KEPT_MS + 60 * 60_000)}`
    const unnamed = 'somebody-put-this-here'
    for (const name of [old, recent, unnamed]) {
      mkdirSync(join(folder, name), { recursive: true })
      writeFileSync(join(folder, name, 'work.txt'), 'x\n')
    }
    try {
      await node.stop(spec.id)
      const left = readdirSync(folder)
      expect(left).not.toContain(old)
      expect(left).toContain(recent)
      expect(left).toContain(unnamed)
      expect(left.filter((name) => name.startsWith('orphan-3-'))).toHaveLength(1)
      await expect
        .poll(() => warnings(node))
        .toContain(`${join(folder, old)} was set aside more than 30 days ago, so it was removed`)
    } finally {
      await done(node)
    }
  })

  it('reads when a checkout was set aside only from a name it wrote', () => {
    expect(setAsideAt('orphan-1-2026-12-12T00-06-51-123Z')).toBe(
      Date.parse('2026-12-12T00:06:51.123Z'),
    )
    expect(setAsideAt('orphan-1')).toBeNull()
    expect(setAsideAt('orphan-1-2026-13-45T99-06-51-123Z')).toBeNull()
  })
})
