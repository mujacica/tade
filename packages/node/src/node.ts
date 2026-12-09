import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { join, resolve } from 'node:path'
import type { EventInput, TadeEvent } from '@tade/core'
import { CHAIN_START, type Epoch, isEpoch } from '@tade/core/feeds'
import {
  allowFor,
  type BoxRoute,
  type BudgetLimits,
  boxEnv,
  EgressProxy,
  RELAY_PORT,
  type Route,
  routesFor,
} from '@tade/egress'
import type { PermissionDecision, RunId } from '@tade/harnesses-core'
import { DEFAULT_INDEX, FeedServer, type Given, Journal, openIndex } from '@tade/journal'
import type { JournalIndex } from '@tade/journal-index-core'
import type { NodeTerminal } from '@tade/protocol/client'
import type { BoxHeld } from '@tade/protocol/node'
import type { Sandbox, SandboxLimits, SandboxProvider } from '@tade/sandboxes-core'
import { ask } from '@tade/server/socket'
import { type BoxedHarness, boxedHarness } from './harnesses.ts'
import { BoxLane } from './lanes.ts'
import { openProvider } from './providers.ts'
import { canSupervise, Supervision, supervisionFolder } from './supervised.ts'

// The node agent (design §6.2, §13.2): what runs on a machine that runs
// agents, beside — never inside — the boxes it makes.
//
// - **Boxes**, through a `SandboxProvider` named in the registry.
// - **Each box's one way out**, an egress socket of its own that the node's
//   proxy listens on, and the relay inside the box that harnesses reach it by
//   (`@tade/egress`). The credentials stay here: a box's environment holds a
//   base URL and a placeholder.
// - **Its own journal**, segmented like the master's, where the proxy's
//   `usage` and `egress_refused` lines go, and which the budget is a fold over.
//   It is pushed to the master as a feed (`FeedServer.give` → the master's
//   `take`), so the node is the one writer of its own lines and the master
//   holds a copy, never a second truth.
//
// - **Its agents' lanes**: a harness on a terminal in its box (`launch`,
//   `harnesses.ts`), kept with what it showed and carried to whoever opens it
//   (`attach`).
//
// What a node is told to do — start this box, launch that agent, stop it —
// comes from the master over `tade/1` (`link.ts`, `@tade/protocol/node`).

export interface NodeOptions {
  /** The node's own folder: its journal, its boxes, its egress sockets. */
  home: string
  /** The node's name, as the master knows it: `node:<name>` is its actor. */
  name: string
  /** A provider by its registry name, or one a test makes. */
  provider: string | ((root: string) => SandboxProvider)
  /** A credential by name, read at the moment a call needs it. */
  secret: (name: string) => string | undefined
  /** The master's socket, where this node's journal goes. None: it is kept here only. */
  master?: string
  limits?: BudgetLimits
  routes?: Readonly<Record<string, Route>>
  /** A journal index a test hands in; the node's SQLite one otherwise. */
  makeIndex?: () => JournalIndex
  /** Where a box's relay listens inside it. */
  relayPort?: number
  /** Where the node says what went wrong that it could not write down. */
  trouble?: (message: string) => void
  /** How each harness runs in a box, by name; `BOXED_HARNESSES` unless a test hands in its own. */
  harnesses?: Readonly<Record<string, BoxedHarness>>
  /** For tests of the egress proxy: how a tunnel's name resolves and what counts as public. */
  tunnels?: Pick<ConstructorParameters<typeof EgressProxy>[0], 'lookup' | 'reachable' | 'connect'>
}

/**
 * What the master answers a batch of this node's journal with, whichever way
 * it went — its socket on this machine, or `tade/1`'s `give`: the part a node
 * acts on.
 */
export type FeedAnswer =
  | { took: number; held: { seq: number; h: string } }
  | { refused: string; want: { seq: number; h: string } | null }

export interface BoxStart {
  /** The box's id, as the provider names it. */
  id: string
  task: string
  /** Whose the task is: the budget's person. Null for the owner. */
  person: string | null
  /** The harness in the box, as its usage is filed. */
  harness: string
  /** How its model calls leave: a key route through the proxy, or a subscription tunnel. */
  route: BoxRoute
  /** Forges it pushes to, as `https://<host>/` → the proxy's git route. */
  git?: Readonly<Record<string, string>>
  limits?: SandboxLimits
  /** Anything else the harness needs, which may never be a key (`checkSpec`). */
  env?: Readonly<Record<string, string>>
  /** Whether its agent's tool calls are held for a person (`policy`); `bypass` unless said. */
  approvals?: 'bypass' | 'policy'
}

/** Who this node is, and which life of its journal: minted once, kept in `node.json`. */
interface NodeFile {
  name: string
  epoch: Epoch
}

/**
 * The relay a box runs. Its types are stripped here and it is written as
 * plain JavaScript, because the `node` a box finds first may be the
 * machine's own and older than the type stripping this repository runs on.
 */
const RELAY = createRequire(import.meta.url).resolve('@tade/egress/relay')

/**
 * Tade's own code, which a boxed agent's hooks, status line and tool server
 * run from (`harnesses-claude`'s `hook.mjs`, pi's extension): shared with every
 * box read-only, at the same path, so the line its adapter writes runs there
 * as it does here. It is the program — the checkout it runs from, or the
 * package it was installed as — and holds nothing of anybody's but Tade's.
 */
export const TADE_CODE = resolve(import.meta.dirname, '../../..')

export class NodeAgent {
  readonly name: string
  readonly provider: SandboxProvider
  readonly proxy: EgressProxy
  private readonly opts: NodeOptions
  private readonly journal: Journal
  private readonly index: JournalIndex
  private readonly feed: FeedServer
  private readonly epoch: Epoch
  private readonly boxes = new Map<
    string,
    { box: Sandbox; socket: string; start: BoxStart; port: number; supervision: Supervision }
  >()
  /** Every agent's lane, by its name: `<task>/agent`. */
  private readonly lanes = new Map<string, BoxLane>()
  /** The run supervised on each lane, by the lane's name. */
  private readonly runs = new Map<string, RunId>()
  /** Where the master's copy of this journal ends, as it last said. */
  private cursor = { after: 0, h: CHAIN_START }

  private constructor(
    opts: NodeOptions,
    parts: { provider: SandboxProvider; journal: Journal; index: JournalIndex; epoch: Epoch },
  ) {
    this.opts = opts
    this.name = opts.name
    this.provider = parts.provider
    this.journal = parts.journal
    this.index = parts.index
    this.epoch = parts.epoch
    this.feed = new FeedServer(parts.journal)
    this.proxy = new EgressProxy({
      routes: opts.routes,
      secret: opts.secret,
      record: (line) => this.write(line),
      events: () => this.journal.read({ types: ['usage'] }),
      limits: opts.limits,
      ...opts.tunnels,
    })
  }

  static async open(opts: NodeOptions): Promise<NodeAgent> {
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(opts.name)) {
      throw new Error(
        `a node may be called lower case letters, digits and dashes, not "${opts.name}"`,
      )
    }
    await mkdir(opts.home, { recursive: true, mode: 0o700 })
    await mkdir(join(opts.home, 'egress'), { recursive: true, mode: 0o700 })
    const file = await ensureNodeFile(opts.home, opts.name)
    const index =
      opts.makeIndex?.() ?? openIndex(DEFAULT_INDEX, { path: join(opts.home, 'journal.db') })
    let journal: Journal
    try {
      journal = await Journal.open({
        dir: join(opts.home, 'journal'),
        index,
        trouble: opts.trouble,
      })
    } catch (cause) {
      index.close()
      throw cause
    }
    const root = join(opts.home, 'boxes')
    const provider =
      typeof opts.provider === 'string'
        ? openProvider(opts.provider, { root })
        : opts.provider(root)
    return new NodeAgent(opts, { provider, journal, index, epoch: file.epoch })
  }

  /**
   * A line in the node's journal, never awaited by what caused it. One the
   * journal will not take is said where somebody reads the node's trouble.
   */
  private write(line: EventInput): void {
    this.journal.append(line).catch((cause: Error) => {
      ;(this.opts.trouble ?? ((m) => process.stderr.write(`${m}\n`)))(
        `the node's journal would not take a ${line.type} line: ${cause.message}`,
      )
    })
  }

  /** A box made, its way out opened and its relay listening, or nothing at all. */
  async start(spec: BoxStart): Promise<Sandbox> {
    if (this.boxes.has(spec.id)) throw new Error(`there is already a box called ${spec.id}`)
    // Before anything is made: a harness that cannot take this route never gets a box.
    const harness = boxedHarness(spec.harness, spec.route.kind, this.opts.harnesses)
    canSupervise(this.opts.home, spec.id)
    // A folder of its own per box: a provider may bind the folder rather than
    // the socket (gVisor does), and a box must never see another's way out.
    const folder = join(this.opts.home, 'egress', spec.id)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const socket = join(folder, 'egress.sock')
    const port = this.opts.relayPort ?? RELAY_PORT
    await this.proxy.open({
      socket,
      task: spec.task,
      person: spec.person,
      harness: spec.harness,
      routes: routesFor(spec.route, Object.values(spec.git ?? {})),
      allow: allowFor(spec.route),
    })
    let box: Sandbox | null = null
    let supervision: Supervision | null = null
    try {
      // Before the box, which is shown its folder as it is made.
      supervision = await Supervision.open({
        home: this.opts.home,
        box: spec.id,
        task: spec.task,
        route: spec.route,
        harness,
        approvals: spec.approvals ?? 'bypass',
        base: `http://127.0.0.1:${port}`,
        journal: this.journal,
        onWarning: (message) => this.say(`${spec.task}: ${message}`),
      })
      box = await this.provider.create({
        id: spec.id,
        task: spec.task,
        env: {
          ...spec.env,
          ...harness.env(spec.route),
          ...boxEnv({ route: spec.route, git: spec.git, port }),
        },
        egress: { socket },
        limits: spec.limits,
        // Its supervision, carried in (`supervised.ts`), and the code its hooks run.
        shared: [{ path: supervision.folder, writable: true }, { path: TADE_CODE }],
      })
      await this.relay(box, port)
      this.boxes.set(spec.id, { box, socket, start: spec, port, supervision })
      return box
    } catch (cause) {
      // Whatever was begun is taken down; what failed is the error, and a
      // cleanup that failed too is said in it.
      const left: string[] = []
      if (box) await box.destroy().catch((err: Error) => left.push(`the box: ${err.message}`))
      await supervision?.close().catch((err: Error) => left.push(`its supervision: ${err.message}`))
      await this.proxy.close(socket).catch((err: Error) => left.push(`its way out: ${err.message}`))
      await rm(folder, { recursive: true, force: true }).catch((err: Error) =>
        left.push(`its egress folder: ${err.message}`),
      )
      if (left.length > 0)
        (cause as Error).message += ` (and could not take down ${left.join('; ')})`
      throw cause
    }
  }

  /** The relay put in the box and started, and waited for until it listens. */
  private async relay(box: Sandbox, port: number): Promise<void> {
    if (!box.info.egress) throw new Error(`${box.info.id} has no egress socket inside it`)
    const at = `${box.info.user.home}/.tade-relay.mjs`
    await box.write(at, stripTypeScriptTypes(await readFile(RELAY, 'utf8')), 0o644)
    const started = await box.exec(
      ['sh', '-c', `nohup node "$0" "$1" "$2" >"$0.log" 2>&1 &`, at, box.info.egress, String(port)],
      { timeoutMs: 10_000 },
    )
    if (started.code !== 0)
      throw new Error(`the relay in ${box.info.id} did not start: ${started.stderr.trim()}`)
    const listening = await box.exec(
      [
        'node',
        '-e',
        `const net=require('node:net');const t=Date.now();(function go(){const s=net.connect(${port},'127.0.0.1');s.on('connect',()=>{s.end();process.exit(0)});s.on('error',()=>{if(Date.now()-t>8000)process.exit(1);setTimeout(go,50)})})()`,
      ],
      { timeoutMs: 15_000 },
    )
    if (listening.code !== 0) {
      const log = await box.read(`${at}.log`).then(
        (bytes) => new TextDecoder().decode(bytes).trim(),
        (err: Error) => `its log could not be read: ${err.message}`,
      )
      throw new Error(`the relay in ${box.info.id} never listened on ${port}: ${log}`)
    }
  }

  /**
   * An agent's harness started on a terminal of its own in its box, as the
   * lane `lane`: supervised from before its first word (`Supervision.launch`),
   * on the line its own adapter writes, its opening instruction said once, at
   * this launch.
   */
  async launch(opts: {
    box: string
    lane: string
    prompt?: string
    model?: string
    cols: number
    rows: number
  }): Promise<BoxLane> {
    const held = this.boxes.get(opts.box)
    if (!held) throw new Error(`there is no box called ${opts.box} on this node`)
    const was = this.lanes.get(opts.lane)
    if (was?.alive) throw new Error(`${opts.lane} is already running`)
    const cwd = held.box.info.workdir
    const { run, launch } = await held.supervision.launch({
      cwd,
      ...(opts.prompt ? { prompt: opts.prompt } : {}),
      ...(opts.model ? { model: opts.model } : {}),
    })
    let terminal: ReturnType<Sandbox['terminal']>
    try {
      terminal = held.box.terminal([launch.command, ...launch.args, ...(launch.opening ?? [])], {
        cols: opts.cols,
        rows: opts.rows,
        cwd,
        env: launch.env,
      })
    } catch (cause) {
      // Its run is let go of; one that would not be is said in the error, never in its place.
      await held.supervision.gone(run, null).catch((left: Error) => {
        ;(cause as Error).message += ` (and its run could not be let go of: ${left.message})`
      })
      throw cause
    }
    held.supervision.placedOn(run, terminal)
    // An agent in a lane cannot say it ended — its channel ends with it — so
    // the lane's end is said for it, as the workbench says a host lane's.
    terminal.onExit((code) => {
      held.supervision
        .gone(run, code)
        .catch((cause: Error) =>
          this.say(`${opts.lane}: its end could not be written down: ${cause.message}`),
        )
    })
    const lane = new BoxLane(opts.lane, opts.box, terminal)
    this.lanes.set(opts.lane, lane)
    this.runs.set(opts.lane, run)
    return lane
  }

  /**
   * A tool call its agent's gate is holding, answered — by a person, on the
   * master, which asked over `tade/1`. Throws where the lane has no run, or
   * the call is not held (answered already, or never asked).
   */
  async decide(lane: string, request: string, decision: PermissionDecision): Promise<void> {
    const found = this.lanes.get(lane)
    const run = this.runs.get(lane)
    const held = found ? this.boxes.get(found.box) : undefined
    if (!found || !run || !held) throw new Error(`there is no lane ${lane} on this node`)
    await held.supervision.decide(run, request, decision)
  }

  /** A lane's terminal, for somebody at the far end; a string is why not. */
  attach(
    lane: string,
    mode: 'watch' | 'take',
    bytes: (data: Uint8Array) => void,
    ended: (why: string) => void,
  ): NodeTerminal | string {
    const found = this.lanes.get(lane)
    if (!found) return `there is no lane ${lane} on this node`
    return found.open(mode, bytes, ended)
  }

  /** Every box this node holds, and its lanes. */
  held(): BoxHeld[] {
    return [...this.boxes.entries()].map(([id, one]) => ({
      box: id,
      task: one.start.task,
      state: one.box.info.state,
      lanes: [...this.lanes.values()]
        .filter((lane) => lane.box === id)
        .map((lane) => ({ lane: lane.name, alive: lane.alive })),
    }))
  }

  /** The box gone and its way out closed. Safe twice. */
  async stop(id: string): Promise<void> {
    const open = this.boxes.get(id)
    // Its runs stopped first, so each is written down as stopped rather than
    // as having ended when its lane is hung up below.
    await open?.supervision.close().catch((cause: Error) => this.say(`${id}: ${cause.message}`))
    for (const [name, lane] of this.lanes) {
      if (lane.box !== id) continue
      lane.close(`its box ${id} was stopped`)
      this.lanes.delete(name)
      this.runs.delete(name)
    }
    const box = open?.box ?? (await this.provider.reopen(id))
    // The relay was started to outlive the command that started it, so a box
    // that contains nothing (`none`) would leave it running after the box is
    // gone. Ended by its own path, which is this box's and nobody else's.
    if (box) {
      await box
        .exec(['pkill', '-f', `${box.info.user.home}/.tade-relay.mjs`], { timeoutMs: 5_000 })
        .catch((cause: Error) =>
          (this.opts.trouble ?? ((m) => process.stderr.write(`${m}\n`)))(
            `the relay in ${id} could not be ended, and may outlive its box: ${cause.message}`,
          ),
        )
    }
    await box?.destroy()
    await this.proxy.close(open?.socket ?? join(this.opts.home, 'egress', id, 'egress.sock'))
    await rm(join(this.opts.home, 'egress', id), { recursive: true, force: true })
    // A box found again after a restart has no supervision held, and its folder still goes.
    await rm(supervisionFolder(this.opts.home, id), { recursive: true, force: true })
    this.boxes.delete(id)
  }

  /** Where the master's copy of this journal ends, as it last said. */
  get pushed(): { after: number; h: string } {
    return { ...this.cursor }
  }

  /** The newest line of the node's journal. */
  get seq(): number {
    return this.journal.seq
  }

  /** Told of every line the node's journal takes from now on. Returns the way to stop. */
  onWritten(listener: (event: TadeEvent) => void): () => void {
    return this.journal.subscribe(listener)
  }

  /** Write a line in the node's journal, as the node itself: what it has to say about itself. */
  say(message: string): void {
    this.write({ type: 'warning', actor: `node:${this.name}`, detail: { message } })
  }

  /** The node's journal, read: what the proxy wrote, for the node's own questions and tests. */
  read(types?: TadeEvent['type'][]): Promise<TadeEvent[]> {
    return this.journal.read(types ? { types } : {})
  }

  /**
   * One push of this node's journal to the master: the lines after where the
   * master's copy ends, as the master's `take` wants them. A refusal that says
   * where the copy ends moves the cursor there and is tried again next time; a
   * fork is said. Returns how many lines the master took.
   */
  async push(ms = 10_000): Promise<number> {
    const master = this.opts.master
    if (!master) return 0
    const pushed = await this.pushWith(async (given) => {
      const answer = await ask(master, { op: 'take', given }, ms)
      const taken = answer.taken as FeedAnswer | undefined
      if (!taken)
        throw new Error(`the master answered a push with ${JSON.stringify(answer).slice(0, 200)}`)
      return taken
    })
    return pushed.took
  }

  /**
   * One batch of this node's journal, given to the master by whatever reaches
   * it (`give`), from where the master's copy ends as it last said: the same
   * cursor and the same rules whichever way it travels. A refusal that says
   * where the copy ends moves the cursor there, to give from next time, and is
   * answered with its words; one that does not is thrown. Answers how many
   * lines the master took, and what it refused.
   */
  async pushWith(
    give: (given: Given) => Promise<FeedAnswer>,
    opts: { maxBytes?: number } = {},
  ): Promise<{ took: number; refused: string | null }> {
    const given = await this.feed.give({
      node: this.name,
      epoch: this.epoch,
      ...this.cursor,
      ...(opts.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
    })
    if ('forked' in given) throw new Error(`the node's journal cannot be pushed: ${given.forked}`)
    const taken = await give(given)
    if ('took' in taken) {
      this.cursor = { after: taken.held.seq, h: taken.held.h }
      return { took: taken.took, refused: null }
    }
    if (taken.want) {
      this.cursor = { after: taken.want.seq, h: taken.want.h }
      return { took: 0, refused: taken.refused }
    }
    throw new Error(`the master refused this node's journal: ${taken.refused}`)
  }

  /**
   * Every box left as it is — they are the work — and the node's own things
   * closed. A lane's program is this process's child through its box's
   * terminal, so it does not outlive the node yet: tmux in the box (§6.2) is
   * what will make a lane survive a node's restart.
   */
  async close(): Promise<void> {
    // Every agent let go of, none ended: their channels close before the journal they write to.
    for (const one of this.boxes.values()) {
      await one.supervision
        .detach()
        .catch((cause: Error) => this.say(`${one.start.id}: ${cause.message}`))
    }
    await this.proxy.closeAll()
    await this.journal.close()
    this.index.close()
  }
}

async function ensureNodeFile(home: string, name: string): Promise<NodeFile> {
  const path = join(home, 'node.json')
  let text: string | null = null
  try {
    text = await readFile(path, 'utf8')
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause
  }
  if (text !== null) {
    const said = JSON.parse(text) as Partial<NodeFile>
    if (said.name !== name || !isEpoch(said.epoch)) {
      throw new Error(`${path} is another node's, or is not one: it was left as it is`)
    }
    return said as NodeFile
  }
  const file: NodeFile = {
    name,
    epoch: { id: randomBytes(8).toString('hex'), at: new Date().toISOString() },
  }
  await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
  return file
}
