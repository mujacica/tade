import type { LaneId, TaskId } from '@tade/core'
import type { RunId, WorkerHandle } from '@tade/harnesses-core'
import type { LaneRecord } from './registry.ts'

// Agents a Tade Server holds (design §6.2, §7): in boxes on its nodes, never
// on the machine holding the workbench, whose orchestrator has no shell and
// which runs no agent code.
//
// **One way to a box's lanes.** The node holds every lane in a box with tmux
// running inside it (`@tade/drivers-sandbox`), supervises the harness there
// with the harness's own adapter, and carries a lane to whoever opens it over
// `tade/1` (`Nodes.open`). So the workbench does not open a lane for one of
// these, or supervise it, or drive it through a `WorkspaceDriver` of its own:
// a master-side driver would be handed the host adapter's launch line only to
// throw it away, and would be a second way to reach the same lanes. What the
// workbench keeps is the start and the stop, and which of its tasks it started
// in a box, so the queue's room and `runs()` count them as working.

export interface BoxedStart {
  task: string
  harness: string
  /** The provider its route names, which the server turns into a box's route. */
  provider?: string
  /** The opening instruction, said once, at this launch. */
  prompt: string
  model?: string
}

export interface BoxedAgents {
  /** A task's agent started in a box: where it runs. Throws, in words, where it could not. */
  start(agent: BoxedStart): Promise<{ node: string; box: string; lane: string }>
  /** A task's agent stopped and its box gone; false where nothing held it. */
  stop(task: string): Promise<boolean>
}

/** What `runs()` lists for an agent in a box: its lane is the node's, and its session the box's. */
export function boxedHandle(task: string, lane: string, harness: string, at: number): WorkerHandle {
  return {
    run: lane as RunId,
    task: task as TaskId,
    sessionId: null,
    startedAt: at,
    lane: lane as LaneId,
    harness,
  }
}

/**
 * What a start answers for an agent in a box. No pid — its processes are the
 * box's — and the line it ran is its harness's name, because the line itself
 * was written by its adapter on the node.
 */
export function boxedRecord(
  req: { task: string; cwd: string; harness: string },
  where: { node: string; box: string; lane: string },
  at: number,
): LaneRecord {
  return {
    id: where.lane,
    task: req.task,
    kind: 'agent',
    spec: { id: where.lane, cwd: req.cwd, command: req.harness, args: [] },
    pid: null,
    startedAt: at,
    title: `${req.task} (in ${where.box} on ${where.node})`,
    alive: true,
    exitCode: null,
    lastOutputAt: null,
    harness: req.harness,
  }
}
