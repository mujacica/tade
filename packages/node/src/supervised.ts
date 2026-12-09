import { createHash, randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { EventInput, TadeEvent } from '@tade/core'
import type { BoxRoute } from '@tade/egress'
import type { LaunchSpec, PermissionDecision, RunId, WorkerAdapter } from '@tade/harnesses-core'
import type { EventStore } from '@tade/workbench/events'
import { type SpentBy, WorkerSupervisor } from '@tade/workbench/workers'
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

/** The node's folder for a box's supervision: `<home>/s/<hash>`, short enough for a socket in it. */
export function supervisionFolder(home: string, box: string): string {
  return join(home, 's', createHash('sha256').update(box).digest('hex').slice(0, 10))
}

/**
 * The longest a socket's path may be: a Unix socket's is held to 104 bytes on
 * macOS and 108 on Linux, and the channels refuse past 100.
 */
export const SOCKET_PATH_MAX = 100

/** As long a name as any harness gives its channel's socket: pi's `run-<12 hex>.sock`. */
const LONGEST_SOCKET = 'run-000000000000.sock'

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
}

export class Supervision {
  readonly folder: string
  readonly adapter: WorkerAdapter
  private readonly supervisor: WorkerSupervisor
  private readonly task: string
  private readonly spentBy: SpentBy
  /** Each run's lane, once the node has placed it: what words are typed into. */
  private readonly placed = new Map<RunId, Placed>()

  private constructor(opts: SupervisionOptions, folder: string) {
    this.folder = folder
    this.task = opts.task
    this.spentBy = opts.route.kind === 'subscription' ? 'harness' : 'egress'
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
    })
  }

  /** The folder made, the harness's files written into it, and its adapter ready. */
  static async open(opts: SupervisionOptions): Promise<Supervision> {
    const folder = canSupervise(opts.home, opts.box)
    await rm(folder, { recursive: true, force: true })
    await mkdir(folder, { recursive: true, mode: 0o700 })
    for (const [path, text] of Object.entries(opts.harness.files(opts.route, opts.base))) {
      const at = join(folder, path)
      await mkdir(dirname(at), { recursive: true, mode: 0o700 })
      await writeFile(at, text, { mode: 0o600 })
    }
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
  async launch(opts: { cwd: string; prompt?: string; model?: string }): Promise<{
    run: RunId
    launch: LaunchSpec
  }> {
    const run = `r_${randomUUID().slice(0, 8)}`
    const spec = {
      run,
      task: this.task,
      cwd: opts.cwd,
      prompt: opts.prompt ?? '',
      ...(opts.model ? { model: { id: opts.model } } : {}),
    }
    await this.supervisor.start({ ...spec, spentBy: this.spentBy })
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
    const handle = await this.supervisor.resume({
      run,
      task: this.task,
      cwd,
      prompt: '',
      spentBy: this.spentBy,
    })
    return handle !== null
  }

  /** Where a run's words go: the terminal the node placed it on. */
  placedOn(run: RunId, lane: Placed): void {
    this.placed.set(run, lane)
  }

  /** A run's harness ended on its own: said, as a lane's end is on the host. */
  async gone(run: RunId, code: number | null): Promise<void> {
    this.placed.delete(run)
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
    await this.supervisor.detach()
    await this.adapter.shutdown()
  }
}
