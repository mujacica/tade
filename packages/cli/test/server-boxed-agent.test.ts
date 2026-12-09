import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import {
  BOXED_HARNESSES,
  type BoxedHarness,
  NodeAgent,
  nodeHandler,
  openProvider,
} from '@tade/node'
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

// A boxed agent on Tade Server is a full agent, the way one on the host is
// (design §6.2) — end to end, over `tade/1`:
//
// a change task queued on the server's own Tade starts in a box on a node with
// its repository checked out on its branch; it is told Tade's agent prompt
// and lent its tools, and given an extension's skill, read-only; it is steered by the verb and by a person's say into
// `agent:<task>`; it calls one of Tade's own tools and an extension's from
// inside the box, each run on the master where the extensions and their keys
// are, and gives one up, which stops it there; it puts up a question that is
// answered from the master; it commits on its branch, which is brought back to
// the project's repository; and it ends by itself, which ends its run and
// frees the queue's room for the next task; and it is come back to, in the
// box that keeps its conversation, told again, and that is journalled.
//
// In a `none` box everywhere, and in gVisor where runsc can make one. Stand-ins:
// the model the orchestrator would use (never asked here), the agent (Claude
// Code's shape, `harnesses-claude`'s `claude-agent-in-a-box.mjs`, whose words
// typed into it are its commands) and the provider its route names (a fake,
// whose key only the node holds).

const KEY = 'sk-ant-api03-FAKE-server-boxed-agent'
const STAND_IN_CLAUDE = join(
  import.meta.dirname,
  '../../harnesses/claude/test/fixtures/claude-agent-in-a-box.mjs',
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

// An extension's tool for agents, run on the master: what reached it is its
// answer. And one that runs until its agent gives it up, saying so in a file
// of the test's; and a skill for Claude Code.
const PROBE = `import { writeFileSync } from 'node:fs'
export default {
  name: 'probe',
  title: 'Probe',
  description: 'A tool for agents that says back what reached it.',
  harness: { 'claude-code': { skills: ['skills/greet'] } },
  tools: [
    {
      name: 'probe_wait',
      description: 'Runs until it is given up.',
      parameters: { type: 'object', properties: { mark: { type: 'string' } }, required: ['mark'] },
      for: ['agent'],
      run: async (input, ctx) => {
        writeFileSync(input.mark, 'waiting')
        await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }))
        writeFileSync(input.mark, 'given up')
        return { text: 'given up' }
      },
    },
    {
      name: 'probe_echo',
      description: 'Says back the words it is given.',
      parameters: { type: 'object', properties: { words: { type: 'string' } }, required: ['words'] },
      for: ['agent'],
      run: async (input, ctx) => ({ text: 'probe heard ' + input.words + ' as ' + ctx.caller.kind }),
    },
  ],
}
`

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

/** Every line of a journal's segment files, parsed. */
function linesIn(dir: string): Array<{ type: string; task?: string | null; detail: unknown }> {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((one) => one.isFile() && one.name.endsWith('.jsonl'))
    .flatMap((one) => readFileSync(join(one.parentPath, one.name), 'utf8').split('\n'))
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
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

describe.each(['none', 'gvisor'])('a boxed agent on the server, in a %s box', (provider) => {
  it('is checked out, told, steered, lent its tools, answered, commits, ends and frees its room', async (ctx) => {
    if (provider === 'gvisor') {
      const probe = await openProvider('gvisor', { root: tmp('tade-boxed-agent-probe-') }).probe()
      if (!probe.ok) ctx.skip(`runsc cannot make a box here: ${probe.reason}`)
    }
    const anthropic = await fakeAnthropic({ key: KEY, reply: 'ok from the fake' })
    closing.push(() => anthropic.close())
    const repo = mkrepo()
    const base = repo.commit('first')
    // Who commits here, as a person's repository says: the box sees nothing of this machine's config.
    execFileSync('git', ['-C', repo.root, 'config', 'user.name', 'Pat Person'])
    execFileSync('git', ['-C', repo.root, 'config', 'user.email', 'pat@person.invalid'])
    const home = tmp('tade-boxed-agent-')
    const standIn = await startStandIn()
    closing.push(() => standIn.close())
    const piDir = tmp('tade-boxed-agent-pi-')
    writeStandInModels(piDir, standIn.url)
    vi.stubEnv('PI_CODING_AGENT_DIR', piDir)
    closing.push(async () => vi.unstubAllEnvs())
    const extensions = join(home, 'extensions')
    mkdirSync(join(extensions, 'probe'), { recursive: true })
    writeFileSync(join(extensions, 'probe', 'extension.ts'), PROBE)
    mkdirSync(join(extensions, 'probe', 'skills', 'greet'), { recursive: true })
    writeFileSync(
      join(extensions, 'probe', 'skills', 'greet', 'SKILL.md'),
      '---\nname: greet\ndescription: How to greet from a box\n---\n\n# Greet\n\nSay hello from a box.\n',
    )
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'projects:',
        `  ${PROJECT}:`,
        `    root: ${repo.root}`,
        // One at a time: the second task waits for the room the first frees.
        '    max_parallel: 1',
        'orchestrator:',
        `  model: ${STAND_IN.provider}/${STAND_IN.model}`,
        `  extensions: ${extensions}`,
        'extensions:',
        '  probe:',
        '    enabled: true',
        'workers:',
        '  routes:',
        '    default:',
        '      harness: claude-code',
        '      provider: anthropic',
        '',
      ].join('\n'),
    )
    const server = await Server.open({
      home,
      socket: false,
      journal: { batch: { events: 64, ms: 1 } },
      link: { port: 0 },
    })
    closing.push(() => server.close())
    const tade = await openServerTade({ server, trouble: () => {} })
    closing.push(() => tade.close())
    await until('the orchestrator up', () => tade.heart.orchestrator.started)

    const secret = (name: string) => (name === 'anthropic' ? KEY : undefined)
    const nodeHome = tmp('tade-n-')
    const node = await NodeAgent.open({
      home: nodeHome,
      name: 'ipax',
      provider,
      secret,
      routes: withUpstreams(ROUTES, { anthropic: anthropic.url }),
      relayPort: await freePort(),
      harnesses: HARNESSES,
    })
    closing.push(async () => {
      for (const one of node.held()) await node.stop(one.box)
      await node.close()
    })
    const link = async (kind: 'local' | 'node') => {
      const key = makeDeviceKey()
      const enrolled = await server.linked!.enrol(server.owner, {
        key: key.publicKey,
        label: kind === 'node' ? 'ipax' : 'the laptop',
        kind,
      })
      const client = new LinkClient({
        url: `http://127.0.0.1:${server.port}`,
        device: enrolled.id,
        sign: (text) => signWith(key.privateKey, text),
        backoff: () => 50,
        ...(kind === 'node' ? { node: nodeHandler(node, secret) } : {}),
      })
      closing.push(() => client.close())
      client.connect()
      await client.ready()
      return client
    }
    await link('node')
    await until('the node held', () => server.nodes.linked.length === 1)

    // Queued, and started by the queue's rule, in a box on the node.
    const task = `${PROJECT}/boxed`
    await tade.client.createTask({
      project: PROJECT,
      slug: 'boxed',
      intent: 'make a change from a box',
      harness: 'claude-code',
      start: { after: [], prompt: 'hello box', touches: [] },
    })
    const boxOf = () => node.held().find((box) => box.task === task)
    await until('its box on the node', async () => {
      await tade.heart.queueTools().advance()
      return boxOf() !== undefined
    })
    const box = boxOf()!
    const workdir = box.workdir
    expect(workdir).toBeTruthy()
    expect(tade.client.runs().map((run) => run.task)).toContain(task)

    const laptop = await link('local')
    let shown = ''
    await laptop.open(`${task}/agent`, 'watch', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    // What its lane showed goes with a wait that timed out, so a failure says what it did instead.
    const shows = (what: string) =>
      until(`"${what}" in its lane`, () => shown.includes(what)).catch((cause: Error) => {
        throw new Error(`${cause.message}; it showed: ${JSON.stringify(shown.slice(-1500))}`)
      })

    // The task's repository, on its branch, at what the project stood on.
    await shows(`cwd:${workdir}`)
    await shows('branch:tade/boxed')
    expect(
      execFileSync('git', ['-C', workdir!, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    ).toBe(base)
    // Told Tade's agent prompt, with where it works being its box's checkout.
    await shows('told-task:yes')
    await shows('told-here:yes')
    // Lent Tade's own tools and the extension's, and its opening said.
    await until('its tools listed', () => /tools:[^\r\n]*tade_leftovers/.test(shown))
    expect(shown.match(/tools:[^\r\n]*/)?.[0]).toMatch(/probe_echo/)
    // Given the extension's skill, as an agent on the host is, and only to read.
    await shows('skills:greet')
    await shows('got:hello box')
    await tade.client.steerAgent(task, 'skill greet')
    await shows('skill:greet:Say hello from a box.')
    await shows('skill-writable:no')

    // Steered by the verb: an extension's tool, called from the box, run here.
    await tade.client.steerAgent(task, 'call probe_echo {"words":"from the box"}')
    await shows('called:probe_echo:ok:probe heard from the box as agent')

    // Steered by a person's say into its conversation: one of Tade's own tools.
    const said = await server.conversations.say(
      `agent:${task}` as never,
      'call tade_leftovers {"items":[{"title":"a thing left","where":"a.ts:1","why":"not mine","sure":"likely"}]}',
      { user: server.owner, surface: 'test', key: 'say-1' },
    )
    expect(typeof said).toBe('object')
    await shows('got:call tade_leftovers')
    await until('its leftover called', () => /called:tade_leftovers:ok/.test(shown))
    // Each written down as a host agent's is, in the node's journal, which it feeds its server.
    const toolsCalled = () =>
      linesIn(join(nodeHome, 'journal'))
        .filter((one) => one.type === 'tool_call' && one.task === task)
        .map((one) => (one.detail as { tool?: string }).tool)
    await until('its calls journalled', () => {
      const called = toolsCalled()
      return called.includes('probe_echo') && called.includes('tade_leftovers')
    })

    // A call it gives up, as Escape gives one up, stops on the master.
    const mark = join(tmp('tade-boxed-agent-mark-'), 'mark')
    const marked = () => {
      try {
        return readFileSync(mark, 'utf8')
      } catch {
        return ''
      }
    }
    await tade.client.steerAgent(task, `begin probe_wait ${JSON.stringify({ mark })}`)
    await until('the call running on the master', () => marked() === 'waiting')
    await tade.client.steerAgent(task, 'cancel')
    await shows('cancelled:probe_wait')
    await until('the call given up on the master', () => marked() === 'given up')

    // A question in its lane, read and answered from the master.
    await tade.client.steerAgent(task, 'ask')
    await until('its question up', () => tade.client.inLaneOf(task) !== null)
    const up = tade.client.inLaneOf(task)!
    expect(up.questions[0]?.ask).toBe('Which colour should the button be?')
    await tade.client.answerInLane(task, up.id, [[1]], server.owner)
    await shows('chose:blue')

    // A commit on its branch, in its checkout.
    await tade.client.steerAgent(task, 'commit')
    await until('its commit', () => /committed:[0-9a-f]{40}/.test(shown)).catch((cause: Error) => {
      throw new Error(`${cause.message}; it showed: ${JSON.stringify(shown.slice(-1500))}`)
    })
    const log = execFileSync('git', ['-C', workdir!, 'log', '--format=%s by %an', 'tade/boxed'], {
      encoding: 'utf8',
    })
    expect(log.split('\n')[0]).toBe('From the box by Pat Person')
    // And brought back to the project's repository, once its turn ended.
    const committed = shown.match(/committed:([0-9a-f]{40})/)?.[1]
    const branchHere = () => {
      try {
        return execFileSync('git', ['-C', repo.root, 'rev-parse', 'refs/heads/tade/boxed'], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
      } catch {
        return null
      }
    }
    await until('its branch in the project’s repository', () => branchHere() === committed)

    // A second task waits for the room the first holds.
    await tade.client.createTask({
      project: PROJECT,
      slug: 'next',
      intent: 'the next change',
      harness: 'claude-code',
      start: { after: [], prompt: 'hello next', touches: [] },
    })
    await tade.heart.queueTools().advance()
    expect(node.held().some((one) => one.task === `${PROJECT}/next`)).toBe(false)

    // It ends by itself: its run ends here, and the room frees.
    await tade.client.steerAgent(task, 'exit')
    await shows('bye')
    await until('its run ended', () => !tade.client.runs().some((run) => run.task === task))
    await until('the next task in the room', async () => {
      await tade.heart.queueTools().advance()
      return node.held().some((one) => one.task === `${PROJECT}/next`)
    })

    // Come back to: its conversation, in the box that keeps it, told again and said nothing new.
    await tade.client.startAgent({
      task: task as never,
      cwd: repo.root,
      prompt: '',
      pastLimit: true,
    })
    expect(tade.client.runs().map((run) => run.task)).toContain(task)
    // Journalled, as its start was: where it was come back to.
    const reopened = await tade.client.events({ types: ['box_reopened'], task })
    expect(reopened).toHaveLength(1)
    expect(reopened[0]?.detail).toMatchObject({ node: expect.any(String), box: box.box })
    shown = ''
    await laptop.open(`${task}/agent`, 'watch', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    await shows('resumed:yes')
    await shows('told-task:yes')
    await shows(`cwd:${workdir}`)
    await tade.client.steerAgent(task, 'call probe_echo {"words":"again"}')
    await shows('called:probe_echo:ok:probe heard again as agent')
  }, 240_000)
})
