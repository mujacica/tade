import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import {
  type ConversationFormat,
  conversationCopies,
  derivedHex,
  OneConversation,
  SharedConversation,
} from '@tade/harnesses-core'
import { makeScriptedLink, type ScriptedRemote } from '@tade/remotes-scripted'
import { mintOwner } from '@tade/web'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ORCHESTRATOR_RUN, Orchestrator } from '../../../orchestrator/src/orchestrator.ts'
import { ToolHost } from '../../../orchestrator/src/tool-host.ts'
import { FakeAdapter } from '../../../workbench/test/workers-harness.ts'
import type { App, AppOptions } from '../../src/app.ts'
import type { Heart } from '../../src/heart.ts'
import { thinkerOffers } from '../../src/panels/menu/state.ts'
import type { Entry } from '../../src/transcript.ts'
import { until, type Wired } from './harness.ts'

// Two real Tades, the hub owning the conversation: a window, a home and a
// repository each, the hub's away view a real listener and the mac linked to it
// through a wire that can be cut, held and made to lose answers. The model is
// the one part that is not real: it is told what it is told, and answers.

/** The connection between them: every byte through here, and what is done to it. */
export interface Cable {
  readonly port: number
  /** Nothing gets through, and nothing new connects, until it is joined again. */
  cut(): void
  join(): void
  /** Hold every byte for a while. */
  stall(ms: number): void
  /** The next answers to words said are thrown away, once the hub has them. */
  loseNext(n: number): void
  readonly lost: () => number
  close(): Promise<void>
}

export function cableTo(port: () => number): Promise<Cable> {
  const open = new Set<Socket>()
  let down = false
  let held = 0
  let losing = 0
  let lost = 0
  const later = (go: () => void) => {
    const wait = held - Date.now()
    if (wait <= 0) go()
    else setTimeout(go, wait)
  }
  const server: Server = createServer((near) => {
    near.on('error', () => {})
    if (down) return void near.destroy()
    const far = connect({ host: '127.0.0.1', port: port() })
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
      if (/^POST \/api\/hub\/words /.test(bytes.subarray(0, 40).toString('latin1')) && losing > 0) {
        losing -= 1
        loses = true
      }
      later(() => far.write(bytes))
    })
    far.on('data', (bytes) => {
      // Taken there, and the answer never arrives.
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
      const at = server.address()
      done({
        port: typeof at === 'object' && at !== null ? at.port : 0,
        cut: () => {
          down = true
          for (const one of open) one.destroy()
        },
        join: () => {
          down = false
        },
        stall: (ms) => {
          held = Date.now() + ms
        },
        loseNext: (n) => {
          losing = n
        },
        lost: () => lost,
        close: async () => {
          for (const one of open) one.destroy()
          await new Promise<void>((closed) => server.close(() => closed()))
        },
      })
    }),
  )
}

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

let made = 0

/** One machine's orchestrator: what it was told, and how it answers. */
export class Brain {
  readonly wired: Wired
  readonly name: string
  /**
   * Its record, in the home it was made in: an answer that comes after its test
   * ended is never written into the next test's home.
   */
  readonly record: string
  private readonly home: string
  /** Every message it was given, across its starts. */
  readonly prompts: string[] = []
  /** The pictures each came with. */
  readonly pictures: number[] = []
  /** Answer, or begin to and never end. */
  hangs = false
  /** How often its turn was stopped. */
  aborted = 0
  adapter: FakeAdapter | null = null
  orchestrator: Orchestrator | null = null
  one: OneConversation | null = null
  private last: string | null = null

  constructor(wired: Wired, name: string) {
    this.wired = wired
    this.name = name
    this.home = wired.home
    this.record = join(this.home, 'record.jsonl')
  }

  /** The person's words it was given, in order, each as often as it was. */
  said(): string[] {
    return this.prompts.flatMap((one) => {
      const at = `\n${one}`.indexOf('\nWhat they said:\n')
      return at < 0 ? [] : [one.slice(at + 'What they said:\n'.length).split('\n')[0] ?? '']
    })
  }

  /** Entries in its record. */
  entries(): { id: string; text: string; role: string }[] {
    if (!existsSync(this.record)) return []
    return readFileSync(this.record, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line))
  }

  /** The branch of its record the model reads: from its newest entry back. */
  branch(): { id: string; text: string; role: string }[] {
    const all = this.entries() as {
      id: string
      parent: string | null
      text: string
      role: string
    }[]
    const byId = new Map(all.map((one) => [one.id, one]))
    const out: (typeof all)[number][] = []
    for (let one = all.at(-1); one; one = one.parent ? byId.get(one.parent) : undefined)
      out.unshift(one)
    return out
  }

  write(role: 'user' | 'assistant', text: string): void {
    mkdirSync(this.home, { recursive: true })
    const all = this.last ?? this.entries().at(-1)?.id ?? null
    const id = derivedHex(`${this.name}-${made++}-${text}`).slice(0, 12)
    appendFileSync(
      this.record,
      `${JSON.stringify({ id, parent: all, role, text, at: new Date().toISOString() })}\n`,
    )
    this.last = id
  }

  async start(app: App, opts: { shared?: boolean } = {}): Promise<void> {
    const adapter = new FakeAdapter()
    adapter.capabilities.mcp = true
    adapter.hasConversation = async () => true
    const runDir = tmp('tade-owner-run-')
    const orchestrator = await Orchestrator.start({
      home: this.wired.home,
      socket: '/nowhere.sock',
      runDir,
      cwd: runDir,
      config: ConfigSchema.parse({}),
      adapter,
    })
    adapter.prompt = async (_run, message, images) => {
      this.prompts.push(message)
      this.pictures.push(Array.isArray(images) ? images.length : 0)
      this.last = this.entries().at(-1)?.id ?? null
      this.write('user', message)
      const words = message.trimEnd().split('\n').at(-1) ?? ''
      if (this.hangs) {
        setTimeout(
          () => adapter.emit(ORCHESTRATOR_RUN, { type: 'message_delta', text: `half of ${words}` }),
          5,
        )
        return
      }
      setTimeout(() => {
        const text = `ANSWER to ${words}`
        this.write('assistant', text)
        adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text })
        adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
      }, 15)
    }
    adapter.abort = async () => {
      this.aborted += 1
      adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
    }
    await this.wired.client.log.append({ type: 'orchestrator_told', task: null, detail: {} })
    this.adapter = adapter
    this.orchestrator = orchestrator
    app.attachThinker({
      ask: (text) => orchestrator.askFor(text),
      tell: (text) => orchestrator.tell(text),
      onEvent: (listener) => orchestrator.onEvent(listener),
      askFrom: (text, arm, images, began, as) => orchestrator.askFrom(text, arm, images, began, as),
      arm: () => orchestrator.arm,
      busy: () => orchestrator.busy,
      unarmed: () => orchestrator.unarmed,
      interrupt: () => orchestrator.interrupt(),
      offers: thinkerOffers('fake', orchestrator.capabilities),
    })
    const place = app.conversationPlace()
    if (opts.shared !== false) {
      const shared = new SharedConversation({
        home: this.wired.home,
        me: place.me(),
        harness: 'toy',
        format: TOY,
        record: this.record,
        take: async (lines) => {
          if (lines.length > 0) appendFileSync(this.record, `${lines.join('\n')}\n`)
        },
        ...(place.records ? { records: place.records } : {}),
      })
      // The copies it already keeps, as `one-conversation.ts` reads them.
      await shared.known(await conversationCopies(this.wired.home))
      const one = new OneConversation({
        shared,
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
      this.one = one
    } else place.use(null)
    place.ownUp?.()
  }

  async stop(): Promise<void> {
    const was = this.orchestrator
    this.orchestrator = null
    was?.useTurns(null)
    await was?.stop()
  }
}

/** What nobody looks at is drawn seldom. */
const SELDOM = { frameMs: 1_000, checkLastFrame: false }

export function heartOf(app: App): Heart {
  return (app as unknown as { heart: Heart }).heart
}

/** One entry's words, as a person reads them off the screen. */
function wordsOf(entry: Entry): string {
  return 'text' in entry ? entry.text : ''
}

export class Pair {
  readonly mac: Wired
  readonly vps: Wired
  readonly hub: Brain
  /** The mac's own orchestrator, where it has one. */
  readonly own: Brain
  private readonly closing: (() => Promise<unknown>)[]
  cable!: Cable
  port = 0
  private session!: Awaited<ReturnType<typeof mintOwner>>
  macApp: App | null = null
  vpsApp: App | null = null
  /** How often the mac started an orchestrator of its own. */
  ownStarts = 0
  private macConfig: Record<string, unknown> = {}
  /** The door of the mac's own away view, where a test opens its page. */
  macPort: number | null = null
  /** What the mac's window is started with besides. */
  macMore: Partial<AppOptions> = {}

  constructor(mac: Wired, vps: Wired, closing: (() => Promise<unknown>)[]) {
    this.mac = mac
    this.vps = vps
    this.closing = closing
    this.hub = new Brain(vps, 'vps')
    this.own = new Brain(mac, 'mac')
  }

  async wire(): Promise<void> {
    this.port = await new Promise<number>((done) => {
      const look = createServer().listen(0, '127.0.0.1', () => {
        const at = look.address()
        const free = typeof at === 'object' && at !== null ? at.port : 0
        look.close(() => done(free))
      })
    })
    this.session = await mintOwner(
      this.vps.home,
      { port: this.port, label: 'mac', from: '' },
      Date.now(),
    )
    this.cable = await cableTo(() => this.port)
    this.closing.push(() => this.cable.close())
  }

  /** The hub's Tade, and its orchestrator. */
  async hubUp(opts: { thinks?: boolean; talking?: boolean } = {}): Promise<App> {
    this.vps.newTerminal()
    const app = await this.vps.start({
      ...SELDOM,
      config: ConfigSchema.parse({
        projects: { app: { root: this.vps.repo.root } },
        surfaces: {
          web: { enabled: true, port: this.port, orchestrator: opts.talking !== false },
        },
      }),
    })
    this.vpsApp = app
    if (opts.thinks !== false) await this.hub.start(app)
    return app
  }

  async tools(which: 'mac' | 'vps'): Promise<string> {
    const wired = which === 'mac' ? this.mac : this.vps
    const app = (which === 'mac' ? this.macApp : this.vpsApp) as App
    const socket = join(tmp('tade-owner-tools-'), 'tools.sock')
    const tools = await ToolHost.listen({
      tade: wired.client,
      path: socket,
      queue: app.queueTools() as never,
      config: app.configTools() as never,
      remotes: app.remoteTools(),
      acts: { act: (req) => app.machineActs().act(req) },
      status: async () => ({ looked: 'here' }) as never,
    })
    this.closing.push(() => tools.close())
    app.machineActs().useRunner((method, params, arm) => tools.act(method, params, arm))
    return socket
  }

  /**
   * The hub killed: what is on its disk this moment is all the next one gets,
   * whatever closing it would have written.
   */
  async hubKilled(): Promise<void> {
    const kept = ['hub-inbox.jsonl', 'record.jsonl', 'web-acts.jsonl'].map((name) => {
      const at = join(this.vps.home, name)
      const to = join(tmp('tade-killed-'), name)
      if (existsSync(at)) copyFileSync(at, to)
      return { at, to }
    })
    const app = this.vpsApp
    this.vpsApp = null
    await app?.stop()
    await this.hub.stop()
    for (const { at, to } of kept) {
      rmSync(at, { force: true })
      if (existsSync(to)) copyFileSync(to, at)
    }
  }

  /** The mac's Tade. `on`: the hub owns the conversation. */
  async macUp(on: boolean, more: Record<string, unknown> = {}): Promise<App> {
    const table = new Map<string, ScriptedRemote>([
      [
        'vps',
        {
          port: this.cable.port,
          pair: () => Promise.reject(new Error('paired already')),
          revoke: async () => {},
        },
      ],
    ])
    this.macConfig = {
      projects: { app: { root: this.mac.repo.root } },
      remotes: {
        vps: {
          ssh: 'vps',
          tade: 'tade',
          device: this.session.device,
          session: this.session.cookie,
          csrf: this.session.csrf,
          host: this.session.host,
        },
      },
      machine: { name: 'mac', ...(on ? { orchestrator: 'hub' } : {}), ...more },
      ...(this.macPort === null
        ? {}
        : { surfaces: { web: { enabled: true, port: this.macPort, orchestrator: true } } }),
    }
    this.mac.newTerminal()
    const app = await this.mac.start({
      ...SELDOM,
      ...this.macMore,
      config: ConfigSchema.parse(this.macConfig),
      remoteLinks: { ssh: (options) => makeScriptedLink({ ...options, remotes: table }) },
      restartThinker: () => this.macThinks(true),
    })
    this.macApp = app
    await this.macThinks(false)
    return app
  }

  /** Who answers on the mac, settled as `orchestrating.ts` settles it. */
  private async macThinks(again: boolean): Promise<void> {
    const app = this.macApp as App
    const place = app.conversationPlace()
    if (again) {
      place.use('starting')
      await this.own.stop()
    }
    if ((await place.owner?.()) ?? null) return
    this.ownStarts += 1
    await this.own.start(app)
  }

  /** The switch, turned while the mac's Tade is open. */
  turn(on: boolean, more: Record<string, unknown> = {}): void {
    const machine = { name: 'mac', ...(on ? { orchestrator: 'hub' } : {}), ...more }
    this.macConfig = { ...this.macConfig, machine }
    const heart = heartOf(this.macApp as App)
    heart.settings.use(ConfigSchema.parse(this.macConfig))
  }

  async macClosed(): Promise<void> {
    const app = this.macApp
    this.macApp = null
    await app?.stop()
    await this.own.stop()
  }

  /** Typed on the mac's line, and sent. */
  say(text: string, files: readonly string[] = []): void {
    const heart = heartOf(this.macApp as App)
    heart.wire.put({ ...heart.wire.state, attached: [...files] })
    heart.orchestrator.say(text)
  }

  async linked(): Promise<void> {
    await until(
      'the hub linked',
      () => heartOf(this.macApp as App).remotes.reachFor('vps')?.live === true,
      30_000,
    )
  }

  drawn(which: 'mac' | 'vps' = 'mac'): { kind: string; text: string; entry: Entry }[] {
    const app = (which === 'mac' ? this.macApp : this.vpsApp) as App
    return heartOf(app).state.transcript.entries.map((entry) => ({
      kind: entry.kind,
      text: wordsOf(entry),
      entry,
    }))
  }

  /** The person's own lines the mac draws, in order. */
  yours(): string[] {
    return this.drawn().flatMap((one) => (one.kind === 'you' ? [one.text] : []))
  }

  async answered(...words: readonly string[]): Promise<void> {
    await until(
      () =>
        `answers drawn on the mac to ${words.join(', ')}; drawn: ${this.drawn()
          .map((one) => `${one.kind}: ${one.text.slice(0, 120)}`)
          .join(' | ')}; the hub was given: ${JSON.stringify(this.hub.said())}`,
      () =>
        words.every((one) =>
          this.drawn().some((line) => line.kind === 'said' && line.text === `ANSWER to ${one}`),
        ),
      60_000,
    )
  }
}

/** The longest the one thread both Tades run on was held, while `what` ran. */
export async function longestHold(what: () => Promise<void>): Promise<number> {
  let longest = 0
  let last = performance.now()
  const timer = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
  }, 5)
  try {
    await what()
  } finally {
    clearInterval(timer)
  }
  return Math.max(longest, performance.now() - last)
}
