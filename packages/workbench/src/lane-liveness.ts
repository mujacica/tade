import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  AgentSignal,
  Lane,
  LivenessProbe,
  LivenessTable,
  TaskId,
  TurnState,
  Wrote,
} from '@tade/core'
import type { WorkerHandle } from '@tade/harnesses-core'
import { LaneRecord } from './registry.ts'
import type { PendingApproval, UpInLane } from './workers.ts'

// Turns what Tade is holding — lanes it opened, agents it supervises — into
// the liveness signals `tade status` derives task state from.

export function laneSignal(lane: LaneRecord, turn: TurnState = 'unknown'): AgentSignal {
  return {
    source: 'lane',
    provider: lane.harness ?? basename(lane.spec.command),
    sessionId: lane.id,
    alive: lane.alive,
    lastActivityAt: lane.lastOutputAt ?? lane.startedAt,
    // A PTY lane cannot tell a running turn from a finished one — its screen
    // changes either way — so what the agent itself said decides, when it has.
    turn: lane.alive ? turn : 'idle',
    pendingPermissions: [],
    consecutiveFailures: 0,
    exitCode: lane.exitCode,
  }
}

/**
 * A supervised run. Approvals waiting on a human become pending permissions,
 * which is what turns a task `blocked` instead of leaving it looking busy — and
 * so does what it has up in its own lane (`upInLane`), a yes/no or a question
 * only somebody there can answer, though its turn is still running.
 */
export function runSignal(
  handle: WorkerHandle,
  pending: PendingApproval[],
  turn: TurnState = 'unknown',
  upInLane: UpInLane | null = null,
): AgentSignal {
  const waiting = pending.filter((p) => p.run === handle.run)
  const held = waiting.map((p) => p.summary)
  return {
    source: 'run',
    provider: handle.harness ?? 'pi',
    sessionId: handle.run,
    ...(handle.sessionId ? { conversation: handle.sessionId } : {}),
    alive: true,
    lastActivityAt: waiting[0]?.at ?? handle.startedAt,
    turn,
    pendingPermissions: upInLane === null ? held : [...held, inLaneSaid(upInLane)],
    consecutiveFailures: 0,
    exitCode: null,
  }
}

/**
 * What is up in a lane, as a pending permission's words: which of the two it is
 * comes first, so a page can say *Answer* of a question and *permission* of a
 * yes/no (`laneAsked` in the Desk's `words.js`).
 */
export function inLaneSaid(up: UpInLane): string {
  return `${up.form ? 'a question' : 'a yes/no'} in its lane: ${up.asks}`
}

/** What a workbench can tell us about who is working. */
export interface RunningWork {
  lanes(task?: string): LaneRecord[]
  runs(): WorkerHandle[]
  pendingApprovals(task?: string): PendingApproval[]
  /** Whether a run is in the middle of a turn, as its agent said. */
  turnOf?(run: string): TurnState
  /** What a run has up in its own lane for a person, or null for nothing. */
  upInLaneOf?(run: string): UpInLane | null
  /** What each task's agent wrote while this window watched (`Doings`). */
  readonly workers?: { wrote(): ReadonlyMap<string, readonly Wrote[]> }
}

export function livenessFrom(work: RunningWork): LivenessProbe {
  return {
    async lanes(task: TaskId): Promise<AgentSignal[]> {
      // Status never throws, so neither does this.
      const lanes = safely(() => work.lanes(task), [] as LaneRecord[])
      const runs = safely(() => work.runs(), [] as WorkerHandle[])
      const pending = safely(() => work.pendingApprovals(task), [] as PendingApproval[])
      // An agent's lane and its run are one agent: its id names both.
      const turn = (run: string) => safely(() => work.turnOf?.(run) ?? 'unknown', 'unknown')
      const up = (run: string) => safely(() => work.upInLaneOf?.(run) ?? null, null)
      return [
        ...lanes.filter((l) => l.kind === 'agent').map((l) => laneSignal(l, turn(l.id))),
        ...runs
          .filter((r) => r.task === task)
          .map((r) => runSignal(r, pending, turn(r.run), up(r.run))),
      ]
    },

    async records(task: TaskId): Promise<Lane[]> {
      return safely(() => work.lanes(task), [] as LaneRecord[]).map(asLane)
    },

    async wrote(task: TaskId): Promise<Wrote[]> {
      return [...(wroteBy(work).get(task) ?? [])]
    },
  }
}

/** What every task's agent wrote, or nothing where the work cannot say. Never throws. */
function wroteBy(work: RunningWork): ReadonlyMap<string, readonly Wrote[]> {
  return safely(() => work.workers?.wrote() ?? new Map(), new Map<string, readonly Wrote[]>())
}

/**
 * Everything `livenessFrom` would answer, for every task that has a lane or a
 * run, asked once: what the window sends with a look at status, which runs in
 * a process that cannot ask the registry itself. Asked through the probe
 * rather than beside it, so the two can never answer differently.
 */
export async function livenessTableFrom(work: RunningWork): Promise<LivenessTable> {
  const probe = livenessFrom(work)
  const wrote = wroteBy(work)
  const tasks = new Set([
    ...safely(() => work.lanes(), [] as LaneRecord[]).map((lane) => lane.task),
    ...safely(() => work.runs(), [] as WorkerHandle[]).map((run) => run.task),
    // An agent that has stopped left its hunks where they were.
    ...wrote.keys(),
  ])
  const table: LivenessTable = {}
  for (const task of tasks) {
    const files = wrote.get(task) ?? []
    table[task] = {
      lanes: await probe.lanes(task),
      records: (await probe.records?.(task)) ?? [],
      ...(files.length > 0 ? { wrote: [...files] } : {}),
    }
  }
  return table
}

/**
 * Liveness for someone who is not holding the workbench — `tade status` in
 * another terminal while the window is open.
 *
 * It reads the registry file and checks the pids, which is a different
 * question from the one `reconcile` asks and so takes different evidence: this
 * wants to know whether an agent is working, not whether we could drive it if
 * we tried. A running pid answers the first and not the second.
 *
 * Whether an agent is mid-turn is what its run said, as the journal has it
 * (`turnsFrom`), handed in by whoever read the journal: a lane alone cannot
 * say, and without it every live agent — one that has finished included — is
 * `working`.
 */
export async function laneLivenessFromFile(
  home: string,
  turns: ReadonlyMap<string, TurnState> = new Map(),
): Promise<LivenessProbe> {
  const lanes = await readLanes(join(home, 'lanes.json'))
  const live = lanes.map((lane) =>
    lane.alive && running(lane.pid) ? lane : { ...lane, alive: false },
  )
  const of = (task: TaskId) => live.filter((l) => l.task === task)
  return {
    async lanes(task: TaskId): Promise<AgentSignal[]> {
      return of(task)
        .filter((l) => l.kind === 'agent')
        .map((lane) => laneSignal(lane, turns.get(lane.id)))
    },
    async records(task: TaskId): Promise<Lane[]> {
      return of(task).map(asLane)
    },
  }
}

function asLane(lane: LaneRecord): Lane {
  return {
    id: lane.id,
    kind: lane.kind,
    alive: lane.alive,
    pid: lane.pid,
    lastOutputAt: lane.lastOutputAt,
    // The escape hatch that works whatever the driver is.
    attach: `tade attach ${lane.id}`,
  }
}

async function readLanes(path: string): Promise<LaneRecord[]> {
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as { lanes?: unknown }
    // A registry file we cannot read is an empty one: status degrades, never
    // throws, and a half-written file is not worth a stack trace.
    return LaneRecord.array().safeParse(raw.lanes).data ?? []
  } catch {
    return []
  }
}

function running(pid: number | null): boolean {
  if (pid === null) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function safely<T>(call: () => T, fallback: T): T {
  try {
    return call()
  } catch {
    return fallback
  }
}
