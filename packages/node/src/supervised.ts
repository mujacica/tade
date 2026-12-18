import { createHash, randomUUID } from 'node:crypto'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  type BackgroundWork,
  CONTINUE_AFTER_RESTART,
  couldNotContinueAfterRestart,
  cutByRestart,
  type EventInput,
  type InLane,
  type InLanePicks,
  type TadeEvent,
  type TaskId,
} from '@tade/core'
import { type BoxRoute, refusedToken, spentByOf, subscriptionOf } from '@tade/egress'
import type {
  LaunchSpec,
  PermissionDecision,
  RunId,
  WorkerAdapter,
  WorkerExtras,
} from '@tade/harnesses-core'
import type { BoxExtras, Carried } from '@tade/protocol/node'
import type { Reporter } from '@tade/telemetry'
import type { Doing, TurnEnd } from '@tade/workbench/doing'
import type { EventStore } from '@tade/workbench/events'
import { type ExtensionCall, type SpentBy, WorkerSupervisor } from '@tade/workbench/workers'
import type { BoxedHarness } from './harnesses.ts'

// Tade's supervision of the agent in one box, carried into it (design §7):
// the harness's own adapter, and the workbench's own supervisor over it, run
// on the node beside the box — the master runs no agent code — and writing to
// the node's journal, which is pushed to the master. So a boxed agent reports
// what one on the host does, as the same lines: `run_started`, its turns, its
// gate's requests and what was decided, `task_done`, and what it spent.
//
// **How it reaches the box** is a folder of the node's the box sees at the
// same path (`SandboxSpec.shared`): the adapter's channel socket and the files
// it launches its harness with are written there, and the harness inside
// writes its own record there, which the adapter reads back as it would on
// the host. One folder per box, made for it and removed with it, so no box
// can reach another's channel. Its name is short, because a socket's path is
// held to about a hundred bytes.
//
// **Spend is counted once.** On a key route the proxy sees every model call
// and writes a `usage` line for each, so the harness's own figure is not
// written (`spentBy: 'egress'`); on its owner's subscription the proxy only
// tunnels and sees nothing, and the harness's figure is the record.
//
// **The gate is the person's, on the master.** A call held under `policy` is
// a `permission_request` line in the node's journal, which the master holds as
// a feed; the answer comes back over `tade/1` (`decide`).
//
// **A refused token is said as the proxy says a refused key.** On a
// subscription whose binary holds a token of its own the proxy only tunnels,
// so a token expired or revoked is a 401 it never sees: the agent's turns end
// in error and its task reads as working. Its harness says so (`signedOut`),
// and that is written as the proxy writes a credential wanted —
// `egress_refused` once, `again` after, and `egress_mended` once a turn goes
// through — which its server copies and tells (`refusedFrom`).
//
// **A turn its node's restart cut off is carried on** (`cutByRestart`): its
// calls out leave through the node, so a restart ends the turn in flight in
// an error, and the run taken back is told `CONTINUE_AFTER_RESTART` once and
// `agent_continued` written — which its server copies and tells — as a
// laptop's agents are after it sleeps (`core/src/sleep.ts`).

/** The node's folder for a box's supervision: `<home>/s/<hash>`, short enough for a socket in it. */
export function supervisionFolder(home: string, box: string): string {
  return join(home, 's', createHash('sha256').update(box).digest('hex').slice(0, 10))
}

/**
 * The node's folder for what a box's agents are carried of the host's —
 * skills, native extension modules, MCP configs (`BoxExtras`) —
 * `<home>/k/<hash>`: written here at each launch, a run's in a folder of its
 * own, and shown to the box read-only (`SandboxSpec.shared`).
 */
export function carriedFolder(home: string, box: string): string {
  return join(home, 'k', createHash('sha256').update(box).digest('hex').slice(0, 10))
}

/**
 * The longest a socket's path may be: a Unix socket's is held to 104 bytes on
 * macOS and 108 on Linux, and the channels refuse past 100.
 */
export const SOCKET_PATH_MAX = 100

/** As long a name as any harness gives its channel's socket: durable's `durable-<12 hex>.sock`. */
const LONGEST_SOCKET = 'durable-000000000000.sock'

/**
 * A box's supervision folder, where its agent's channel can be opened in it;
 * thrown, saying so, where the node's home is too deep for that. Asked before
 * a box is made, so it is said when the box is asked for rather than when its
 * agent cannot start in it.
 */
export function canSupervise(home: string, box: string): string {
  const folder = supervisionFolder(home, box)
  const longest = Buffer.byteLength(join(folder, LONGEST_SOCKET))
  if (longest > SOCKET_PATH_MAX) {
    throw new Error(
      `the node's home ${home} is too deep for its agents' channels: a socket in it would be ${longest} bytes long, past ${SOCKET_PATH_MAX}. Give the node a shorter home`,
    )
  }
  return folder
}

/** Where a run's words are typed: its lane in the box (`BoxLane`). */
export interface Placed {
  write(text: string): Promise<void>
}

export interface SupervisionOptions {
  /** The node's home. */
  home: string
  box: string
  task: string
  /** Whose subscription a box on one runs on: its task's person, or null for the node's owner. */
  person?: string | null
  route: BoxRoute
  harness: BoxedHarness
  approvals: 'bypass' | 'policy'
  /** Where the box's relay listens inside it, for the files the harness reads. */
  base: string
  /** The node's journal, where the supervisor's lines go. */
  journal: {
    append(input: EventInput): Promise<TadeEvent>
    read(filter?: Parameters<EventStore['read']>[0]): Promise<TadeEvent[]>
    subscribe(
      fn: (event: TadeEvent) => void,
      filter?: Parameters<EventStore['read']>[0],
    ): () => void
  }
  onWarning(message: string): void
  /**
   * A tool its agent called — Tade's own or an extension's — run where the
   * extensions are, on the server (`NodeAgent`'s link): its text, or a throw
   * whose words the agent reads. None: the agent is told there are none here.
   */
  call?: (call: ExtensionCall) => Promise<string>
  /** What a run is doing may read differently now (`reading`). */
  changed?: (run: RunId) => void
  /** What times its agents' turns, as a window's supervisor times them (`agentTurns`); none unless said. */
  report?: Reporter
  /** The clock a run taken back is timed against (`RESTART_CUT_MS`); the real one unless said. */
  now?: () => number
}

/** What a run in a box is doing, as its supervision has it now: what its node tells its server. */
export interface RunReading {
  task: string
  startedAt: number
  turn: 'running' | 'idle' | 'unknown'
  inLane: InLane | null
  did: Doing[]
  ends: TurnEnd[]
  /** What it left running past its turn; absent where its harness cannot say. */
  background?: BackgroundWork[]
}

export class Supervision {
  readonly folder: string
  /** Where what its runs are carried of the host's is written (`carriedFolder`). */
  private readonly carried: string
  readonly adapter: WorkerAdapter
  private readonly supervisor: WorkerSupervisor
  private readonly task: string
  private readonly spentBy: SpentBy
  /** Each run's lane, once the node has placed it: what words are typed into. */
  private readonly placed = new Map<RunId, Placed>()
  /** The vendor whose long-lived token the box was handed, or null on any other route. */
  private readonly tokenOf: string | null
  private readonly person: string | null
  private readonly journal: SupervisionOptions['journal']
  private readonly onWarning: (message: string) => void
  /** Each run's own ear on its harness, for a token refused (`signedOut`). */
  private readonly heard = new Map<RunId, () => void>()
  /** A refused token said for this task, until a turn goes through: news once, then `again`. */
  private refused = false
  /** The whole percent of its context last written for this task (`sayContext`), or null for none yet. */
  private context: number | null = null
  /** Each run taken back mid-turn, listened to for the end its node's restart cut off (`watchCut`). */
  private readonly cut = new Map<RunId, () => void>()
  private readonly now: () => number

  private constructor(opts: SupervisionOptions, folder: string) {
    this.folder = folder
    this.carried = carriedFolder(opts.home, opts.box)
    this.task = opts.task
    this.spentBy = spentByOf(opts.route)
    this.tokenOf =
      opts.route.kind === 'subscription' && subscriptionOf(opts.route.vendor).held === 'token'
        ? opts.route.vendor
        : null
    this.person = opts.person ?? null
    this.journal = opts.journal
    this.onWarning = opts.onWarning
    this.now = opts.now ?? Date.now
    this.adapter = opts.harness.adapter({
      folder,
      route: opts.route,
      approvals: opts.approvals,
      type: async (run, text) => {
        const lane = this.placed.get(run)
        if (!lane) throw new Error(`${run} has no lane in its box to type into`)
        await lane.write(text)
      },
      onWarning: opts.onWarning,
    })
    const journal = opts.journal
    // The node's own journal, as the supervisor writes one: each line the
    // agent's, as the proxy's are, so the master files them under it.
    const log: EventStore = {
      append: (input) =>
        journal.append({
          ...input,
          ...(input.actor || !input.task ? {} : { actor: `agent:${input.task}` }),
        }),
      read: (filter) => journal.read(filter),
      pages: async function* (filter) {
        yield await journal.read(filter)
      },
      subscribe: (fn, filter) => journal.subscribe(fn, filter),
      // The node's journal is the node's to close, never a box's.
      close: async () => {},
    }
    this.supervisor = new WorkerSupervisor({
      home: opts.home,
      adapter: this.adapter,
      log,
      approvals: { mode: opts.approvals },
      ...(opts.call ? { onExtensionCall: opts.call } : {}),
      ...(opts.changed ? { onChanged: opts.changed } : {}),
      ...(opts.report ? { report: opts.report } : {}),
    })
  }

  /** The folder made, the harness's files written into it, and its adapter ready. */
  static async open(opts: SupervisionOptions): Promise<Supervision> {
    const folder = canSupervise(opts.home, opts.box)
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await writeHarnessFiles(folder, opts)
    return new Supervision(opts, folder)
  }

  /**
   * A box's supervision on another route, over the folder its agents have
   * been using: the harness's files written again for `opts.route` — one path
   * each, whichever the route, so none is left from the one before — and
   * everything else in it, its record and its agents' conversations, kept.
   */
  static async rerouted(opts: SupervisionOptions): Promise<Supervision> {
    const folder = canSupervise(opts.home, opts.box)
    await writeHarnessFiles(folder, opts)
    return new Supervision(opts, folder)
  }

  /**
   * A box's supervision taken back by a node started again: its folder as the
   * one before left it — the harness's files, its record and its runs'
   * channels are all in there, and the agents are using them — and an adapter
   * ready to take each run back (`resume`).
   */
  static reopen(opts: SupervisionOptions): Supervision {
    return new Supervision(opts, canSupervise(opts.home, opts.box))
  }

  /**
   * A run begun under supervision — its channel open before its harness
   * starts, so its first signal is heard — and the line that launches it,
   * which the node runs on a terminal in the box.
   */
  async launch(opts: {
    cwd: string
    prompt?: string
    model?: string
    extras?: BoxExtras
  }): Promise<{
    run: RunId
    launch: LaunchSpec
  }> {
    const run = `r_${randomUUID().slice(0, 8)}`
    const extras = await this.extrasFor(run, opts.extras)
    const spec = {
      run,
      task: this.task,
      cwd: opts.cwd,
      prompt: opts.prompt ?? '',
      ...(opts.model ? { model: { id: opts.model } } : {}),
      ...(extras ? { extras } : {}),
    }
    await this.supervisor.start({ ...spec, spentBy: this.spentBy })
    // A run begun is a header begun again: its first reading is said whatever the last one was.
    this.context = null
    this.hear(run)
    try {
      return { run, launch: this.adapter.launchSpec(spec) }
    } catch (cause) {
      // What failed is the error; a run that could not be let go of as well is said in it.
      await this.supervisor.stop(run).catch((left: Error) => {
        ;(cause as Error).message += ` (and its run could not be let go of: ${left.message})`
      })
      throw cause
    }
  }

  /**
   * A run a node before this one began, taken back as it is working: its
   * channel opened again where its harness dials for it, and nothing said of
   * it starting. False where its channel could not be opened, which leaves it
   * working and unsupervised.
   */
  async resume(run: RunId, cwd: string): Promise<boolean> {
    // Listened for before its channel opens: what it missed — the end of the
    // turn the node before cut off — is said as soon as it does.
    if ((await this.leftAt(run)) === 'running') this.watchCut(run)
    const handle = await this.supervisor.resume({
      run,
      task: this.task,
      cwd,
      prompt: '',
      spentBy: this.spentBy,
    })
    if (handle !== null) this.hear(run)
    else this.unwatchCut(run)
    return handle !== null
  }

  /**
   * Whether a run was mid-turn when the node before this one went, as its
   * last turn line in the node's journal says: `unknown` where it has none, or
   * where the journal could not be read, which is never read as `running`.
   */
  private async leftAt(run: RunId): Promise<'running' | 'idle' | 'unknown'> {
    let lines: TadeEvent[]
    try {
      lines = await this.journal.read({ task: this.task, types: ['turn_started', 'turn_done'] })
    } catch (cause) {
      this.onWarning(
        `${this.task}: whether its turn was cut off could not be read: ${(cause as Error).message}`,
      )
      return 'unknown'
    }
    const last = lines.findLast((line) => line.run === run)
    if (!last) return 'unknown'
    return last.type === 'turn_started' ? 'running' : 'idle'
  }

  /**
   * A run taken back mid-turn, heard for its first end: where that is the
   * error its node's restart left (`cutByRestart`), it is told to carry on
   * once, and that it was is written down after it was. Only the first end
   * is listened for, so one restart is one nudge however the turn ends.
   */
  private watchCut(run: RunId): void {
    const since = this.now()
    const { continues } = this.adapter.capabilities
    this.unwatchCut(run)
    const stop = this.adapter.onSignal(run, (signal) => {
      if (signal.type !== 'turn_done') return
      this.unwatchCut(run)
      const after = this.now() - since
      if (cutByRestart({ left: 'running', ended: signal.status, after, continues }))
        void this.carryOn(run)
    })
    this.cut.set(run, stop)
  }

  private unwatchCut(run: RunId): void {
    this.cut.get(run)?.()
    this.cut.delete(run)
  }

  /**
   * Told to carry on after its node restarted, queued rather than steered so
   * it is never said across a turn it picked back up by itself, and written
   * down only once it was told. One that could not be is said, not retried.
   */
  private async carryOn(run: RunId): Promise<void> {
    // Tade's words, said before they are: a harness that hears them typed is
    // never to take them for the person's (`saidByTade`).
    this.supervisor.told(run, CONTINUE_AFTER_RESTART)
    try {
      await this.adapter.prompt(run, CONTINUE_AFTER_RESTART, undefined, { whenBusy: 'queue' })
    } catch (cause) {
      this.onWarning(couldNotContinueAfterRestart(this.task, (cause as Error).message))
      return
    }
    this.write({
      type: 'agent_continued',
      task: this.task,
      run,
      actor: `agent:${this.task}`,
      detail: { restarted: 'node' },
    })
  }

  /**
   * A run's signals heard for what only the node can write of them: how full
   * its context is (`sayContext`), and — on a route whose token the box holds,
   * the one way out the proxy cannot see a 401 on — its turns, for a token
   * refused and for the turn that goes through after it.
   */
  private hear(run: RunId): void {
    const vendor = this.tokenOf
    this.heard.get(run)?.()
    const stop = this.adapter.onSignal(run, (signal) => {
      if (signal.type === 'context') this.sayContext(run, signal.percent, signal.tokens)
      if (signal.type !== 'turn_done' || vendor === null) return
      if (signal.status === 'error' && signal.signedOut === true) this.tokenRefused(vendor)
      else if (signal.status === 'ok') this.tokenMended(vendor)
    })
    this.heard.set(run, stop)
  }

  /**
   * How full its agent's context is, written for its server to say again: a
   * window there hears nothing of a node's but its server's lines, and this
   * is what its header's meter reads (`context_said`). Only when the whole
   * percent moves — a harness may say it many times a turn — and never a
   * figure it could not give.
   */
  private sayContext(run: RunId, percent: number | null, tokens: number | null): void {
    if (percent === null || !Number.isFinite(percent)) return
    const whole = Math.round(percent)
    if (whole === this.context) return
    this.context = whole
    this.write({
      type: 'context_said',
      task: this.task,
      run,
      actor: `agent:${this.task}`,
      detail: { percent: whole, ...(tokens === null ? {} : { tokens }) },
    })
  }

  private unhear(run: RunId): void {
    this.heard.get(run)?.()
    this.heard.delete(run)
    this.unwatchCut(run)
  }

  /** A token refused, written as the proxy writes a credential wanted: as itself once, `again` until mended. */
  private tokenRefused(vendor: string): void {
    const again = this.refused
    this.refused = true
    const wanting = refusedToken(vendor, this.person)
    this.write({
      type: 'egress_refused',
      task: this.task,
      actor: `agent:${this.task}`,
      for: this.person,
      detail: {
        why: 'subscription unusable',
        what: `the ${vendor} subscription's token`,
        route: 'subscription',
        says: wanting.says.slice(0, 300),
        fix: wanting.fix.slice(0, 300),
        ...(again ? { again: true } : {}),
      },
    })
  }

  /** A turn that went through after a refused token: mended, said, and the next refusal news again. */
  private tokenMended(vendor: string): void {
    if (!this.refused) return
    this.refused = false
    this.write({
      type: 'egress_mended',
      task: this.task,
      actor: `agent:${this.task}`,
      for: this.person,
      detail: { route: 'subscription', vendor, was: 'subscription unusable' },
    })
  }

  private write(input: EventInput): void {
    void this.journal
      .append(input)
      .catch((cause: Error) =>
        this.onWarning(`its ${input.type} could not be written down: ${cause.message}`),
      )
  }

  /**
   * What a run is told and lent, as its harness takes it: the words as they
   * are, and the tool list written in the box's folder — which the box sees at
   * the same path — for the tool server its harness starts there to register.
   * Its skills, native extensions and MCP configs are written in the folder
   * the box sees read-only (`carriedFolder`), a run's in a folder of its own,
   * and handed to its harness by path, as a host agent's are.
   */
  private async extrasFor(run: RunId, extras: BoxExtras | undefined): Promise<WorkerExtras | null> {
    if (!extras) return null
    let tools: string | null = null
    if (extras.tools) {
      tools = join(this.folder, 'tools', `${run}.json`)
      await mkdir(dirname(tools), { recursive: true, mode: 0o700 })
      await writeFile(tools, extras.tools, { mode: 0o600 })
    }
    const mine = join(this.carried, run)
    const skills = await writeCarried(join(mine, 'skills'), extras.skills ?? [])
    const extensions = await writeCarried(join(mine, 'extensions'), extras.extensions ?? [])
    const mcp: string[] = []
    for (const [at, text] of (extras.mcp ?? []).entries()) {
      const file = join(mine, 'mcp', `${at}.json`)
      await writeReadOnly(file, Buffer.from(text, 'utf8'))
      mcp.push(file)
    }
    return {
      ...(extras.instructions ? { instructions: extras.instructions } : {}),
      ...(tools ? { tools } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(extensions.length > 0 ? { extensions } : {}),
      ...(mcp.length > 0 ? { mcp } : {}),
    }
  }

  /** Words said to a run's agent, into its turn, by its harness's adapter. */
  steer(run: RunId, message: string): Promise<void> {
    return this.supervisor.steer(run, message)
  }

  /** What its agent has up in its lane, answered by the options picked, through its harness, as `by`'s. */
  answerInLane(id: string, picks: InLanePicks, by: string): Promise<void> {
    return this.supervisor.answerInLane(this.task as TaskId, id, picks, by)
  }

  /** What a run is doing now, or null where it is not supervised here. */
  reading(run: RunId): RunReading | null {
    const handle = this.supervisor.list().find((one) => one.run === run)
    if (!handle) return null
    const doing = this.supervisor.doingByTask().find((one) => one.run === run)
    const background = this.supervisor.backgroundOf(run)
    return {
      task: this.task,
      startedAt: handle.startedAt,
      turn: this.supervisor.turnOf(run),
      inLane: this.supervisor.inLaneOf(this.task as TaskId),
      did: doing?.did ?? [],
      ends: doing?.ends ?? [],
      ...(background ? { background } : {}),
    }
  }

  /** Where a run's words go: the terminal the node placed it on. */
  placedOn(run: RunId, lane: Placed): void {
    this.placed.set(run, lane)
  }

  /** A run's harness ended on its own: said, as a lane's end is on the host. */
  async gone(run: RunId, code: number | null): Promise<void> {
    this.placed.delete(run)
    this.unhear(run)
    await this.supervisor.gone(run, code)
  }

  /** A held call answered, by a person on the master. */
  decide(run: RunId, request: string, decision: PermissionDecision): Promise<void> {
    return this.supervisor.decide(run, request, decision)
  }

  /** Whether a run is supervised here. */
  has(run: RunId): boolean {
    return this.supervisor.has(run)
  }

  /**
   * Its box is going: every run stopped and said so, the harness's channel
   * closed, and the folder gone. What could not be done is thrown together,
   * after everything else was tried.
   */
  async close(): Promise<void> {
    const left: string[] = []
    for (const run of [...this.heard.keys()]) this.unhear(run)
    for (const run of [...this.placed.keys()]) {
      this.placed.delete(run)
      await this.supervisor.stop(run).catch((err: Error) => left.push(`${run}: ${err.message}`))
    }
    await this.adapter.shutdown().catch((err: Error) => left.push(`its channel: ${err.message}`))
    await rm(this.folder, { recursive: true, force: true }).catch((err: Error) =>
      left.push(`its folder: ${err.message}`),
    )
    if (left.length > 0) throw new Error(`could not let go of everything: ${left.join('; ')}`)
  }

  /** The node is closing and its boxes stay: every run let go of, none ended. */
  async detach(): Promise<void> {
    for (const run of [...this.heard.keys()]) this.unhear(run)
    await this.supervisor.detach()
    await this.adapter.shutdown()
  }
}

/** The files a box's harness reads for its route (`BoxedHarness.files`), written into its supervision folder. */
async function writeHarnessFiles(folder: string, opts: SupervisionOptions): Promise<void> {
  for (const [path, text] of Object.entries(opts.harness.files(opts.route, opts.base))) {
    const at = join(folder, path)
    await mkdir(dirname(at), { recursive: true, mode: 0o700 })
    await writeFile(at, text, { mode: 0o600 })
  }
}

/**
 * Carried pieces written under `root`, each in a folder of its own numbered by
 * its place — two may share a name — and kept by its name in there, which is
 * what its harness reads it by: the paths to hand the harness. Every file is
 * read-only; a folder stays the node's to take away with its box.
 */
export async function writeCarried(root: string, pieces: readonly Carried[]): Promise<string[]> {
  const paths: string[] = []
  for (const [at, piece] of pieces.entries()) {
    const place = join(root, String(at))
    const top = join(place, piece.name)
    if (piece.kind === 'file' && (piece.files.length !== 1 || piece.files[0]?.path !== piece.name))
      throw new Error(`${piece.name} was carried as a file, and is not one`)
    for (const file of piece.files) {
      const path = piece.kind === 'file' ? top : join(top, file.path)
      const bytes =
        file.base64 !== undefined
          ? Buffer.from(file.base64, 'base64')
          : Buffer.from(file.text ?? '', 'utf8')
      await writeReadOnly(path, bytes)
    }
    // A folder carried empty is still the folder its harness was given.
    if (piece.kind === 'folder') await openFolder(top)
    paths.push(top)
  }
  return paths
}

/**
 * A folder made, and every folder this made on the way to it set to 0o755 —
 * by `chmod`, because the mode `mkdir` is given goes through the node's umask
 * (0077 on a hardened service would make it 0o700).
 */
async function openFolder(dir: string): Promise<void> {
  const first = await mkdir(dir, { recursive: true })
  if (first === undefined) return
  for (let at = dir; ; at = dirname(at)) {
    await chmod(at, 0o755)
    if (at === first || dirname(at) === at) return
  }
}

/** A carried file written, and set to 0o444 by `chmod`, whatever the node's umask makes of a mode. */
async function writeReadOnly(path: string, bytes: Uint8Array): Promise<void> {
  await openFolder(dirname(path))
  await writeFile(path, bytes, { mode: 0o444 })
  await chmod(path, 0o444)
}
