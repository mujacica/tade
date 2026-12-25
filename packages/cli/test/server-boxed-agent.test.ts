import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { join } from 'node:path'
import type { TadeEvent } from '@tade/core'
import { withStore } from '@tade/harnesses-durable/store-read'
import { NodeAgent, nodeHandler, openProvider } from '@tade/node'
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
import { FeedPush } from '../../node/src/push.ts'
import { supervisionFolder } from '../../node/src/supervised.ts'
import { openServerTade } from '../src/server-tade.ts'
import { startToldModel } from './fixtures/told-model.ts'

// A boxed agent on Tade Server is a full agent, the way one on the host is
// (design §6.2) — end to end, over `tade/1`:
//
// a change task queued on the server's own Tade starts on a node, Tade's own Pi
// Durable agent beside a box (`BOXED_HARNESSES.durable`), with its repository
// checked out on its branch in the box; it is told Tade's agent prompt and lent
// its tools, and given an extension's skill, read-only; it is steered by the verb
// and by a person's say into `agent:<task>`; it calls one of Tade's own tools and
// an extension's, each run on the master where the extensions and their keys
// are, and one it gives up, as Escape in its lane gives one up, stops there; it
// asks a question that is answered from the master; it commits on its branch,
// which is brought back to the project's repository; and it says it is finished,
// which frees the queue's room for the next task; and it is come back to, in the
// box that keeps its work, its conversation where it left it, and that is
// journalled.
//
// In a `none` box everywhere, and in gVisor where runsc can make one. Real: the
// server, its Tade and queue, `tade/1`, the node, its proxy, the box and the
// agent. Stand-ins: the model the orchestrator would use (never asked here) and
// the agent's model (`fixtures/told-model.ts`, which does what the words the agent
// is told say, reached only through the node's way out with a key the node holds).

const KEY = 'sk-ant-api03-FAKE-server-boxed-agent'
const PROJECT = 'tade'

// An extension's tool for agents, run on the master: what reached it is its
// answer. And one that runs until its agent gives it up, saying so in a file
// of the test's; and a skill for Pi Durable.
const PROBE = `import { writeFileSync } from 'node:fs'
export default {
  name: 'probe',
  title: 'Probe',
  description: 'A tool for agents that says back what reached it.',
  harness: { durable: { skills: ['skills/greet'] } },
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

/** The next event heard, with its subscription gone once it arrives. */
function nextEvent<T>(listen: (hear: (event: T) => void) => () => void): Promise<T> {
  let hear!: (event: T) => void
  const arrived = new Promise<T>((resolve) => {
    hear = resolve
  })
  const off = listen(hear)
  return arrived.finally(off)
}

/**
 * Whether a durable agent's store under `dir` — on the node, beside its box — has a `tade_ask`
 * parked on its answer: what `answerWaiting` hands an answer to.
 */
function waitingIn(dir: string): boolean {
  const stores = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(
    (one) => one.isFile() && one.name.endsWith('.sqlite'),
  )
  return stores.some((one) =>
    withStore(
      join(one.parentPath, one.name),
      () => false,
      (store) =>
        (
          (store.doc('pi.live')?.tools as { name?: string; status?: string }[] | undefined) ?? []
        ).some((slot) => slot.name === 'tade_ask' && slot.status === 'sleeping'),
    ),
  )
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
    const model = await startToldModel()
    closing.push(() => model.close())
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
        '      harness: durable',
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
      routes: withUpstreams(ROUTES, { anthropic: model.url }),
      relayPort: await freePort(),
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
        ...(kind === 'node' ? { node: nodeHandler(node) } : {}),
      })
      closing.push(() => client.close())
      if (kind === 'node') {
        // The node's journal goes to its server as `tade node run` sends it: how the server
        // hears its agent's turns and that it finished.
        const push = new FeedPush({
          agent: node,
          give: (batch) => client.give(batch),
          linked: () => client.status === 'open',
        })
        const unwatch = node.onWritten(() => void push.kick())
        closing.push(async () => {
          unwatch()
          await push.stop()
        })
      }
      client.connect()
      await client.ready()
      return client
    }
    await link('node')
    await until('the node held', () => server.nodes.linked.length === 1)

    // Queued, and started by the queue's rule, in a box on the node.
    const task = `${PROJECT}/boxed`
    const masterEvent = (type: TadeEvent['type']) =>
      nextEvent<TadeEvent>((hear) => tade.client.subscribe(hear, { task, types: [type] }))
    const nodeEvent = (type: TadeEvent['type'], after = node.seq) =>
      nextEvent<TadeEvent>((hear) =>
        node.onWritten((event) => {
          if (event.seq > after && event.task === task && event.type === type) hear(event)
        }),
      )
    // A tool's answer reaches the next model request before its turn's last events are stored.
    // Read history and transcripts only after the turn steered here has ended on the node.
    const turnEnded = () => nodeEvent('turn_done')
    await tade.client.createTask({
      project: PROJECT,
      slug: 'boxed',
      intent: 'make a change from a box',
      harness: 'durable',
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
    // Acted on through the relay as a device acts on it, by the away view's own
    // verb and the `was` the server's Tade gives it — never "nothing here
    // called" a task its queue started in a box, as ipax answered on 23 Dec.
    const glanced = async () =>
      (await laptop.glance()).tasks.find((one) => one.task === task)?.rev ?? null
    await until(
      'the started box task glanced, with its revision',
      async () => (await glanced()) !== null,
    )
    const parked = await laptop.act('park', {
      task,
      was: (await glanced())!,
      parked: true,
      key: 'k_boxed_park_1',
      rev: 0,
    })
    expect(parked.refused).toBeNull()
    expect(parked.outcome).toMatchObject({ did: true })
    await until(
      'its park seen',
      async () => (await laptop.glance()).tasks.find((one) => one.task === task)?.parked === true,
    )
    const back = await laptop.act('park', {
      task,
      was: (await glanced())!,
      parked: false,
      key: 'k_boxed_park_2',
      rev: 0,
    })
    expect(back.outcome).toMatchObject({ did: true })
    let shown = ''
    const lane = await laptop.open(`${task}/agent`, 'take', {
      bytes: (data) => (shown += new TextDecoder().decode(data)),
    })
    // The next task shares the stand-in model, but its latest request is not this agent's.
    const fromBoxed = (request: Record<string, unknown>) =>
      JSON.stringify(request.system ?? '').includes(`Your task is ${task}`)
    // What a wait on it was looking for, with what its model had been answered, so a failure
    // says what the agent did instead.
    const did = (what: string, check: () => boolean) =>
      until(what, check).catch((cause: Error) => {
        throw new Error(
          `${cause.message}; its tools answered: ${JSON.stringify(model.answers(fromBoxed).slice(-4))}; its lane showed: ${JSON.stringify(shown.slice(-1500))}`,
        )
      })
    /** What its tools have answered, newest last. */
    const answered = (tool: string) =>
      model
        .answers(fromBoxed)
        .filter((one) => one.tool === tool)
        .map((one) => one.text)
    const system = () => {
      const first = model.requests.find((one) => Array.isArray(one.tools))
      const said = first?.system
      return typeof said === 'string' ? said : JSON.stringify(said ?? '')
    }
    const tools = () =>
      (
        (model.requests.find((one) => Array.isArray(one.tools))?.tools as { name: string }[]) ?? []
      ).map((one) => one.name)

    // Its opening said, and what it did with it: where it works, on its branch, at what the
    // project stood on.
    await did('it says where it works', () =>
      answered('bash').some((one) => one.includes('branch:tade/boxed')),
    )
    const where = answered('bash').find((one) => one.includes('branch:')) ?? ''
    expect(where).toContain(`cwd:${workdir}`)
    expect(where).toContain(`head:${base}`)
    expect(JSON.stringify(model.requests[0]?.messages)).toContain('hello box')
    // Told Tade's agent prompt, with where it works being its box's checkout.
    expect(system()).toMatch(/Your task is tade\/boxed/)
    expect(system()).toContain(`of your own, ${workdir}`)
    // Lent Tade's own tools and the extension's.
    expect(tools()).toEqual(expect.arrayContaining(['tade_leftovers', 'probe_echo', 'tade_ask']))
    // The key it reached its model with is the node's, attached on the way out.
    expect(model.keys.every((key) => key === KEY)).toBe(true)

    // Given the extension's skill, as an agent on the host is, and only to read.
    expect(system()).toMatch(/- greet: How to greet from a box \(/)
    await tade.client.steerAgent(task, 'skill greet')
    await did('the skill read', () =>
      answered('bash').some((one) => one.includes('Say hello from a box.')),
    )
    expect(answered('bash').at(-1)).toContain('skill-writable:no')

    // Steered by the verb: an extension's tool, called from the box, run here.
    await tade.client.steerAgent(task, 'call probe_echo {"words":"from the box"}')
    await did('the extension’s tool answered', () =>
      answered('probe_echo').includes('probe heard from the box as agent'),
    )

    // Steered by a person's say into its conversation: one of Tade's own tools.
    const said = await server.conversations.say(
      `agent:${task}` as never,
      'call tade_leftovers {"items":[{"title":"a thing left","where":"a.ts:1","why":"not mine","sure":"likely"}]}',
      { user: server.owner, surface: 'test', key: 'say-1' },
    )
    expect(typeof said).toBe('object')
    await did('its leftover called', () => answered('tade_leftovers').length > 0)
    // Each written down as a host agent's is, in the node's journal, which it feeds its server.
    const toolsCalled = () =>
      linesIn(join(nodeHome, 'journal'))
        .filter((one) => one.type === 'tool_call' && one.task === task)
        .map((one) => (one.detail as { tool?: string }).tool)
    await until('its calls journalled', () => {
      const called = toolsCalled()
      return called.includes('probe_echo') && called.includes('tade_leftovers')
    })

    // A call it gives up, as Escape in its lane gives one up, stops on the master.
    const mark = join(tmp('tade-boxed-agent-mark-'), 'mark')
    const marked = () => {
      try {
        return readFileSync(mark, 'utf8')
      } catch {
        return ''
      }
    }
    await tade.client.steerAgent(task, `call probe_wait ${JSON.stringify({ mark })}`)
    await until('the call running on the master', () => marked() === 'waiting')
    lane.write(new TextEncoder().encode('\x1b'))
    await until('the call given up on the master', () => marked() === 'given up')

    // A question, read and answered from the master: its answer is the call's result.
    await tade.client.steerAgent(task, 'ask')
    const asked = async () =>
      (await tade.client.events({ types: ['question_asked'], task })).find(
        (one) =>
          (one.detail as { question?: string }).question === 'Which colour should the button be?',
      )
    await until('its question written down', async () => (await asked()) !== undefined)
    // Answered once its call waits on its answer, as its store on the node says: the question is
    // written down a moment before the call parks, and words said before then are words, not its
    // answer.
    await did('its question waiting', () => waitingIn(join(nodeHome, 's')))
    const answerEnded = turnEnded()
    await tade.client.steerAgent(task, 'blue')
    await did('its question answered', () =>
      answered('tade_ask').some((one) => one.includes('blue')),
    )
    await answerEnded

    // Its history, read where its record is — on the node beside its box — newest
    // first and then page by page back to its start, as a local agent's is: every
    // event once, none skipped. The master's disk holds none of it.
    const newest = await tade.client.boxedWork(task, {
      record: null,
      before: null,
      after: null,
      limit: 2,
    })
    expect(newest?.events.length).toBeGreaterThan(0)
    const seen = [...(newest?.events ?? []).map((one) => one.n)]
    let earlier = newest?.earlier ?? null
    for (let pages = 0; earlier !== null && pages < 200; pages++) {
      const page = await tade.client.boxedWork(task, {
        record: newest?.record ?? null,
        before: earlier,
        after: null,
        limit: 2,
      })
      expect(page?.reset).toBe(false)
      expect(page?.events.length).toBeGreaterThan(0)
      seen.unshift(...(page?.events ?? []).map((one) => one.n))
      earlier = page?.earlier ?? null
    }
    expect(earlier).toBeNull()
    expect(seen.length).toBeGreaterThan(2)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    // The first page back starts where the newest left off: nothing between them skipped.
    const all = await tade.client.boxedWork(task, {
      record: newest?.record ?? null,
      before: null,
      after: -1,
      limit: 200,
    })
    expect(seen).toEqual(all?.events.map((one) => one.n).slice(0, seen.length))
    // And from a linked laptop, over `tade/1` (`read` naming the server's own place,
    // `work`): the same pages as the away view's own route answers, back to the start.
    expect(laptop.welcome?.caps.work).toBe(true)
    const read = async (query: string) => {
      const readed = await laptop.read('here', { name: 'work', task, n: null, query })
      expect(readed.refused).toBeNull()
      const body = JSON.parse(readed.body ?? '{}') as {
        events: { n: number }[]
        earlier: number | null
        record: string
        why: string | null
      }
      expect(body.why).toBeNull()
      return body
    }
    const top = await read('limit=2')
    expect(top.events.length).toBeGreaterThan(0)
    const over: number[] = top.events.map((one) => one.n)
    let older = top.earlier
    for (let pages = 0; older !== null && pages < 200; pages++) {
      const page = await read(`limit=2&record=${encodeURIComponent(top.record)}&before=${older}`)
      over.unshift(...page.events.map((one) => one.n))
      older = page.earlier
    }
    expect(older).toBeNull()
    expect(new Set(over).size).toBe(over.length)
    expect(over).toEqual(seen)
    expect(over).toEqual([...over].sort((a, b) => a - b))
    // A task whose agent is not in a box here reads its record here: none from a node.
    expect(
      await tade.client.boxedWork(`${PROJECT}/not-boxed`, {
        record: null,
        before: null,
        after: null,
        limit: 2,
      }),
    ).toBeNull()

    // A commit on its branch, in its checkout.
    const commitEnded = turnEnded()
    await tade.client.steerAgent(task, 'commit')
    await did('its commit', () =>
      answered('bash').some((one) => /committed:[0-9a-f]{40}/.test(one)),
    )
    await commitEnded
    const log = execFileSync('git', ['-C', workdir!, 'log', '--format=%s by %an', 'tade/boxed'], {
      encoding: 'utf8',
    })
    expect(log.split('\n')[0]).toBe('From the box by Pat Person')
    // And brought back to the project's repository, once its turn ended.
    const committed = answered('bash')
      .map((one) => /committed:([0-9a-f]{40})/.exec(one)?.[1])
      .find((one) => one !== undefined)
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
    expect(await tade.client.bringBack(task)).toBeNull()
    expect(branchHere()).toBe(committed)

    // A second task waits for the room the first holds.
    await tade.client.createTask({
      project: PROJECT,
      slug: 'next',
      intent: 'the next change',
      harness: 'durable',
      start: { after: [], prompt: 'hello next', touches: [] },
    })
    await tade.heart.queueTools().advance()
    expect(node.held().some((one) => one.task === `${PROJECT}/next`)).toBe(false)

    // It says it is finished: the room frees, and the next task is started in it.
    const finishEnded = turnEnded()
    const taskDone = masterEvent('task_done')
    await tade.client.steerAgent(task, 'finish')
    await did('its tade_done answered', () => answered('tade_done').length > 0)
    await taskDone
    await finishEnded
    expect((await tade.client.events({ types: ['task_done'], task })).length).toBeGreaterThan(0)
    await until('the next task in the room', async () => {
      await tade.heart.queueTools().advance()
      return node.held().some((one) => one.task === `${PROJECT}/next`)
    })

    // Its lane ends, as a terminal that hangs up ends one: its run ends here, and its box stays up,
    // keeping its work and its conversation. Its lane is the one launched out of its box's own
    // supervision folder on the node (the next task's has its own).
    const lanes = execFileSync(
      'pgrep',
      ['-f', `${supervisionFolder(nodeHome, box.box)}/run/durable/.*\\.launch\\.json`],
      { encoding: 'utf8' },
    )
      .trim()
      .split('\n')
      .filter((one) => one !== '')
    expect(lanes).toHaveLength(1)
    const runEnded = masterEvent('run_exited')
    const nodeRunEnded = nodeEvent('run_exited')
    process.kill(Number(lanes[0]), 'SIGHUP')
    await runEnded
    expect(tade.client.runs().some((run) => run.task === task)).toBe(false)
    // And ended on the node, by the supervisor there, before it is come back to under the same run:
    // words for the new one must not be swept up by the old one's end.
    await nodeRunEnded
    expect(await node.read(['run_exited'])).toEqual(
      expect.arrayContaining([expect.objectContaining({ task })]),
    )
    expect(node.held().some((one) => one.box === box.box)).toBe(true)

    // Come back to: in the box that keeps its work, its conversation where it left it.
    const before = model.requests.length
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
    const againEnded = turnEnded()
    await tade.client.steerAgent(task, 'call probe_echo {"words":"again"}')
    await did('the extension’s tool answered again', () =>
      answered('probe_echo').includes('probe heard again as agent'),
    )
    await againEnded
    // What it was told before it stopped is still in its conversation, and it works where it did.
    const again = JSON.stringify(model.requests.slice(before).findLast(fromBoxed)?.messages)
    expect(again).toContain('hello box')
    expect(again).toContain('probe heard from the box as agent')
  }, 240_000)
})
