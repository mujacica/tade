import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  type Config,
  type GivesWay,
  givesWay,
  harnessNow,
  inJob,
  type LaneId,
  LaneKind,
  lastingNode,
  lowered,
  revivedCommand,
  type Setup,
  type SetupGiven,
  scriptShell,
  setupLine,
  taskDir,
} from '@tade/core'
import { rename } from '@tade/core/rename'
import {
  type AttachOptions,
  type LaneHandle,
  LaneNotFoundError,
  type LaneScreen,
  type LaneSpec,
  type Piece,
  type PieceOptions,
  type PointerReport,
  type ResizeOptions,
  type WheelTurn,
  type WorkspaceDriver,
} from '@tade/drivers-core'
import { PtyDriver } from '@tade/drivers-pty'
import { z } from 'zod'
import type { EventStore } from './events.ts'

// The lane registry: which lanes exist, which task each belongs to, and enough
// detail to relaunch them. Persisted on every mutation and reconciled against
// reality on boot.

/**
 * Every WorkspaceDriver implementation, by name. Adding a driver means adding
 * one entry here; nothing else in the codebase changes. One is left: a lane is
 * Tade's own terminal, which ends with Tade — an agent is never in one, only a
 * view onto it, so what works on when Tade closes is the agent host, not the
 * lane. A config naming a driver that is gone is read as pty and said (`gone.ts`).
 *
 * They are built from the home directory because that is what a workspace
 * belongs to: one home, one set of lanes. Two homes on one machine — a test
 * run beside a real one, most obviously — must not be able to see, adopt or
 * kill each other's agents.
 */
export const drivers: Record<string, MakeDriver> = {
  pty: (_home, trouble, made) => new PtyDriver({ trouble, scrollback: made?.pty.scrollback }),
}

/**
 * How a driver is made: for a home, and told where to say what went wrong and
 * was carried on through — the pty driver's emulators dying, say, which leaves
 * every lane running and every screen drawn from what was known. A driver with
 * nothing of that kind to say takes no notice of it.
 *
 * And with the config's `drivers` section, where each driver finds what it is
 * made with under its own name. Absent, it is made as it always was: asking
 * the machine whether it can run one needs no config at all.
 */
export type MakeDriver = (
  home: string,
  trouble?: (problem: Error) => void,
  made?: Config['drivers'],
) => WorkspaceDriver

/**
 * How often a lane's output is summarised into one line of the journal.
 *
 * It was a second, and a second was 232,324 lines and 42 MB of a 54 MB
 * journal in eleven days — 86% of everything every fold over it reads,
 * carrying `{bytes: N}` that nothing anywhere reads back. Half a minute keeps
 * exactly what the line is for, which is a trace of when a lane was noisy,
 * at a thirtieth of the cost. Nothing live is paced by it: `lastOutputAt` is
 * set on every chunk, so liveness, stall detection and the window's own idea
 * of activity are unchanged.
 */
export const DEFAULT_OUTPUT_SAMPLE_MS = 30_000
/**
 * Why an agent's lane is gone when its agent is not: the lane was a view that ended with the window,
 * and the agent works on in its host. On 22 December a reload wrote "lanes do not outlive Tade" for
 * every agent while all of them were still working there, which read as the reload killing them.
 */
export const HELD_ON = 'gone: only its view, which ended with the window; its agent works on'

/** The least time between two times a lane's driver is told it was used here (`used`). */
export const USED_MS = 1_000

export const LaneRecord = z.object({
  id: z.string(),
  task: z.string(),
  kind: z.enum(['agent', 'server', 'tests', 'shell', 'terminal']),
  spec: z.object({
    id: z.string(),
    cwd: z.string(),
    command: z.string(),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()).optional(),
    cols: z.number().optional(),
    rows: z.number().optional(),
    title: z.string().optional(),
  }),
  pid: z.number().nullable(),
  startedAt: z.number(),
  /**
   * When the first lane under this id started, where this one was run again
   * in its place (`SpawnRequest.openedAt`): what its tab is ordered by, so it
   * stays where it was. `startedAt` is still this run's, which is what tells
   * the two lanes apart. Absent, the two are one.
   */
  openedAt: z.number().optional(),
  title: z.string(),
  alive: z.boolean(),
  exitCode: z.number().nullable(),
  lastOutputAt: z.number().nullable(),
  /**
   * It was running when Tade last closed, and did not come back with it:
   * nobody stopped it and it did not end on its own. What the window opens
   * again, where it left off. Cleared by closing it, by it exiting, and by
   * starting it again.
   */
  lost: z.boolean().optional(),
  /**
   * The harness an agent lane runs, so a window that finds it again supervises
   * it with the adapter it was started under. Absent on lanes written before
   * there was more than one, which ran pi.
   */
  harness: z.string().optional(),
  /** The account it runs as, when not its harness's own sign-in. */
  account: z.string().optional(),
})
export type LaneRecord = z.infer<typeof LaneRecord>

const LaneFile = z.object({
  version: z.literal(1),
  driver: z.string(),
  lanes: z.array(LaneRecord),
})

export interface SpawnRequest {
  id: LaneId
  task: string
  kind: LaneKind
  cwd: string
  command: string
  /** How to run it, and how to come back to it: written down as the lane's spec. */
  args?: string[]
  /**
   * Arguments that say something once: an agent's opening instruction.
   * Appended after `args` at launch and never written down, so a lane put
   * back from what was stored reattaches instead of starting over.
   */
  opening?: string[]
  /**
   * What runs in the lane before it, once: a new worktree's setup
   * (`setupLine`). Never written down, for the opening instruction's reason.
   */
  before?: { setup: Setup; log: string; ended: string; root: string; given?: SetupGiven }
  env?: Record<string, string>
  cols?: number
  rows?: number
  title?: string
  /** For an agent: the harness it runs in. */
  harness?: string
  /** For an agent: the account it runs as, when not its harness's own. */
  account?: string
  /** Run again in the place of a lane under the same id: when that one's tab was opened. */
  openedAt?: number
  /**
   * How far the config asks this lane to give way to the window, in nice
   * steps. Whether it may at all is the *kind*'s answer and not the caller's
   * (`givesWay`): a shell is a person's own command line and never gives way,
   * however high anybody sets the setting.
   */
  giveWay?: number
}

export interface LaneRegistryOptions {
  driver: WorkspaceDriver
  log: EventStore
  /** Tade's home, where a task's own file says whether the task is still there. */
  home: string
  /** Where the registry is persisted; `<tadeHome>/lanes.json`. */
  path: string
  /** How often per lane output is summarised into the event log. */
  outputSampleMs?: number
  /**
   * The runs the harnesses keep working whether or not a lane is open on them (`held`), asked when
   * a lane is gone on open: null where none could say. An agent's lane may be only a view of it.
   */
  held?: () => Promise<ReadonlySet<string> | null>
}

export class LaneRegistry {
  private readonly lanes = new Map<string, LaneRecord>()
  /** When each lane's driver was last told somebody used it here. */
  private readonly usedAt = new Map<string, number>()
  private readonly unsubscribes = new Map<string, Array<() => void>>()
  private readonly pending = new Map<string, { bytes: number; timer: NodeJS.Timeout }>()
  private readonly driver: WorkspaceDriver
  private readonly log: EventStore
  private readonly home: string
  private readonly path: string
  private readonly outputSampleMs: number
  private readonly held: (() => Promise<ReadonlySet<string> | null>) | undefined
  private saving: Promise<unknown> = Promise.resolve()
  /** Whether this window has already said that nothing here can give way. */
  private saidNoNice = false

  private constructor(opts: LaneRegistryOptions) {
    this.driver = opts.driver
    this.log = opts.log
    this.home = opts.home
    this.path = opts.path
    this.outputSampleMs = opts.outputSampleMs ?? DEFAULT_OUTPUT_SAMPLE_MS
    this.held = opts.held
  }

  static async open(opts: LaneRegistryOptions): Promise<LaneRegistry> {
    const registry = new LaneRegistry(opts)
    await registry.reconcile()
    return registry
  }

  /**
   * Come back to the lanes that are still there, and be honest about the rest.
   *
   * Surviving is not the same as being reachable. A pid in the process table
   * proves only that something is running; it says nothing about whether this
   * driver can write to it, and a fresh driver knows nothing about a lane it
   * did not open. So the driver is asked, and its answer is the whole answer:
   * a lane it cannot hand back is gone however alive its pid looks. That is
   * the difference between `capabilities.detach` — whether lanes outlive us —
   * and `capabilities.adopt`, whether we can find them again afterwards.
   */
  private async reachable(): Promise<Map<string, LaneHandle>> {
    // Two questions, because they answer different things: `list` is what this
    // driver instance already holds, `adopt` is what it can go and find. A
    // driver that survived in-process answers the first; a brand new one
    // answers the second.
    const found: LaneHandle[] = []
    for (const ask of [
      () => this.driver.list(),
      () => (this.driver.capabilities.adopt ? this.driver.adopt({}) : Promise.resolve([])),
    ]) {
      // A driver that cannot answer is a driver with nothing running, and
      // reporting that as an error on open would put a stack trace between you
      // and an empty workbench.
      found.push(...(await ask().catch(() => [])))
    }
    return new Map(found.map((handle) => [handle.id as string, handle]))
  }

  private async reconcile(): Promise<void> {
    const reachable = await this.reachable()
    const parsed = LaneFile.safeParse(await readJson(this.path))
    // Asked once, and only when a lane went with the window: what its harness still holds.
    let held: Promise<ReadonlySet<string> | null> | null = null
    const heldNow = () => {
      held ??= (this.held?.() ?? Promise.resolve(null)).catch(async (err: Error) => {
        // Said, and every lane gone is then said as the driver has it: nothing taken for held.
        await this.log.append({
          type: 'warning',
          detail: { message: `could not ask which agents their host still holds: ${err.message}` },
        })
        return null
      })
      return held
    }
    for (const stored of parsed.success ? parsed.data.lanes : []) {
      // A lane file outlives the harness that wrote it. Heal a retired name as
      // config does, so every later stop or reopen asks the adapter there is;
      // the save below writes it back. Journal history keeps its own name.
      const lane = stored.harness ? { ...stored, harness: harnessNow(stored.harness) } : stored
      const handle = reachable.get(lane.id)
      reachable.delete(lane.id)
      if (!handle && forgettable(this.home, lane)) continue
      // Keep the stored spec when the lane is gone: it is how `relaunch` puts
      // the work back. When it is here, the driver's handle is fresher.
      const record: LaneRecord = handle
        ? {
            ...lane,
            // The handle remembers the line the lane was opened with, opening
            // instruction and all.
            // What was written down is the line to come back on, so that is
            // the one kept; everything else about the lane is the driver's.
            spec: { ...handle.spec, args: lane.spec.args },
            pid: handle.pid,
            title: handle.title,
            alive: handle.alive,
          }
        : // Alive when the file was last written and gone now: the window closed on it.
          { ...lane, alive: false, ...(lane.alive ? { lost: true } : {}) }
      this.lanes.set(lane.id, record)
      if (record.alive) await this.readopt(record)
      else if (lane.alive) {
        await this.log.append({
          type: 'lane_exited',
          lane: lane.id,
          task: lane.task,
          detail: {
            reason:
              lane.kind === 'agent' && (await heldNow())?.has(lane.id)
                ? HELD_ON
                : this.lostReason(),
            pid: lane.pid,
          },
        })
      }
    }

    // Lanes the driver knows and we do not: opened by another window, or ours
    // from before the registry file was lost. The id carries the task, so
    // nothing about them has to be guessed.
    for (const handle of reachable.values()) {
      if (handle.alive) await this.readopt(adoptedRecord(handle))
    }
    await this.save()
  }

  /**
   * Take up a lane that was already running. Journalled either way: whether
   * the file knew about it changes nothing about what happened, which is that
   * work carried on while nobody was watching and is being watched again now.
   */
  private async readopt(record: LaneRecord): Promise<void> {
    this.lanes.set(record.id, record)
    this.watch(record)
    await this.log.append({
      type: 'lane_adopted',
      lane: record.id,
      task: record.task,
      detail: { command: record.spec.command, cwd: record.spec.cwd, pid: record.pid },
    })
  }

  private lostReason(): string {
    return this.driver.capabilities.detach
      ? 'gone: the driver could not find it again'
      : 'gone: lanes do not outlive Tade under this driver'
  }

  /**
   * How far this lane gives way to the window, and a word when it cannot.
   *
   * Said once a window, because a machine with no `nice` has no `nice` all
   * day and a line per agent would be noise rather than news — and said at
   * all, because the alternative is a setting somebody turned on that does
   * nothing and never says so.
   */
  private lowerBy(req: SpawnRequest): GivesWay {
    const way = givesWay(req.kind, req.giveWay ?? 0)
    if (way.problem && !this.saidNoNice) {
      this.saidNoNice = true
      void this.log.append({ type: 'warning', detail: { message: way.problem } }).catch(() => {})
    }
    return way
  }

  async spawn(req: SpawnRequest): Promise<LaneRecord> {
    if (this.lanes.get(req.id)?.alive) throw new Error(`lane already running: ${req.id}`)
    // Lowered here and written down nowhere, for the reason an opening
    // instruction is: what is stored has to be the line that says what is
    // running — `lane.spec.command` is read as the harness's name where a
    // lane has none (`laneSignal`) — and the setting can change under a lane
    // that is already up. So the wrapper is re-decided at every launch and
    // the kind is what decides, not the caller.
    const line = { command: req.command, args: [...(req.args ?? []), ...(req.opening ?? [])] }
    // The opening is the line's last argument, which a setup cut short at its
    // deadline is said before (`setupLine`).
    const prepared = req.before
      ? setupLine({
          ...(process.platform === 'win32' ? { held: inJob(scriptShell(), ['-c']) } : {}),
          ...req.before,
          node: lastingNode(),
          line,
          opening: (req.opening?.length ?? 0) > 0,
        })
      : line
    const launched = lowered(prepared, this.lowerBy(req))
    const spec: LaneSpec = {
      id: req.id,
      cwd: req.cwd,
      ...launched,
      ...(req.env ? { env: req.env } : {}),
      ...(req.cols ? { cols: req.cols } : {}),
      ...(req.rows ? { rows: req.rows } : {}),
      ...(req.title ? { title: req.title } : {}),
    }
    const handle = await this.driver.open(spec)
    const before = this.lanes.get(req.id)
    const record: LaneRecord = {
      id: req.id,
      task: req.task,
      kind: req.kind,
      // Without what was said once: the spec is how to come back to this
      // lane, and a relaunch that repeated the opening instruction would set
      // an agent off on work it has already done.
      spec: { ...handle.spec, command: req.command, args: req.args ?? [] },
      pid: handle.pid,
      startedAt: handle.startedAt,
      ...(req.openedAt !== undefined ? { openedAt: req.openedAt } : {}),
      title: handle.title,
      alive: true,
      exitCode: null,
      lastOutputAt: null,
      ...(req.harness ? { harness: req.harness } : {}),
      ...(req.account ? { account: req.account } : {}),
    }
    this.lanes.set(req.id, record)
    this.watch(record)
    try {
      await this.log.append({
        type: 'lane_opened',
        lane: req.id,
        task: req.task,
        detail: { command: spec.command, args: spec.args, cwd: spec.cwd, pid: handle.pid },
      })
      await this.save()
    } catch (err) {
      throw await this.takeBack(record, before, err as Error)
    }
    return record
  }

  /**
   * A lane that opened and could not be written down is closed again, and what
   * was known under its id before stands: whoever asked hears that it did not
   * start, so nothing may be running. Left up, 54 agents on a full disk worked
   * unseen while the journal said each had stopped and the queue held each as
   * never started, none counted against `max_parallel`.
   *
   * The error to throw is handed back, carrying whatever went wrong in here
   * beside the failure that brought it here rather than in its place: writing
   * this down may well fail too, the journal and the file being what just did.
   * A lane that would not close is still running, so it stays listed as alive.
   */
  private async takeBack(
    record: LaneRecord,
    before: LaneRecord | undefined,
    err: Error,
  ): Promise<Error> {
    const id = record.id as LaneId
    try {
      await this.driver.close(id)
    } catch (closing) {
      return new Error(`${err.message}; its lane is still running: ${(closing as Error).message}`)
    }
    this.flushOutput(id)
    record.alive = false
    for (const un of this.unsubscribes.get(id) ?? []) un()
    this.unsubscribes.delete(id)
    if (before) this.lanes.set(id, before)
    else this.lanes.delete(id)
    try {
      await this.log.append({ type: 'lane_closed', lane: id, task: record.task })
      await this.save()
    } catch (writing) {
      return new Error(
        `${err.message}; its lane was closed, which could not be written down: ${(writing as Error).message}`,
      )
    }
    return err
  }

  /**
   * Relaunch a lane from its stored spec, after it went away. Nothing is said
   * to it: the stored spec is the line that reattaches, so an agent comes
   * back to its conversation rather than being told its first instruction
   * again.
   *
   * It is put back at full priority, and that is the safe direction rather
   * than an oversight: how much a lane gives way is not written down
   * (`spawn`), and nothing that gives way comes back this way — an agent is
   * put back through `reopenAgent`, which starts it again with whatever the
   * setting says now.
   */
  async relaunch(id: LaneId): Promise<LaneRecord> {
    const record = this.require(id)
    if (record.alive) return record
    return this.spawn({
      id,
      task: record.task,
      kind: record.kind,
      cwd: record.spec.cwd,
      // A Node in a keg upgraded since is the keg's link now (`revivedCommand`).
      command: revivedCommand(record.spec.command),
      args: record.spec.args,
      ...(record.spec.env ? { env: record.spec.env } : {}),
      ...(record.spec.cols ? { cols: record.spec.cols } : {}),
      ...(record.spec.rows ? { rows: record.spec.rows } : {}),
      ...(record.harness ? { harness: record.harness } : {}),
      ...(record.account ? { account: record.account } : {}),
      title: record.title,
    })
  }

  list(task?: string): LaneRecord[] {
    const all = [...this.lanes.values()]
    const mine = task ? all.filter((l) => l.task === task) : all
    return mine.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  get(id: LaneId): LaneRecord | null {
    return this.lanes.get(id) ?? null
  }

  attachCommand(id: LaneId, options?: AttachOptions): string {
    this.require(id)
    return this.driver.attachCommand(id, options)
  }

  async write(id: LaneId, data: Uint8Array): Promise<void> {
    this.requireAlive(id)
    await this.driver.write(id, data)
  }

  async capture(id: LaneId, lines: number, styled = false): Promise<string> {
    this.requireAlive(id)
    return this.driver.capture(id, { lines, ...(styled ? { styled } : {}) })
  }

  /** A stretch of a lane's lines, the newest or further back, with its screen's numbers. */
  async piece(id: LaneId, opts: PieceOptions): Promise<Piece> {
    this.requireAlive(id)
    return this.driver.piece(id, opts)
  }

  /** How far back that lane can be read, where typing appears, and whose the scrolling is. */
  async screen(id: LaneId): Promise<LaneScreen> {
    this.requireAlive(id)
    return this.driver.screen(id)
  }

  /** Turn the wheel over a lane, for a program that scrolls itself. */
  async wheel(id: LaneId, turn: WheelTurn): Promise<void> {
    this.requireAlive(id)
    await this.driver.wheel(id, turn)
  }

  /** Tell a lane what the pointer did, for a program that answers it itself. */
  async point(id: LaneId, report: PointerReport): Promise<void> {
    this.requireAlive(id)
    await this.driver.point(id, report)
  }

  /** Hand a lane pasted text, wrapped only where its program turned bracketed paste on. */
  async paste(id: LaneId, text: string): Promise<void> {
    this.requireAlive(id)
    await this.driver.paste(id, text)
  }

  /** Tell a lane whether it has the window's keyboard, where its program asked to be told. */
  async keyboard(id: LaneId, has: boolean): Promise<void> {
    this.requireAlive(id)
    await this.driver.keyboard(id, has)
  }

  /** Whether a lane's program has taken the whole screen (the alternate screen), as it is now. */
  async fullScreen(id: LaneId): Promise<boolean> {
    this.requireAlive(id)
    return this.driver.fullScreen(id)
  }

  async resize(id: LaneId, cols: number, rows: number, options: ResizeOptions = {}): Promise<void> {
    this.requireAlive(id)
    await this.driver.resize(id, cols, rows, options)
    const record = this.require(id)
    record.spec = { ...record.spec, cols, rows }
    await this.save()
  }

  /**
   * Somebody used this lane where Tade draws it, so it is the size it is drawn
   * at here (`ResizeOptions.used`). Only where another terminal can be on it at
   * all, and at most once every `USED_MS`, because it is asked on every key.
   */
  async used(id: LaneId): Promise<void> {
    if (!this.driver.capabilities.remoteAttach) return
    // Typed at as it ended: no size to be, and no trouble.
    const record = this.lanes.get(id)
    if (!record?.alive) return
    const { cols, rows } = record.spec
    const now = Date.now()
    if (!cols || !rows || now - (this.usedAt.get(id) ?? 0) < USED_MS) return
    this.usedAt.set(id, now)
    await this.driver.resize(id, cols, rows, { used: true })
  }

  /** Raise this lane on screen, for a driver whose lanes are real windows. */
  async focus(id: LaneId): Promise<void> {
    this.requireAlive(id)
    await this.driver.focus(id)
  }

  async setTitle(id: LaneId, title: string): Promise<void> {
    this.requireAlive(id)
    await this.driver.setTitle(id, title)
    this.require(id).title = title
    await this.save()
  }

  onOutput(id: LaneId, listener: (chunk: Uint8Array) => void, opts?: { replay?: boolean }) {
    this.requireAlive(id)
    return this.driver.onOutput(id, listener, opts)
  }

  onExit(id: LaneId, listener: (exit: { code: number | null; signal: number | null }) => void) {
    this.requireAlive(id)
    return this.driver.onExit(id, listener)
  }

  /** Have a lane's record name another account: what its agent goes back to, never what it runs as now. */
  async setAccount(id: LaneId, account: string): Promise<void> {
    this.require(id).account = account
    await this.save()
  }

  async close(id: LaneId): Promise<void> {
    const record = this.lanes.get(id)
    if (!record) throw new LaneNotFoundError(id)
    await this.driver.close(id)
    this.flushOutput(id)
    record.alive = false
    // Closed on purpose: not something to open again behind anyone's back.
    delete record.lost
    for (const un of this.unsubscribes.get(id) ?? []) un()
    this.unsubscribes.delete(id)
    await this.log.append({ type: 'lane_closed', lane: id, task: record.task })
    await this.save()
  }

  /**
   * Close the window. Lanes are left exactly as they are and the file keeps
   * saying they were alive, because next time `reconcile` asks the driver
   * rather than trusting the file.
   */
  async detach(): Promise<void> {
    this.release()
    await this.driver.detach()
    await this.saving
  }

  /** Stop the work, not just the watching. */
  async shutdown(): Promise<void> {
    this.release()
    await this.driver.shutdown()
    await this.saving
  }

  private release(): void {
    // Every sample that is waiting, not every lane that is still listed: a
    // lane can leave the list with a timer still to fire, and that timer
    // outlived the journal it was going to write to. Taken as a list first,
    // because flushing one takes it out of the map being read.
    for (const id of [...this.pending.keys()]) this.flushOutput(id as LaneId)
    for (const id of this.lanes.keys()) {
      for (const un of this.unsubscribes.get(id) ?? []) un()
    }
    this.unsubscribes.clear()
  }

  private watch(record: LaneRecord): void {
    const id = record.id as LaneId
    const stopOutput = this.driver.onOutput(id, (chunk) => {
      record.lastOutputAt = Date.now()
      this.sampleOutput(record, chunk.byteLength)
    })
    const stopExit = this.driver.onExit(id, ({ code, signal }) => {
      record.alive = false
      record.exitCode = code
      // It ended while we watched: that is its own doing, not the window's.
      delete record.lost
      this.flushOutput(id)
      // Nobody is waiting on this, so nobody would catch it either: a lane
      // that ends while the window is closing has a journal that has already
      // gone, and an unhandled rejection out of a driver's callback takes the
      // process down rather than the line it could not write. What is lost is
      // one `lane_exited` about a lane that is lost too.
      void this.log
        .append({ type: 'lane_exited', lane: id, task: record.task, detail: { code, signal } })
        .then(() => this.save())
        .catch(() => {})
    })
    this.unsubscribes.set(id, [stopOutput, stopExit])
  }

  /**
   * Raw output stays in the driver's scrollback; the log records a periodic
   * byte count instead, so a chatty agent can't bloat the journal.
   */
  private sampleOutput(record: LaneRecord, bytes: number): void {
    const current = this.pending.get(record.id)
    if (current) {
      current.bytes += bytes
      return
    }
    const timer = setTimeout(() => this.flushOutput(record.id as LaneId), this.outputSampleMs)
    timer.unref?.()
    this.pending.set(record.id, { bytes, timer })
  }

  private flushOutput(id: LaneId): void {
    const pending = this.pending.get(id)
    if (!pending) return
    clearTimeout(pending.timer)
    this.pending.delete(id)
    const record = this.lanes.get(id)
    // As above: a byte count nobody awaited, and the journal may have closed
    // under it — a sample is the least of what is in there, and never worth
    // the process.
    void this.log
      .append({
        type: 'output',
        lane: id,
        task: record?.task ?? null,
        detail: { bytes: pending.bytes },
      })
      .catch(() => {})
  }

  private require(id: LaneId): LaneRecord {
    const record = this.lanes.get(id)
    if (!record) throw new LaneNotFoundError(id)
    return record
  }

  private requireAlive(id: LaneId): LaneRecord {
    const record = this.require(id)
    if (!record.alive) throw new LaneNotFoundError(`${id} (exited)`)
    return record
  }

  private async save(): Promise<void> {
    const snapshot: z.infer<typeof LaneFile> = {
      version: 1,
      driver: this.driver.id,
      lanes: this.list().map((lane) => ({ ...lane, spec: withoutInherited(lane.spec) })),
    }
    // Whoever asked for a save that failed hears of it. Chained on as it stood, one
    // full disk failed every save after it with the same error, for as long as
    // the window stayed open, and every lane opened since was lost to the next one.
    const write = () => writeJsonAtomic(this.path, snapshot)
    this.saving = this.saving.then(write, write)
    await this.saving
  }
}

/**
 * A lane the registry has no reason left to remember.
 *
 * A dead lane is kept for one thing — its spec, which is how `relaunch` puts
 * the work back — and work whose task is gone cannot be put back. So the rule
 * is the one that was already written, applied at its own edge: nothing is
 * forgotten while there is still a task to put it back into.
 *
 * It is never asked of a lane the driver handed back (that one is alive), nor
 * of one marked `lost`, which is exactly the lane the next window opens again.
 * And it is safe against the thing that makes pruning dangerous here: a dead
 * lane is evidence `deriveState` reads — a task with one is `review` or
 * `failed` where a task with none is `queued` — so forgetting one while its
 * task still exists would quietly rewrite that task's state. A task with no
 * task file has no state derived for it at all, which is what makes this the
 * one place the record can go without changing an answer.
 *
 * 117 of the 136 lanes on the machine this was measured on were dead agents of
 * tasks removed weeks earlier, each carrying a 3 KB relaunch spec: the file
 * goes from 377 KB to 51 KB, and it is rewritten atomically on every lane
 * event.
 */
function forgettable(home: string, lane: LaneRecord): boolean {
  if (lane.alive || lane.lost) return false
  // One place to look, whichever way the task works: its own folder in Tade's
  // home. Anything this cannot read is a task — `existsSync` says false for a
  // path it cannot reach, and a disk that is not mounted must never be read as
  // work that is over. An id `taskDir` refuses is the same answer: a record
  // nobody can place is never one to throw away.
  try {
    return !existsSync(join(taskDir(home, lane.task), 'task.yaml')) && existsSync(lane.spec.cwd)
  } catch {
    return false
  }
}

/**
 * A record for a lane we found rather than opened.
 *
 * Lane ids are `<project>/<task>/<lane>`, which makes them self-describing:
 * an adopted lane can say which task it belongs to without anyone having
 * written that down. The last segment is the kind when it names one, which is
 * what `tade spawn <project>/<task>` produces.
 */
function adoptedRecord(handle: LaneHandle): LaneRecord {
  const parts = (handle.id as string).split('/')
  const tail = parts[2]
  return {
    id: handle.id,
    task: parts.slice(0, 2).join('/'),
    kind: LaneKind.safeParse(tail).data ?? 'shell',
    spec: handle.spec,
    pid: handle.pid,
    startedAt: handle.startedAt,
    title: handle.title,
    alive: handle.alive,
    exitCode: handle.exitCode,
    lastOutputAt: handle.lastOutputAt,
  }
}

async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/**
 * A spec as it is written down: only the environment Tade set, never what the
 * lane inherited from the window. That is everyone's shell environment, API
 * keys and tokens included, and a relaunch inherits it again anyway — drivers
 * lay a spec's env over their own.
 */
export function withoutInherited(
  spec: LaneSpec,
  inherited: NodeJS.ProcessEnv = process.env,
): LaneSpec {
  if (!spec.env) return spec
  const own = Object.fromEntries(
    Object.entries(spec.env).filter(([key, value]) => inherited[key] !== value),
  )
  const { env: _, ...rest } = spec
  return Object.keys(own).length > 0 ? { ...rest, env: own } : rest
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const tmp = join(dirname(path), `.${Date.now()}-${process.pid}.tmp`)
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, path)
}

export type { LaneHandle }
