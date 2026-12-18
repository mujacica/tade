import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spendFrom } from '@tade/core'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeOpenRouter, type OpenRouterFake } from '../../egress/test/fakes/openrouter.ts'
import { ANSWER_RETIRED, nodeHandler, subscriptionSecret, workingRoute } from '../src/link.ts'
import { egressSocket, NodeAgent } from '../src/node.ts'
import { supervisionFolder } from '../src/supervised.ts'
import { fakeModel, lastSaid, type ModelFake } from './fakes/model.ts'
import { VENDOR, vendorHarness, withVendor } from './fakes/vendor.ts'

// A server and a node over `tade/1`, end to end: the master asks the node to
// start a box and launch a task's agent in it — Tade's own, Pi Durable, its
// Harness on the node beside the box — whose model calls leave only through
// the node's proxy to a scripted model (`fakes/model.ts`), and a device linked
// to the server opens the agent's terminal — to watch, and to type into —
// while its supervision writes what it did in the node's journal. What a
// subscription does is a vendor's own binary's, which the test declares
// (`fakes/vendor.ts`). Never a real key, subscription or provider.

const KEY = 'sk-ant-api03-FAKE-node-link'
const OR_KEY = 'sk-or-v1-FAKE-node-link'
const OAUTH = 'sk-ant-oat01-FAKE-subscription-token'

// Short: a box's channel sockets are under the node's home, and a socket's path is held to about a hundred bytes.
const dir = mkdtempSync('/tmp/tnl-')
/** A vendor's binary (`fakes/vendor-binary.mjs`): one call to its base URL with its route's credential, then an echo. */
const VENDOR_BINARY = fileURLToPath(new URL('./fakes/vendor-binary.mjs', import.meta.url))
// Its lane is a terminal of the node's, not the box's: told where its model is, the scripted one.
const HARNESSES = withVendor(
  vendorHarness({
    program: [process.execPath, VENDOR_BINARY],
    env: () => ({ ANTHROPIC_BASE_URL: model.url }),
  }),
)
/** The model Tade's own agent is started on: the route's, the scripted model's answer. */
const MODEL = 'family/default'
let model: ModelFake

/** Whether the scripted model has been sent `words` — as what was said, or a tool's answer. */
const told = (words: string) => model.bodies().some((one) => lastSaid(one).includes(words))
let openrouter: OpenRouterFake

beforeAll(async () => {
  model = await fakeModel({ key: KEY, oauth: OAUTH, reply: 'ok from the fake' })
  openrouter = await fakeOpenRouter({ key: OR_KEY, reply: 'ok from the fake router' })
})
afterAll(async () => {
  await model.close()
  await openrouter.close()
  rmSync(dir, { recursive: true, force: true })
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

const SECRETS: Record<string, string> = {
  anthropic: KEY,
  openrouter: OR_KEY,
  [subscriptionSecret(null)]: OAUTH,
}
const secret = (name: string) => SECRETS[name]

async function openNode(name: string): Promise<NodeAgent> {
  return NodeAgent.open({
    home: join(dir, name),
    name,
    provider: 'none',
    secret,
    routes: withUpstreams(ROUTES, { anthropic: model.url, openrouter: openrouter.url }),
    makeIndex: makeScriptedIndex,
    relayPort: await freePort(),
    harnesses: HARNESSES,
  })
}

async function until(what: () => boolean | Promise<boolean>, label: string, ms = 15_000) {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** A device of the server's owner, linked as the person would approve it, and its client. */
async function device(
  server: Server,
  kind: 'local' | 'node',
  node?: NodeAgent,
): Promise<LinkClient> {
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
    ...(node ? { node: nodeHandler(node) } : {}),
  })
  client.connect()
  await client.ready()
  return client
}

describe('agents in boxes, over tade/1', () => {
  it('starts a task’s agent on a node, and its terminal opens from a linked device', async () => {
    const server = await Server.open({
      home: join(dir, 'server'),
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    const node = await openNode('ipax-e2e')
    const clients: LinkClient[] = []
    try {
      // Before a node is linked, nothing runs lanes, and a device is told why.
      const early = await device(server, 'local')
      clients.push(early)
      expect(early.welcome?.caps.terminal).toBe(false)
      expect(early.welcome?.why.terminal).toMatch(/no node is linked/)
      await expect(
        server.nodes.start({
          task: 'tade/e2e',
          person: null,
          harness: 'durable',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/no node is linked/)

      const linked = await device(server, 'node', node)
      clients.push(linked)
      expect(linked.welcome?.caps.node).toBe(true)
      await until(() => server.nodes.linked.length === 1, 'the node held')

      // A harness that cannot take a route never gets a box: Tade's own runs on a key, never a subscription.
      await expect(
        server.nodes.start({
          task: 'tade/durable-on-a-plan',
          person: null,
          harness: 'durable',
          route: 'subscription',
        }),
      ).rejects.toThrow(
        /durable cannot run on the subscription route: Tade’s own agent runs on a key the node keeps/,
      )
      expect(node.held()).toEqual([])

      const started = await server.nodes.start({
        task: 'tade/e2e',
        person: null,
        harness: 'durable',
        route: 'anthropic',
        prompt: 'say ok',
        model: MODEL,
      })
      expect(started.lane).toBe('tade/e2e/agent')

      const laptop = await device(server, 'local')
      clients.push(laptop)
      expect(laptop.welcome?.caps.terminal).toBe(true)
      let shown = ''
      const terminal = await laptop.open('tade/e2e/agent', 'take', {
        bytes: (data) => (shown += new TextDecoder().decode(data)),
      })
      await until(() => shown.includes('ok from the fake'), 'the agent’s answer', 60_000)
      // Its first turn ended before anything is typed, so what is typed is a turn of its own.
      await expect
        .poll(async () => (await node.read(['turn_done'])).length, { timeout: 30_000 })
        .toBe(1)
      terminal.write(new TextEncoder().encode('hello\r'))
      await until(() => told('hello'), 'what was typed, at the agent', 30_000)

      // Somebody opening it later sees what it showed, and cannot type into a lane they watch.
      let watched = ''
      const watcher = await laptop.open('tade/e2e/agent', 'watch', {
        bytes: (data) => (watched += new TextDecoder().decode(data)),
      })
      await until(() => watched.includes('ok from the fake'), 'the kept screen')
      await expect
        .poll(async () => (await node.read(['turn_done'])).length, { timeout: 30_000 })
        .toBe(2)
      watcher.write(new TextEncoder().encode('sneaky\r'))
      terminal.write(new TextEncoder().encode('again\r'))
      await until(() => told('again'), 'the second line', 30_000)
      expect(told('sneaky')).toBe(false)
      await expect(laptop.open('tade/other/agent', 'watch', { bytes: () => {} })).rejects.toThrow(
        /no node holds a lane tade\/other\/agent/,
      )

      // The key is the node's: what reached the provider carried it, the box never did.
      expect(model.heard.at(-1)?.headers['x-api-key']).toBe(KEY)
      // Supervised beside its box: the node's journal says what a host agent's says, three turns.
      await expect
        .poll(async () => (await node.read(['turn_done'])).map((one) => one.task), {
          timeout: 30_000,
        })
        .toEqual(['tade/e2e', 'tade/e2e', 'tade/e2e'])
      const said = await node.read(['run_started', 'turn_started', 'turn_done'])
      expect(said.slice(0, 3).map((one) => [one.type, one.task, one.actor])).toEqual([
        ['run_started', 'tade/e2e', 'agent:tade/e2e'],
        ['turn_started', 'tade/e2e', 'agent:tade/e2e'],
        ['turn_done', 'tade/e2e', 'agent:tade/e2e'],
      ])
      expect(said[0]?.detail).toMatchObject({ spentBy: 'egress' })
      // One call, one line, counted once — the proxy's, which is the record on
      // a key route: the harness said what each turn spent too, and it was not
      // written a second time.
      const usage = await node.read(['usage'])
      expect(usage).toHaveLength(model.heard.length)
      expect(usage[0]).toMatchObject({
        task: 'tade/e2e',
        actor: 'agent:tade/e2e',
        detail: { provider: 'anthropic', harness: 'durable', route: 'anthropic' },
      })
      const spent = spendFrom(usage)
      const tokens = usage.reduce((sum, one) => sum + Number(one.detail.tokens), 0)
      expect(spent.total.tokens).toBe(tokens)
      expect(spent.byTask['tade/e2e']?.tokens).toBe(tokens)

      // An answer to its gate goes to the node holding it, which says when
      // there is nothing held to answer; one for a task nobody holds is said.
      await expect(server.nodes.decide('tade/e2e', 'not-held', { allow: true })).rejects.toThrow()
      await expect(server.nodes.decide('tade/nobody', 'x', { allow: true })).rejects.toThrow(
        /no node holds tade\/nobody's agent/,
      )

      // A line asked for over the link runs in its box's working folder, as a
      // project's checks do for an agent in a box; one for a task nobody holds is said.
      const ran = await server.nodes.run('tade/e2e', {
        line: 'pwd; echo "$TADE_CHECK" >&2; exit 4',
        ms: 10,
        env: { TADE_CHECK: 'tests' },
      })
      expect(ran).toMatchObject({ code: 4, timedOut: false, cut: 0 })
      expect(ran.output).toBe(`${await server.nodes.workdirOf('tade/e2e')}\ntests\n`)
      await expect(server.nodes.run('tade/nobody', { line: 'true', ms: 1_000 })).rejects.toThrow(
        /no node holds tade\/nobody's box/,
      )

      // A line stopped here is stopped there, over the link (`run-stop`), with
      // what it left running behind it: its answer comes once it has ended.
      const stopping = new AbortController()
      const long = server.nodes.run(
        'tade/e2e',
        { line: 'sleep 30 & echo up > up; sleep 30', ms: 60_000 },
        stopping.signal,
      )
      await until(
        async () =>
          (await server.nodes.run('tade/e2e', { line: 'test -e up', ms: 5_000 })).code === 0,
        'the line up in its box',
      )
      stopping.abort()
      expect(await long).toMatchObject({ code: null, timedOut: false })

      // Stopped: the box is gone, and whoever watched is told.
      let ended: string | null = null
      await laptop.open('tade/e2e/agent', 'watch', {
        bytes: () => {},
        closed: (why) => (ended = why),
      })
      expect(await server.nodes.stop('tade/e2e')).toBe(true)
      await until(() => ended !== null, 'the watcher told')
      expect(ended).toMatch(/was stopped/)
      expect(node.held()).toEqual([])
      expect(await server.nodes.stop('tade/e2e')).toBe(false)
    } finally {
      for (const one of clients) await one.close()
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
      await server.close()
    }
  }, 120_000)
})

describe('a node, asked', () => {
  it('reads a body as its verb’s before it does anything', async () => {
    const node = await openNode('ipax-asked')
    try {
      const ask = nodeHandler(node).ask
      await expect(ask('start', { box: 'Not A Box' })).rejects.toThrow(/that is not a start/)
      await expect(
        ask('launch', { box: 'nothing-here', lane: 'a/b/agent', cols: 80, rows: 24 }),
      ).rejects.toThrow(/no box called nothing-here/)
      expect(await ask('boxes', {})).toEqual({ boxes: [] })
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('refuses an older server’s answer in a lane in words, whatever it carries', async () => {
    const node = await openNode('ipax-answer')
    try {
      const ask = nodeHandler(node).ask
      const older = { lane: 'a/b/agent', id: 'q1', picks: [[0]], by: 'device a' }
      await expect(ask('answer', older)).rejects.toThrow(ANSWER_RETIRED)
      await expect(ask('answer', {})).rejects.toThrow(ANSWER_RETIRED)
    } finally {
      await node.close()
    }
  })

  it('refuses a box whose agent’s channel could not be opened in the node’s home, before making it', async () => {
    const node = await openNode('ipax-with-a-home-far-too-deep-for-a-socket-of-its-agent')
    try {
      await expect(
        nodeHandler(node).ask('start', {
          box: 'deep-1',
          task: 'tade/deep',
          person: null,
          harness: 'durable',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/too deep for its agents' channels: .* Give the node a shorter home/)
      expect(node.held()).toEqual([])
      expect(await node.provider.list()).toEqual([])
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('puts a subscription’s own token in its owner’s box and nothing through the proxy', async () => {
    const node = await openNode('ipax-sub')
    try {
      const ask = nodeHandler(node).ask
      // Somebody whose token this node does not hold is refused, saying how to give it one.
      await expect(
        ask('start', {
          box: 'sub-x',
          task: 'tade/sub',
          person: 'u_other',
          harness: VENDOR,
          route: 'subscription',
        }),
      ).rejects.toThrow(
        /no subscription for u_other on this node\. To mend it, run claude setup-token/,
      )
      // Tade's own agent never runs on a subscription: only the vendor's own binary does.
      await expect(
        ask('start', {
          box: 'sub-durable',
          task: 'tade/sub',
          person: null,
          harness: 'durable',
          route: 'subscription',
        }),
      ).rejects.toThrow(
        'durable cannot run on the subscription route: Tade’s own agent runs on a key the node keeps, through its box’s way out: a subscription is used only through its vendor’s own binary',
      )
      expect(await node.provider.list()).toEqual([])
      expect(
        await ask('start', {
          box: 'sub-1',
          task: 'tade/sub',
          person: null,
          harness: VENDOR,
          route: 'subscription',
        }),
      ).toEqual({
        box: 'sub-1',
        provider: 'none',
        boundary: 'none',
        // Where its agent works: the box's own folder, with no repository asked for.
        workdir: expect.any(String),
      })
      // In the box the node holds, which hands it to each of its processes.
      const env = (await node.run({ box: 'sub-1', line: 'env', ms: 10_000 })).output
      expect(env).toContain(`CLAUDE_CODE_OAUTH_TOKEN=${OAUTH}`)
      expect(env).toContain('IS_SANDBOX=1')
      expect(env).not.toContain('ANTHROPIC_BASE_URL')
      expect(env).not.toContain(KEY)
      // And in nothing kept of it: the same box taken back without its secrets has no token.
      const bare = await node.provider.reopen('sub-1')
      expect((await bare!.exec(['sh', '-c', 'env'])).stdout).not.toContain(OAUTH)
      await node.stop('sub-1')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('writes down what its agent spent on a subscription, where the proxy sees nothing', async () => {
    const node = await openNode('ipax-spend')
    try {
      // Started as the handler starts one, and its binary reaching the fake
      // itself: what the proxy does with a subscription's tunnel is egress's tests'.
      await node.start({
        id: 'sub-2',
        task: 'tade/sub-spend',
        person: null,
        harness: VENDOR,
        route: { kind: 'subscription', vendor: 'anthropic', token: OAUTH },
      })
      const lane = await node.launch({
        box: 'sub-2',
        lane: 'tade/sub-spend/agent',
        prompt: 'say ok',
        cols: 100,
        rows: 30,
      })
      let shown = ''
      lane.open(
        'watch',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      await until(() => shown.includes('answer: ok from the fake'), 'the agent’s answer')
      // Its owner's token reached the provider as the binary sends it; no key did.
      expect(model.heard.at(-1)?.headers.authorization).toBe(`Bearer ${OAUTH}`)
      // The turn's end comes back from the harness, after its answer is drawn.
      await expect.poll(() => node.read(['turn_done']), { timeout: 15_000 }).toHaveLength(1)
      // The harness's figure, which is the record on a subscription: one line, the call's tokens.
      const usage = await node.read(['usage'])
      expect(usage).toHaveLength(1)
      expect(usage[0]).toMatchObject({ task: 'tade/sub-spend', actor: 'agent:tade/sub-spend' })
      expect(usage[0]?.detail.tokens).toBeGreaterThan(0)
      expect(spendFrom(usage).byTask['tade/sub-spend']?.tokens).toBe(usage[0]?.detail.tokens)
      const [started] = await node.read(['run_started'])
      expect(started?.detail.spentBy).toBeUndefined()
      await node.stop('sub-2')
      // Stopped: said as stopped, and its folder gone with its box.
      expect((await node.read(['run_exited'])).at(-1)?.detail).toEqual({ stopped: true })
      expect(existsSync(supervisionFolder(join(dir, 'ipax-spend'), 'sub-2'))).toBe(false)
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  // The agent is its agent host's, not the node's, and its lane only a view
  // onto it: a node that stops — a restart, an upgrade, a crash — ends the
  // view and leaves the agent, and the node started again on the same home
  // finds the box and opens a lane on the same agent itself, its conversation
  // whole — so its server, come back to it, finds it working (`stillWorking`).
  it('leaves its agents working when it stops, and finds them again when it starts', async () => {
    const first = await openNode('ipax-again')
    let again: NodeAgent | null = null
    try {
      const ask = nodeHandler(first).ask
      await ask('start', {
        box: 'again-1',
        task: 'tade/again',
        person: null,
        harness: 'durable',
        route: 'anthropic',
      })
      const launch = { box: 'again-1', lane: 'tade/again/agent', cols: 100, rows: 30 }
      await ask('launch', { ...launch, prompt: 'say ok', model: MODEL })
      let before = ''
      await first.attach(
        'tade/again/agent',
        'watch',
        (data) => (before += new TextDecoder().decode(data)),
        () => {},
      )
      await until(() => before.includes('ok from the fake'), 'the agent’s answer', 60_000)
      await expect.poll(() => first.read(['turn_done']), { timeout: 30_000 }).toHaveLength(1)
      await first.close()

      again = await openNode('ipax-again')
      // The box, found running, and a lane opened onto its agent again.
      expect(again.held()).toEqual([
        {
          box: 'again-1',
          task: 'tade/again',
          state: 'running',
          lanes: [{ lane: 'tade/again/agent', alive: true }],
          workdir: expect.any(String),
        },
      ])
      // Not launched a second time: it is running.
      await expect(nodeHandler(again).ask('launch', launch)).rejects.toThrow('already running')
      // Driven: the same agent, its conversation carried on.
      let after = ''
      let ended: string | null = null
      const lane = await again.attach(
        'tade/again/agent',
        'take',
        (data) => (after += new TextDecoder().decode(data)),
        (why) => {
          ended = why
        },
      )
      if (typeof lane === 'string') throw new Error(lane)
      await until(() => after.includes('ok from the fake'), 'its screen', 30_000)
      lane.write(new TextEncoder().encode('still here\r'))
      await until(() => told('still here'), 'what was typed, at the agent', 30_000)
      const carried = model.bodies().find((one) => lastSaid(one).includes('still here'))
      expect(JSON.stringify(carried?.messages)).toContain('say ok')
      expect(ended).toBeNull()
      await again.stop('again-1')
      expect(again.held()).toEqual([])
      // Told it ended: by the node, or by its view, which ends cleanly when its agent is stopped.
      expect(ended).toMatch(/its box again-1 was stopped|its program exited with 0/)
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
      for (const node of again ? [again] : [first]) {
        for (const one of node.held()) await node.stop(one.box)
      }
      await (again ?? first).close()
    }
  })

  // What a node keeps of each box it started is taken back by the node started
  // again: the box's way out and its agents' supervision, so the agent found
  // again still reaches its model, and its gate is still answered.
  it('takes back a box’s way out and its agent’s supervision when it starts again', async () => {
    const first = await openNode('ipax-back')
    let again: NodeAgent | null = null
    try {
      const ask = nodeHandler(first).ask
      await ask('start', {
        box: 'back-1',
        task: 'tade/back',
        person: null,
        harness: 'durable',
        route: 'anthropic',
        approvals: 'policy',
      })
      const launch = { box: 'back-1', lane: 'tade/back/agent', cols: 100, rows: 30 }
      await ask('launch', { ...launch, prompt: 'say ok', model: MODEL })
      await expect.poll(() => first.read(['turn_done']), { timeout: 60_000 }).toHaveLength(1)
      const spentBefore = (await first.read(['usage'])).length
      const heardBefore = model.heard.length
      expect(spentBefore).toBeGreaterThan(0)
      await first.close()

      const node = await openNode('ipax-back')
      again = node
      expect(await node.read(['warning'])).toEqual([])
      // Its lane opened again by the node itself, onto the agent its host kept.
      expect(node.held()).toEqual([
        expect.objectContaining({ box: 'back-1', lanes: [{ lane: launch.lane, alive: true }] }),
      ])
      // Heard again once its agent dials its channel, which it does by itself: until then its
      // gate cannot ask anybody, and refuses.
      const doing: Array<string | null> = []
      node.linked({
        call: async () => ({ text: '' }) as never,
        doing: (_lane, now) => doing.push(now?.turn ?? null),
        report: () => {},
      })
      await until(() => doing.includes('idle'), 'its agent heard again', 30_000)
      let shown = ''
      const lane = await node.attach(
        'tade/back/agent',
        'take',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      if (typeof lane === 'string') throw new Error(lane)
      // Typed once the view has its agent again, as a person would: what it said before is drawn.
      await until(() => shown.includes('ok from the fake'), 'its screen', 30_000)
      lane.write(new TextEncoder().encode('run: echo pushed-from-the-box\r'))
      // Its gate, held for a person, and answered through the node started again.
      await expect
        .poll(() => node.read(['permission_request']), { timeout: 30_000 })
        .toHaveLength(1)
      const [held] = await node.read(['permission_request'])
      expect(held?.detail).toMatchObject({ tool: 'bash', summary: 'echo pushed-from-the-box' })
      const request = held?.detail.requestId as string
      expect(
        await nodeHandler(node).ask('decide', {
          lane: 'tade/back/agent',
          request,
          allow: true,
        }),
      ).toEqual({ lane: 'tade/back/agent', request })
      // Allowed, it ran in the box, and its answer went to its model through its way out, opened
      // again: more calls, counted, every one with the node's key.
      await until(
        () => told('pushed-from-the-box\n') || told('done after'),
        'the call answered',
        30_000,
      )
      await expect
        .poll(async () => (await node.read(['usage'])).length, { timeout: 30_000 })
        .toBeGreaterThan(spentBefore)
      const since = model.heard.slice(heardBefore)
      expect(since.length).toBeGreaterThan(0)
      expect(since.every((one) => one.headers['x-api-key'] === KEY)).toBe(true)
      await node.stop('back-1')
      expect(existsSync(join(dir, 'ipax-back', 'started'))).toBe(true)
      expect(readdirSync(join(dir, 'ipax-back', 'started'))).toEqual([])
    } finally {
      for (const node of again ? [again] : [first]) {
        for (const one of node.held()) await node.stop(one.box)
      }
      await (again ?? first).close()
    }
  })

  // A server restarted starts again the work it knew was running, and the
  // node it reaches found that work's box: the start is that box, adopted with
  // the work in it, never refused for the name — whether what the node kept
  // of it let it take the box back whole, or nothing was kept and it was only
  // found. A box made for another harness is the one start cleared, and said.
  it('adopts a box it found again when it is started again, keeping the work in it', async () => {
    const start = {
      box: 'adopt-1',
      task: 'tade/adopt',
      person: null,
      harness: 'durable',
      route: 'anthropic',
    } as const
    const first = await openNode('ipax-adopt')
    const nodes = [first]
    try {
      await nodeHandler(first).ask('start', start)
      await nodeHandler(first).ask('launch', {
        box: 'adopt-1',
        lane: 'tade/adopt/agent',
        prompt: 'say ok',
        model: MODEL,
        cols: 100,
        rows: 30,
      })
      const workdir = first.workdirOf('adopt-1') as string
      writeFileSync(join(workdir, 'uncommitted.txt'), 'work in progress\n')
      await first.close()

      // Taken back whole: what was kept of it says how it was started.
      const kept = await openNode('ipax-adopt')
      nodes.push(kept)
      const made = await nodeHandler(kept).ask('start', start)
      expect(made).toMatchObject({ box: 'adopt-1', workdir })
      expect(readFileSync(join(workdir, 'uncommitted.txt'), 'utf8')).toBe('work in progress\n')
      // Its view was opened again onto the agent its host kept (`leaves its agents working`).
      expect(kept.held()).toEqual([
        expect.objectContaining({
          box: 'adopt-1',
          workdir,
          lanes: [{ lane: 'tade/adopt/agent', alive: true }],
        }),
      ])
      await kept.close()

      // Found with nothing kept of it: taken back for this start all the same.
      const started = join(dir, 'ipax-adopt', 'started')
      for (const one of readdirSync(started)) rmSync(join(started, one))
      const found = await openNode('ipax-adopt')
      nodes.push(found)
      expect(found.workdirOf('adopt-1')).toBeNull()
      expect(await nodeHandler(found).ask('start', start)).toMatchObject({
        box: 'adopt-1',
        workdir,
      })
      expect(readFileSync(join(workdir, 'uncommitted.txt'), 'utf8')).toBe('work in progress\n')
      expect(found.held()).toEqual([
        expect.objectContaining({ box: 'adopt-1', workdir, lanes: [] }),
      ])
      expect(await found.read(['warning'])).toEqual([])

      // Made for another harness: cleared, made again, and said.
      await nodeHandler(found).ask('start', { ...start, harness: VENDOR })
      expect(existsSync(join(workdir, 'uncommitted.txt'))).toBe(false)
      const [said] = await found.read(['warning'])
      expect(said?.detail.message).toMatch(
        /adopt-1 was started again, and the box it had was made for durable, not vendor, so it was cleared and made again/,
      )
    } finally {
      const node = nodes.at(-1) as NodeAgent
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('refuses a box whose way out would not fit a socket’s path, saying where and how long', async () => {
    // `/<80 h>/e/<10 hex>/egress.sock`: 106 bytes.
    expect(() => egressSocket(`/${'h'.repeat(80)}`, 'any-box')).toThrow(
      /too deep for its boxes' way out: .*egress\.sock would be \d+ bytes long, past 100\. Give the node a shorter home/,
    )
    // An ordinary home and a box named as the server names one: short enough, whatever its name.
    const socket = egressSocket('/home/somebody/.tade-node', `${'a'.repeat(50)}-0123abcd`)
    expect(Buffer.byteLength(socket)).toBeLessThanOrEqual(100)
  })

  it('holds a call its gate asks a person about, and the master’s answer reaches the agent', async () => {
    const node = await openNode('ipax-gate')
    try {
      const ask = nodeHandler(node).ask
      await ask('start', {
        box: 'gate-1',
        task: 'tade/gate',
        person: null,
        harness: 'durable',
        route: 'anthropic',
        approvals: 'policy',
      })
      await ask('launch', {
        box: 'gate-1',
        lane: 'tade/gate/agent',
        prompt: 'run: git push --force origin main',
        model: MODEL,
        cols: 100,
        rows: 30,
      })
      const lane = await node.attach(
        'tade/gate/agent',
        'watch',
        () => {},
        () => {},
      )
      expect(typeof lane).not.toBe('string')
      await expect
        .poll(() => node.read(['permission_request']), { timeout: 30_000 })
        .toHaveLength(1)
      const [held] = await node.read(['permission_request'])
      expect(held).toMatchObject({
        task: 'tade/gate',
        detail: { tool: 'bash', summary: 'git push --force origin main' },
      })
      // Held: nothing went back to its model while it waits.
      const asked = model.heard.length
      expect(told('blocked')).toBe(false)
      // Not a request it holds: said, and the agent still held.
      await expect(
        ask('decide', { lane: 'tade/gate/agent', request: 'nothing', allow: true }),
      ).rejects.toThrow()
      await expect(
        ask('decide', { lane: 'tade/else/agent', request: 'nothing', allow: true }),
      ).rejects.toThrow(/no lane tade\/else\/agent/)
      const request = held?.detail.requestId as string
      expect(
        await ask('decide', {
          lane: 'tade/gate/agent',
          request,
          allow: false,
          reason: 'not on main',
          said: 'no, not on main',
        }),
      ).toEqual({ lane: 'tade/gate/agent', request })
      // The agent is told, in the answer its model reads: refused, and why.
      await until(() => told('not on main'), 'the agent told', 30_000)
      expect(model.heard.length).toBeGreaterThan(asked)
      expect(model.bodies().map(lastSaid).join('\n')).toMatch(/blocked: not on main/)
      const [denied] = await node.read(['permission_denied'])
      expect(denied?.detail).toMatchObject({ requestId: request, said: 'no, not on main' })
      await node.stop('gate-1')
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })
})

// On ipax, 12 Dec 2026, five agents were reopened in boxes made for the
// Anthropic key route on a node with no Anthropic key, and failed every model
// call for two hours with nobody told. A node picks the route that has a
// credential, and never launches an agent that could only fail.
describe('a route with no credential', () => {
  const claude = {
    routes: ['anthropic', 'openrouter', 'subscription'] as const,
    subscription: 'anthropic',
  }
  const codex = { routes: ['openai', 'subscription'] as const, subscription: 'openai' }
  const holding = (held: Record<string, string>) => (name: string) => held[name]

  it('is the one asked for where its credential is here, and a subscription to the same vendor in place of a missing key', () => {
    expect(workingRoute('anthropic', claude, null, holding({ anthropic: KEY }))).toEqual({
      route: { kind: 'anthropic' },
      instead: null,
    })
    expect(
      workingRoute('anthropic', claude, 'u_amir', holding({ 'subscription:u_amir': OAUTH })),
    ).toEqual({
      route: { kind: 'subscription', vendor: 'anthropic', token: OAUTH },
      instead:
        "the anthropic route has no key on this node, so it runs on u_amir's anthropic subscription, which this node holds",
    })
    // Codex's subscription stays on the node: its route goes through the proxy.
    expect(
      workingRoute(
        'openai',
        codex,
        null,
        holding({ [subscriptionSecret(null, 'openai')]: 'auth' }),
      ),
    ).toMatchObject({ route: { kind: 'subscription', vendor: 'openai' } })
  })

  it('says what is wanting where nothing can stand in — never a key for a plan, never another vendor', () => {
    // OpenRouter's models are not Anthropic's subscription's.
    expect(
      workingRoute('openrouter', claude, null, holding({ [subscriptionSecret(null)]: OAUTH })),
    ).toEqual({
      wanting: {
        says: 'the openrouter route has no key on this node',
        fix: 'give this node a key for the openrouter route',
      },
    })
    expect(workingRoute('anthropic', claude, 'u_x', holding({}))).toEqual({
      wanting: {
        says: 'the anthropic route has no key on this node, and it holds no anthropic subscription for u_x',
        fix: "give this node a key for the anthropic route, or sign u_x in to their anthropic subscription on the server's setup",
      },
    })
    // A subscription asked for is never run on the owner's key, which is money.
    const asked = workingRoute('subscription', claude, 'u_x', holding({ anthropic: KEY }))
    expect(asked).toMatchObject({
      wanting: {
        says: 'the anthropic route has no subscription for u_x on this node',
        fix: expect.stringMatching(
          /^run claude setup-token and give it to the node as subscription:u_x; this node's anthropic key is not used in its place/,
        ),
      },
    })
  })

  it('starts on the subscription that is here, and moves a box whose key went onto it where it is', async () => {
    const held: Record<string, string> = { anthropic: KEY, [subscriptionSecret(null)]: OAUTH }
    const home = join(dir, 'ipax-wanting')
    const node = await NodeAgent.open({
      home,
      name: 'ipax-wanting',
      provider: 'none',
      secret: (name) => held[name],
      routes: withUpstreams(ROUTES, { anthropic: model.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    const ask = nodeHandler(node).ask
    // The vendor's binary: Tade's own agent has no subscription to move onto.
    const start = {
      box: 'wanting-1',
      task: 'tade/wanting',
      person: null,
      harness: VENDOR,
      route: 'anthropic',
    } as const
    const launch = {
      box: 'wanting-1',
      lane: 'tade/wanting/agent',
      prompt: 'say ok',
      cols: 100,
      rows: 30,
    }
    const keptRoute = () => {
      const [one] = readdirSync(join(home, 'started'))
      return JSON.parse(readFileSync(join(home, 'started', one as string), 'utf8')).start.route.kind
    }
    try {
      await ask('start', start)
      expect(keptRoute()).toBe('anthropic')
      // What its agents keep, standing for their conversations: it must outlive the move.
      const kept = join(supervisionFolder(home, 'wanting-1'), 'kept-by-its-agent')
      writeFileSync(kept, 'still here\n')
      // The key goes, as it went on ipax: the box was made for the key route.
      delete held.anthropic
      await ask('launch', launch)
      const said = async () =>
        (await node.read(['warning'])).map((one) => String(one.detail.message))
      expect(await said()).toContain(
        "tade/wanting: the anthropic route has no key on this node, so it runs on its owner's anthropic subscription, which this node holds, and its box was moved onto it",
      )
      await until(
        () => node.held()[0]?.lanes.some((one) => one.lane === 'tade/wanting/agent') ?? false,
        'its agent launched',
      )
      // Moved where it is: the same box, kept on its new route, nothing of its agents' lost, nothing refused.
      expect(node.held().map((one) => one.box)).toEqual(['wanting-1'])
      expect(keptRoute()).toBe('subscription')
      expect(readFileSync(kept, 'utf8')).toBe('still here\n')
      expect(await node.read(['egress_refused'])).toEqual([])

      // Started again on another route, a held box is moved too, never cleared.
      held.anthropic = KEY
      await ask('start', start)
      expect(keptRoute()).toBe('anthropic')
      expect(readFileSync(kept, 'utf8')).toBe('still here\n')
      const now = await said()
      expect(
        now.some((one) => one.includes('so it was made again on it over the same checkout')),
      ).toBe(true)
      expect(now.some((one) => one.includes('it was cleared and made again'))).toBe(false)
      await node.stop('wanting-1')

      // With no subscription to move onto, a launch a missing key would refuse is not made: said once, then `again`.
      delete held[subscriptionSecret(null)]
      await ask('start', start)
      delete held.anthropic
      const refused =
        /tade\/wanting's agent was not launched, since every model call it made would be refused: the anthropic route has no key on this node, and it holds no anthropic subscription for its owner\. To mend it, give this node a key for the anthropic route/
      await expect(ask('launch', launch)).rejects.toThrow(refused)
      await expect(ask('launch', launch)).rejects.toThrow(refused)
      expect(node.held()[0]?.lanes ?? []).toEqual([])
      await expect.poll(() => node.read(['egress_refused']), { timeout: 15_000 }).toHaveLength(2)
      const lines = await node.read(['egress_refused'])
      expect(lines.map((one) => one.detail)).toEqual([
        expect.objectContaining({ why: 'no credential', what: 'launched' }),
        expect.objectContaining({ again: true }),
      ])
      expect(lines[0]?.detail.again).toBeUndefined()
      await node.stop('wanting-1')

      // With neither, nothing is made at all.
      await expect(ask('start', start)).rejects.toThrow(
        /was not started, since every model call it made would be refused: the anthropic route has no key on this node, and it holds no anthropic subscription for its owner/,
      )
      expect(await node.provider.list()).toEqual([])
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })
})
