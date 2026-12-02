import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import {
  type ConversationFormat,
  derivedHex,
  OneConversation,
  SharedConversation,
} from '@tade/harnesses-core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { mintOwner } from '@tade/web'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ORCHESTRATOR_RUN, Orchestrator } from '../../../orchestrator/src/orchestrator.ts'
import { ToolHost } from '../../../orchestrator/src/tool-host.ts'
import { call } from '../../../orchestrator/test/host-harness.ts'
import { FakeAdapter } from '../../../workbench/test/workers-harness.ts'
import type { App } from '../../src/app.ts'
import { ACT_WAITS_MS } from '../../src/wire/acts.ts'
import { until, type Wired, windowUnderTest } from './harness.ts'

// Two real Tades, linked, asking each other two hundred times while the
// connection between them is stalled and cut on purpose: each is a whole window
// over a home and a repository of its own, the vps's away view a real listener,
// their orchestrators one conversation under the one real turn lease, and every
// ask made through a real tool host while the mac's own turn holds that lease.
// What is held to it is what went wrong on 2 December: nothing hangs, nothing
// is done twice, nothing is called not done that was, and every answer is the
// answer to what was asked.

const ROUNDS = 5
/** Of each kind in one round: forty asks, so two hundred in all. */
const TELLS = 5
const NOTES = 18
const STEERS = 14
const PLANS = 1
const READS = 2

/** Longer than any one ask may ever take, whatever the machine is doing: past it, it hung. */
const HUNG_MS = ACT_WAITS_MS + 5_000

/** The connection between them: every byte through here, and what is done to it. */
interface Wire {
  readonly port: number
  /** Hold every byte until it is let go. */
  stall(ms: number): void
  /** Cut every connection there is, the live stream among them. */
  cut(): void
  readonly cuts: () => number
  /** Every nth answer to an act or an ask is thrown away once the vps has done it. */
  loseEvery(n: number): void
  close(): Promise<void>
}

function wireTo(port: number): Promise<Wire> {
  const open = new Set<Socket>()
  let until = 0
  let every = 0
  let seen = 0
  let lost = 0
  const later = (go: () => void) => {
    const wait = until - Date.now()
    if (wait <= 0) go()
    else setTimeout(go, wait)
  }
  const server: Server = createServer((near) => {
    const far = connect({ host: '127.0.0.1', port })
    let loses = false
    for (const one of [near, far]) {
      open.add(one)
      one.on('error', () => {})
      one.on('close', () => {
        open.delete(one)
        near.destroy()
        far.destroy()
      })
    }
    near.on('data', (bytes: Buffer) => {
      const head = bytes.subarray(0, 40).toString('latin1')
      if (/^POST \/api\/(acts|ask\/ask) /.test(head)) {
        seen += 1
        loses = every > 0 && seen % every === 0
      }
      later(() => far.write(bytes))
    })
    far.on('data', (bytes) => {
      // Done there, and the answer never arrives.
      if (loses) {
        lost += 1
        near.destroy()
        return
      }
      later(() => near.write(bytes))
    })
  })
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      done({
        port: typeof address === 'object' && address !== null ? address.port : 0,
        stall: (ms) => {
          until = Date.now() + ms
        },
        cut: () => {
          for (const one of open) one.destroy()
        },
        cuts: () => lost,
        loseEvery: (n) => {
          every = n
        },
        close: async () => {
          for (const one of open) one.destroy()
          await new Promise<void>((closed) => server.close(() => closed()))
        },
      })
    }),
  )
}

/** What nobody looks at is drawn seldom: the asking is what is measured here. */
const SELDOM = { frameMs: 1_000, checkLastFrame: false }

const TOY: ConversationFormat = {
  read(line) {
    const entry = JSON.parse(line) as Record<string, unknown>
    return {
      kind: 'entry',
      id: String(entry.id),
      parent: (entry.parent as string | null) ?? null,
      at: String(entry.at),
      message: true,
      opens: entry.role === 'user',
      side: false,
      text: line,
    }
  },
  localised: (text) => text,
  copied: (text, to) => JSON.stringify({ ...JSON.parse(text), id: to.id, parent: to.parent }),
  marker: ({ id, parent, text, at }) => JSON.stringify({ role: 'user', id, parent, at, text }),
  pointer: () => null,
  header: () => null,
  idFor: (seed) => derivedHex(seed).slice(0, 12),
}

/** One machine: its window, its orchestrator under the one lease, and its tools on a socket. */
interface Side {
  app: App
  orchestrator: Orchestrator
  adapter: FakeAdapter
  socket: string
  steered: { task: string; message: string }[]
}

describe('two Tades linked to each other', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close().catch(() => {})
  })

  /** Its orchestrator and its tools, over the window `app` — as `orchestrating.ts` puts them together. */
  async function thinks(wired: Wired, app: App): Promise<Side> {
    const adapter = new FakeAdapter()
    adapter.capabilities.mcp = true
    adapter.hasConversation = async () => true
    const runDir = tmp('tade-two-run-')
    const orchestrator = await Orchestrator.start({
      home: wired.home,
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
    })
    closing.push(() => orchestrator.stop())
    app.attachThinker({
      ask: (text) => orchestrator.askFor(text),
      tell: (text) => orchestrator.tell(text),
      onEvent: (listener) => orchestrator.onEvent(listener),
      askFrom: (text, arm, images, began) => orchestrator.askFrom(text, arm, images, began),
      arm: () => orchestrator.arm,
      busy: () => orchestrator.busy,
      unarmed: () => orchestrator.unarmed,
    })
    // One conversation across the two, over the link and the hub's real lease.
    const place = app.conversationPlace()
    const record = join(wired.home, 'record.jsonl')
    mkdirSync(wired.home, { recursive: true })
    const one = new OneConversation({
      shared: new SharedConversation({
        home: wired.home,
        me: place.me(),
        harness: 'toy',
        format: TOY,
        record,
        take: async (lines) => {
          if (lines.length > 0) appendFileSync(record, `${lines.join('\n')}\n`)
        },
      }),
      hub: () => place.hub(),
      reload: async () => {},
      say: (text) => place.say(text),
      warn: (text) => place.warn(text),
      took: (settled) => place.took(settled),
      now: () => place.now(),
      clock: (at) => place.clock(at),
      pause: () => new Promise((resolve) => setTimeout(resolve, 20)),
    })
    orchestrator.useTurns(one)
    place.use(one)
    const steered: { task: string; message: string }[] = []
    const client = new Proxy(wired.client, {
      get: (target, name) => {
        // An agent there is told, and what it was told is kept.
        if (name === 'steerAgent') {
          return async (task: string, message: string) => {
            steered.push({ task, message })
          }
        }
        const found = Reflect.get(target, name, target)
        return typeof found === 'function' ? found.bind(target) : found
      },
    })
    const socket = join(tmp('tade-two-tools-'), 'tools.sock')
    const tools = await ToolHost.listen({
      tade: client,
      path: socket,
      queue: app.queueTools() as never,
      remotes: app.remoteTools(),
      acts: { act: (req) => app.machineActs().act(req) },
    })
    closing.push(() => tools.close())
    app.machineActs().useRunner((method, params, arm) => tools.act(method, params, arm))
    return { app, orchestrator, adapter, socket, steered }
  }

  async function bothUp(): Promise<{ near: Side; far: Side; wire: Wire }> {
    const port = await new Promise<number>((done) => {
      const look = createServer().listen(0, '127.0.0.1', () => {
        const address = look.address()
        const free = typeof address === 'object' && address !== null ? address.port : 0
        look.close(() => done(free))
      })
    })
    // Paired before its window opens, so that window knows the mac from its first look.
    const session = await mintOwner(vps.home, { port, label: 'mac', from: '' }, Date.now())
    const there = await vps.start({
      ...SELDOM,
      config: ConfigSchema.parse({
        projects: { app: { root: vps.repo.root } },
        surfaces: { web: { enabled: true, port } },
      }),
    })
    const far = await thinks(vps, there)
    // Nothing it is sent may start a real agent.
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    const wire = await wireTo(port)
    closing.push(() => wire.close())
    const table = new Map<string, ScriptedRemote>([
      [
        'vps',
        {
          port: wire.port,
          pair: () => Promise.reject(new Error('paired already')),
          revoke: async () => {},
        },
      ],
    ])
    const here = await mac.start({
      ...SELDOM,
      config: ConfigSchema.parse({
        projects: { app: { root: mac.repo.root } },
        remotes: {
          vps: {
            ssh: 'vps',
            tade: 'tade',
            device: session.device,
            session: session.cookie,
            csrf: session.csrf,
            host: session.host,
          },
        },
      }),
      remoteLinks: { ssh: (options) => makeScriptedLink({ ...options, remotes: table }) },
    })
    const near = await thinks(mac, here)
    await mac.client.log.append({ type: 'said', detail: { text: 'do all of it on the vps' } })
    await until(
      'the vps linked',
      () =>
        here
          .remoteTools()
          .status('vps')
          .then(
            (said) => said.includes('"link": "live"'),
            () => false,
          ),
      30_000,
    )
    return { near, far, wire }
  }

  /** One of the mac's orchestrator's own calls, timed: no ask may hang, stalled wire or not. */
  async function ask(side: Side, method: string, params: Record<string, unknown>): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const hung = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${method} hung`)), HUNG_MS)
    })
    const answer = await Promise.race([call(side.socket, method, params), hung]).finally(() =>
      clearTimeout(timer),
    )
    if (answer.error) throw new Error(answer.error.message)
    return String(answer.result)
  }

  const act = (side: Side, method: string, params: Record<string, unknown>) =>
    ask(side, 'remote/act', {
      machine: 'vps',
      asked: 'do all of it on the vps',
      key: 'the same for every call',
      method,
      params,
    })

  it('answers two hundred asks over a stalled and cut connection: none hung, none doubled, none wrong', {
    timeout: 120_000,
  }, async () => {
    const { near, far, wire } = await bothUp()
    // The vps's orchestrator answers each turn with what it was asked.
    const turnsThere: string[] = []
    const prompt = far.adapter.prompt.bind(far.adapter)
    far.adapter.prompt = async (run, message, images, opts) => {
      await prompt(run, message, images, opts)
      const said = /passes this on \(message [0-9a-f]+\):\n\n(tell \d+)/.exec(message)?.[1]
      if (said !== undefined) turnsThere.push(said)
      setTimeout(() => {
        if (said !== undefined) {
          far.adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text: `answer to ${said}.` })
        }
        far.adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
      }, 5)
    }
    // The mac's holds its turn, and the lease with it, until a round is over;
    // a turn of Tade's own telling it something is over at once.
    const told: string[] = []
    const promptHere = near.adapter.prompt.bind(near.adapter)
    near.adapter.prompt = async (run, message, images, opts) => {
      await promptHere(run, message, images, opts)
      if (message.includes('answered what you passed on')) told.push(message)
      if (!message.includes('round ')) {
        setTimeout(() => near.adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' }), 5)
      }
    }

    wire.loseEvery(7)
    let n = 0
    for (let round = 0; round < ROUNDS; round++) {
      // A person's turn at the mac: the lease is the mac's for the whole round.
      await near.orchestrator.ask(`round ${round}`)
      if (round % 2 === 0) wire.stall(400)
      if (round === 1 || round === 3) wire.cut()
      const asks: Promise<unknown>[] = []
      const each = (count: number, make: (id: number) => Promise<unknown>) => {
        for (let at = 0; at < count; at++) asks.push(make(n++))
      }
      each(TELLS, async (id) => {
        const said = await ask(near, 'remote/tell', {
          machine: 'vps',
          said: `tell ${id}`,
          asked: 'do all of it on the vps',
        })
        expect(said).toContain('Passed on to the orchestrator on vps')
      })
      each(NOTES, async (id) => {
        expect(await act(near, 'memory/remember', { text: `note number ${id}.` })).not.toBe('')
      })
      each(STEERS, (id) =>
        act(near, 'worker/steer', { task: 'app/refunds', message: `steer ${id}.` }),
      )
      each(PLANS, async (id) => {
        const said = await act(near, 'queue/plan', {
          project: 'app',
          goal: `plan ${id}`,
          agents: [{ name: `planned-${id}`, prompt: `do ${id}`, why: 'asked', touches: [] }],
        })
        // Its queue is paused, and the answer says so.
        expect(said).toContain('paused')
      })
      each(READS, async () => {
        expect(await act(near, 'queue/list', {})).toMatch(/Nothing is queued|planned-/)
      })
      await Promise.all(asks)
      // The round's turn ends, and everything told to the vps may begin there.
      near.adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    }
    wire.loseEvery(0)
    expect(n).toBe(ROUNDS * (TELLS + NOTES + STEERS + PLANS + READS))
    expect(wire.cuts()).toBeGreaterThan(5)

    // Every tell was one turn there, and its answer came back as a message, once, its own.
    const tells = ROUNDS * TELLS
    await until(
      () => `every answer told: ${told.length} of ${tells}, ${turnsThere.length} turns there`,
      () => told.length >= tells,
      60_000,
    )
    expect(new Set(turnsThere).size).toBe(tells)
    expect(turnsThere).toHaveLength(tells)
    expect(told).toHaveLength(tells)
    for (const message of told) {
      const asked = /passed on \("(tell \d+)"\)/.exec(message)?.[1]
      expect(message.trimEnd().endsWith(`answer to ${asked}.`), message).toBe(true)
    }
    // Every act was done there once.
    const notes = readFileSync(join(vps.home, 'memory.jsonl'), 'utf8')
      .split('\n')
      .flatMap((line) => /"text":"(note number \d+\.)"/.exec(line)?.[1] ?? [])
    expect(notes).toHaveLength(ROUNDS * NOTES)
    expect(new Set(notes).size).toBe(ROUNDS * NOTES)
    expect(far.steered).toHaveLength(ROUNDS * STEERS)
    expect(new Set(far.steered.map((one) => one.message)).size).toBe(ROUNDS * STEERS)
    const made = await vps.client.events({ types: ['task_created'] })
    expect(made.filter((one) => one.task?.startsWith('app/planned-'))).toHaveLength(ROUNDS * PLANS)
    // And the mac draws what the vps has now, within a few seconds of the last of it.
    await until(
      'the planned work on the vps’s row here',
      async () => {
        const status = await near.app.remoteTools().status('vps')
        return Array.from({ length: ROUNDS * PLANS }).every(
          () =>
            made.filter((one) => one.task !== null && status.includes(String(one.task))).length >=
            ROUNDS,
        )
      },
      10_000,
    )
    await rm(join(mac.home, 'record.jsonl'), { force: true })
  })
})
