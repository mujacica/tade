import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { spendFrom } from '@tade/core'
import { ROUTES, withUpstreams } from '@tade/egress'
import { makeScriptedIndex } from '@tade/journal-index-scripted'
import { LinkClient } from '@tade/protocol/client'
import { makeDeviceKey, signWith } from '@tade/protocol/keys'
import { Server } from '@tade/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type AnthropicFake, fakeAnthropic } from '../../egress/test/fakes/anthropic.ts'
import { fakeOpenRouter, type OpenRouterFake } from '../../egress/test/fakes/openrouter.ts'
import { BOXED_HARNESSES, type BoxedHarness, piAgentDir } from '../src/harnesses.ts'
import { nodeHandler, subscriptionSecret, workingRoute } from '../src/link.ts'
import { egressSocket, NodeAgent } from '../src/node.ts'
import { supervisionFolder } from '../src/supervised.ts'

// A server and a node over `tade/1`, end to end: the master asks the node to
// start a box and launch a task's agent in it, the agent's model calls leave
// only through the node's proxy to a fake provider, and a device linked to the
// server opens the agent's terminal — to watch, and to type into — while its
// supervision, carried into the box, writes what it did in the node's journal.
// Never a real key, subscription or provider.

const KEY = 'sk-ant-api03-FAKE-node-link'
const OR_KEY = 'sk-or-v1-FAKE-node-link'
const OAUTH = 'sk-ant-oat01-FAKE-subscription-token'

/**
 * Claude Code's shape, not Claude Code: the line its adapter writes runs this
 * in its place, and it does what the binary does that supervision rests on —
 * reads the settings it was launched with, takes its key from their
 * `apiKeyHelper` (or its subscription's token from its environment), runs
 * their hooks with each event on standard input, makes one Messages call to
 * its base URL and writes what it spent to its transcript — then echoes back
 * what is typed. What the real binary does in a box lane is
 * `boxed-claude.test.ts`'s.
 */
const AGENT = `
import { execSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
const args = process.argv.slice(2)
const after = (flag) => args[args.indexOf(flag) + 1]
const settings = JSON.parse(readFileSync(after('--settings'), 'utf8'))
const session = after('--session-id') ?? after('--resume')
const prompt = args.at(-1)
const dir = process.env.CLAUDE_CONFIG_DIR + '/projects/-box'
mkdirSync(dir, { recursive: true })
const transcript = dir + '/' + session + '.jsonl'
const hook = (name, more) => {
  for (const one of settings.hooks[name] ?? [])
    for (const h of one.hooks)
      spawnSync('sh', ['-c', h.command], { input: JSON.stringify({ hook_event_name: name, session_id: session, transcript_path: transcript, cwd: process.cwd(), ...more }) })
}
// A turn: told to run a command first, it asks its PreToolUse hook, as the
// binary does, and does what it was answered; then one call to its model.
let tools = 0
const turn = async (prompt) => {
  hook('UserPromptSubmit', { prompt })
  if (prompt.startsWith('run: ')) {
    const asked = spawnSync('sh', ['-c', settings.hooks.PreToolUse[0].hooks[0].command], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: session, transcript_path: transcript, cwd: process.cwd(), tool_name: 'Bash', tool_use_id: 'toolu_' + ++tools, tool_input: { command: prompt.slice(5) } }),
      encoding: 'utf8',
    })
    console.log('decided: ' + asked.stdout)
  }
  const auth = settings.apiKeyHelper
    ? { 'x-api-key': execSync(settings.apiKeyHelper, { encoding: 'utf8' }) }
    : { authorization: 'Bearer ' + process.env.CLAUDE_CODE_OAUTH_TOKEN }
  const res = await fetch(process.env.ANTHROPIC_BASE_URL + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', ...auth },
    body: JSON.stringify({ model: 'claude-sonnet-5-5', max_tokens: 8, messages: [{ role: 'user', content: prompt }] }),
  }).catch((e) => { console.log('failed: ' + e.message); process.exit(1) })
  const text = await res.text()
  const said = text.includes('ok from the fake') ? 'ok from the fake' : text.slice(0, 200)
  const reply = JSON.parse(text)
  if (reply.usage) appendFileSync(transcript, JSON.stringify({ type: 'assistant', message: { id: reply.id, model: reply.model, usage: reply.usage } }) + '\\n')
  console.log('answer: ' + said)
  hook('Stop', { last_assistant_message: said })
}
hook('SessionStart', { source: 'startup', model: 'claude-sonnet-5-5' })
console.log('sandbox: ' + process.env.IS_SANDBOX)
await turn(prompt)
// What is typed is echoed; a line that says \`turn: …\` is a turn of its own.
process.stdin.setEncoding('utf8')
process.stdin.on('data', async (typed) => {
  for (const line of typed.split(/\\r|\\n/)) {
    if (!line) continue
    console.log('got:' + line)
    if (line.startsWith('turn: ')) await turn(line.slice(6))
  }
})
`

/** pi's request on the wire: its OpenRouter provider read out of its own models.json, as pi reads it. */
const PI = `
const { baseUrl, apiKey } = JSON.parse(require('node:fs').readFileSync(process.argv[1] + '/models.json', 'utf8')).providers.openrouter
fetch(baseUrl + '/chat/completions', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
  body: JSON.stringify({ model: 'deepseek/deepseek-v4', messages: [{ role: 'user', content: 'say ok' }] }),
}).then((r) => r.text()).then((t) => console.log(t), (e) => { console.log('failed: ' + e.message); process.exit(1) })
`

const dir = mkdtempSync(join(tmpdir(), 'tade-node-link-'))
// The stand-in, where the line its adapter writes finds it: the program it runs in Claude Code's place.
const CLAUDE = join(dir, 'claude')
writeFileSync(`${CLAUDE}.mjs`, AGENT)
writeFileSync(CLAUDE, `#!/bin/sh\nexec node "$0.mjs" "$@"\n`)
chmodSync(CLAUDE, 0o755)

const HARNESSES: Record<string, BoxedHarness> = {
  ...BOXED_HARNESSES,
  'claude-code': {
    ...(BOXED_HARNESSES['claude-code'] as BoxedHarness),
    adapter: (at) =>
      (BOXED_HARNESSES['claude-code'] as BoxedHarness).adapter({ ...at, bin: CLAUDE }),
  },
}
let anthropic: AnthropicFake
let openrouter: OpenRouterFake

beforeAll(async () => {
  anthropic = await fakeAnthropic({ key: KEY, oauth: OAUTH, reply: 'ok from the fake' })
  openrouter = await fakeOpenRouter({ key: OR_KEY, reply: 'ok from the fake router' })
})
afterAll(async () => {
  await anthropic.close()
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
    routes: withUpstreams(ROUTES, { anthropic: anthropic.url, openrouter: openrouter.url }),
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
          harness: 'claude-code',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/no node is linked/)

      const linked = await device(server, 'node', node)
      clients.push(linked)
      expect(linked.welcome?.caps.node).toBe(true)
      await until(() => server.nodes.linked.length === 1, 'the node held')

      // A harness that cannot take a route never gets a box.
      await expect(
        server.nodes.start({
          task: 'tade/pi-on-key',
          person: null,
          harness: 'pi',
          route: 'anthropic',
        }),
      ).rejects.toThrow(/pi cannot run on the anthropic route/)
      expect(node.held()).toEqual([])

      const started = await server.nodes.start({
        task: 'tade/e2e',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
        prompt: 'say ok',
      })
      expect(started.lane).toBe('tade/e2e/agent')

      const laptop = await device(server, 'local')
      clients.push(laptop)
      expect(laptop.welcome?.caps.terminal).toBe(true)
      let shown = ''
      const terminal = await laptop.open('tade/e2e/agent', 'take', {
        bytes: (data) => (shown += new TextDecoder().decode(data)),
      })
      await until(() => shown.includes('answer: ok from the fake'), 'the agent’s answer')
      // Claude Code's own word that it runs in a sandbox, which it needs to run as a box's root.
      expect(shown).toContain('sandbox: 1')
      terminal.write(new TextEncoder().encode('hello\r'))
      await until(() => shown.includes('got:hello'), 'what was typed, at the agent')

      // Somebody opening it later sees what it showed, and cannot type into a lane they watch.
      let watched = ''
      const watcher = await laptop.open('tade/e2e/agent', 'watch', {
        bytes: (data) => (watched += new TextDecoder().decode(data)),
      })
      await until(() => watched.includes('got:hello'), 'the kept screen')
      watcher.write(new TextEncoder().encode('sneaky\r'))
      terminal.write(new TextEncoder().encode('again\r'))
      await until(() => shown.includes('got:again'), 'the second line')
      expect(shown).not.toContain('got:sneaky')
      await expect(laptop.open('tade/other/agent', 'watch', { bytes: () => {} })).rejects.toThrow(
        /no node holds a lane tade\/other\/agent/,
      )

      // The key is the node's: what reached the provider carried it, the box never did.
      expect(anthropic.heard.at(-1)?.headers['x-api-key']).toBe(KEY)
      // Supervised from inside the box: its hooks reached the node through the
      // folder it shares, and the node's journal says what a host agent's says.
      await expect
        .poll(async () => (await node.read(['turn_done'])).map((one) => one.task), {
          timeout: 15_000,
        })
        .toEqual(['tade/e2e'])
      const said = await node.read(['run_started', 'turn_started', 'turn_done'])
      expect(said.map((one) => [one.type, one.task, one.actor])).toEqual([
        ['run_started', 'tade/e2e', 'agent:tade/e2e'],
        ['turn_started', 'tade/e2e', 'agent:tade/e2e'],
        ['turn_done', 'tade/e2e', 'agent:tade/e2e'],
      ])
      expect(said[0]?.detail).toMatchObject({ spentBy: 'egress' })
      // One call, one line, counted once — the proxy's, which is the record on
      // a key route: the harness said what the turn spent too, and it was not
      // written a second time.
      await expect.poll(() => node.read(['usage']), { timeout: 15_000 }).toHaveLength(1)
      const usage = await node.read(['usage'])
      expect(usage[0]).toMatchObject({
        task: 'tade/e2e',
        actor: 'agent:tade/e2e',
        detail: { provider: 'anthropic', harness: 'claude-code', route: 'anthropic' },
      })
      const spent = spendFrom(usage)
      expect(spent.total.tokens).toBe(usage[0]?.detail.tokens)
      expect(spent.byTask['tade/e2e']?.tokens).toBe(usage[0]?.detail.tokens)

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
  }, 60_000)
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

  it('refuses a box whose agent’s channel could not be opened in the node’s home, before making it', async () => {
    const node = await openNode('ipax-with-a-home-far-too-deep-for-a-socket')
    try {
      await expect(
        nodeHandler(node).ask('start', {
          box: 'deep-1',
          task: 'tade/deep',
          person: null,
          harness: 'claude-code',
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
          harness: 'claude-code',
          route: 'subscription',
        }),
      ).rejects.toThrow(
        /no subscription for u_other on this node\. To mend it, run claude setup-token/,
      )
      // pi never runs on a subscription: only the vendor's own binary does.
      await expect(
        ask('start', {
          box: 'sub-pi',
          task: 'tade/sub',
          person: null,
          harness: 'pi',
          route: 'subscription',
        }),
      ).rejects.toThrow(/pi cannot run on the subscription route/)
      expect(
        await ask('start', {
          box: 'sub-1',
          task: 'tade/sub',
          person: null,
          harness: 'claude-code',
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
      // Started as the handler starts one, and reaching the fake itself: a
      // box that contains nothing can, and what the proxy does with a
      // subscription's tunnel is egress's tests'.
      await node.start({
        id: 'sub-2',
        task: 'tade/sub-spend',
        person: null,
        harness: 'claude-code',
        route: { kind: 'subscription', vendor: 'anthropic', token: OAUTH },
        env: { ANTHROPIC_BASE_URL: anthropic.url },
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
      expect(anthropic.heard.at(-1)?.headers.authorization).toBe(`Bearer ${OAUTH}`)
      // The turn's end comes back from the harness in the box, after its answer is drawn.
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

  // The lane is the box's tmux's, not the node's: a node that stops — a
  // restart, an upgrade, a crash — leaves the agent working, and the node
  // started again on the same home finds the box and the lane and can drive it.
  it('leaves its agents working when it stops, and finds them again when it starts', async () => {
    const first = await openNode('ipax-again')
    let again: NodeAgent | null = null
    try {
      const ask = nodeHandler(first).ask
      await ask('start', {
        box: 'again-1',
        task: 'tade/again',
        person: null,
        harness: 'claude-code',
        route: 'anthropic',
      })
      await ask('launch', {
        box: 'again-1',
        lane: 'tade/again/agent',
        prompt: 'say ok',
        cols: 100,
        rows: 30,
      })
      let before = ''
      await first.attach(
        'tade/again/agent',
        'watch',
        (data) => (before += new TextDecoder().decode(data)),
        () => {},
      )
      await until(() => before.includes('answer: ok from the fake'), 'the agent’s answer')
      await first.close()

      again = await openNode('ipax-again')
      expect(again.held()).toEqual([
        {
          box: 'again-1',
          task: 'tade/again',
          state: 'running',
          lanes: [{ lane: 'tade/again/agent', alive: true }],
          workdir: expect.any(String),
        },
      ])
      // Opened on its screen as it is, and driven: the same agent, still listening.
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
      await until(() => after.includes('answer: ok from the fake'), 'its screen')
      lane.write(new TextEncoder().encode('still here\r'))
      await until(() => after.includes('got:still here'), 'what was typed, answered')
      expect(ended).toBeNull()
      await again.stop('again-1')
      expect(again.held()).toEqual([])
      expect(ended).toMatch(/stopped/)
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
        harness: 'claude-code',
        route: 'anthropic',
        approvals: 'policy',
      })
      await ask('launch', {
        box: 'back-1',
        lane: 'tade/back/agent',
        prompt: 'say ok',
        cols: 100,
        rows: 30,
      })
      await expect.poll(() => first.read(['usage']), { timeout: 15_000 }).toHaveLength(1)
      await first.close()

      const node = await openNode('ipax-back')
      again = node
      expect(await node.read(['warning'])).toEqual([])
      let shown = ''
      const lane = await node.attach(
        'tade/back/agent',
        'take',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      if (typeof lane === 'string') throw new Error(lane)
      lane.write(new TextEncoder().encode('turn: run: git push origin main\r'))
      // Its gate, held for a person, and answered through the node started again.
      await expect
        .poll(() => node.read(['permission_request']), { timeout: 15_000 })
        .toHaveLength(1)
      const [held] = await node.read(['permission_request'])
      const request = held?.detail.requestId as string
      expect(
        await nodeHandler(node).ask('decide', {
          lane: 'tade/back/agent',
          request,
          allow: true,
        }),
      ).toEqual({ lane: 'tade/back/agent', request })
      await until(() => shown.includes('"permissionDecision":"allow"'), 'the agent told')
      // And its model reached through its way out, opened again: a second call, counted.
      await until(
        () =>
          shown.slice(shown.indexOf('"permissionDecision"')).includes('answer: ok from the fake'),
        'its second answer',
      )
      expect(shown).not.toContain('failed:')
      await expect.poll(() => node.read(['usage']), { timeout: 15_000 }).toHaveLength(2)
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
      harness: 'claude-code',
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
      expect(kept.held()).toEqual([
        expect.objectContaining({
          box: 'adopt-1',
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
        expect.objectContaining({ box: 'adopt-1', workdir, lanes: [expect.anything()] }),
      ])
      expect(await found.read(['warning'])).toEqual([])

      // Made for another harness: cleared, made again, and said.
      await nodeHandler(found).ask('start', {
        ...start,
        harness: 'pi',
        route: 'openrouter',
      })
      expect(existsSync(join(workdir, 'uncommitted.txt'))).toBe(false)
      const [said] = await found.read(['warning'])
      expect(said?.detail.message).toMatch(
        /adopt-1 was started again, and the box it had was made for claude-code, not pi, so it was cleared and made again/,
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
        harness: 'claude-code',
        route: 'anthropic',
        approvals: 'policy',
      })
      await ask('launch', {
        box: 'gate-1',
        lane: 'tade/gate/agent',
        prompt: 'run: git push --force origin main',
        cols: 100,
        rows: 30,
      })
      let shown = ''
      const lane = node.attach(
        'tade/gate/agent',
        'watch',
        (data) => (shown += new TextDecoder().decode(data)),
        () => {},
      )
      expect(typeof lane).not.toBe('string')
      await expect
        .poll(() => node.read(['permission_request']), { timeout: 15_000 })
        .toHaveLength(1)
      const [held] = await node.read(['permission_request'])
      expect(held).toMatchObject({ task: 'tade/gate', detail: { tool: 'Bash' } })
      expect(shown).not.toContain('decided:')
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
      await until(() => shown.includes('decided:'), 'the agent told')
      expect(shown).toContain('"permissionDecision":"deny"')
      expect(shown).toContain('not on main')
      const [denied] = await node.read(['permission_denied'])
      expect(denied?.detail).toMatchObject({ requestId: request, said: 'no, not on main' })
      await node.stop('gate-1')
    } finally {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    }
  })

  it('runs pi on OpenRouter with its own configuration pointed at the proxy', async () => {
    const node = await openNode('ipax-pi')
    try {
      const ask = nodeHandler(node).ask
      await ask('start', {
        box: 'pi-1',
        task: 'tade/pi',
        person: null,
        harness: 'pi',
        route: 'openrouter',
      })
      const box = await node.provider.reopen('pi-1')
      // Its configuration is in its agent folder, which the box is shown and its line names.
      const agentDir = piAgentDir(supervisionFolder(join(dir, 'ipax-pi'), 'pi-1'))
      const ran = await box!.exec(['node', '-e', PI, agentDir], { timeoutMs: 20_000 })
      expect(ran.stdout, ran.stderr).toContain('ok from the fake router')
      expect(openrouter.heard.at(-1)?.headers.authorization).toBe(`Bearer ${OR_KEY}`)
      expect((await box!.exec(['sh', '-c', 'env'])).stdout).not.toContain(OR_KEY)
      await expect.poll(() => node.read(['usage']), { timeout: 15_000 }).toHaveLength(1)
      const [usage] = await node.read(['usage'])
      expect(usage?.detail).toMatchObject({
        provider: 'openrouter',
        harness: 'pi',
        model: 'deepseek-v4',
      })
      // Launched, pi is the line its own adapter writes, on OpenRouter, in that folder.
      const adapter = (BOXED_HARNESSES.pi as BoxedHarness).adapter({
        folder: dirname(agentDir),
        route: { kind: 'openrouter' },
        approvals: 'bypass',
        type: async () => {},
        onWarning: () => {},
      })
      const line = adapter.launchSpec({
        run: 'r_pi',
        task: 'tade/pi',
        cwd: box!.info.workdir,
        prompt: 'fix it',
        model: { id: 'deepseek/deepseek-v4' },
      })
      expect(line.args).toEqual(
        expect.arrayContaining(['--model', 'deepseek/deepseek-v4', '--provider', 'openrouter']),
      )
      expect(line.opening).toEqual(['fix it'])
      expect(line.env).toMatchObject({ PI_CODING_AGENT_DIR: agentDir, TADE_RUN_ID: 'r_pi' })
      expect(line.env.TADE_RUN_SOCKET?.startsWith(dirname(agentDir))).toBe(true)
      // Nothing of the node's own environment goes into a box's line.
      expect(Object.keys(line.env)).not.toContain('PATH')
      await node.stop('pi-1')
    } finally {
      // A failed assertion above must not leave a box, or its relay, behind.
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
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      makeIndex: makeScriptedIndex,
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    const ask = nodeHandler(node).ask
    const start = {
      box: 'wanting-1',
      task: 'tade/wanting',
      person: null,
      harness: 'claude-code',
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
