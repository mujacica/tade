import type { BackgroundWork, LaneId, TaskId } from '@tade/core'
import type { RunId, WorkerHandle } from '@tade/harnesses-core'
import type { Doing, TurnEnd } from './doing.ts'
import type { LaneRecord } from './registry.ts'

// Agents a Tade Server holds (design §6.2, §7): in boxes on its nodes, never
// on the machine holding the workbench, whose orchestrator has no shell and
// which runs no agent code.
//
// **One way to a box's lanes.** The node holds every lane in a box as a
// terminal of its own viewing the agent (`node/src/lanes.ts`), supervises the harness there
// with the harness's own adapter, and carries a lane to whoever opens it over
// `tade/1` (`Nodes.open`). So the workbench does not open a lane for one of
// these, or supervise it, or drive it through a `WorkspaceDriver` of its own:
// a master-side driver would be handed the host adapter's launch line only to
// throw it away, and would be a second way to reach the same lanes. What the
// workbench keeps is the start and the stop, and which of its tasks it started
// in a box, so the queue's room and `runs()` count them as working.
//
// **A boxed agent is a full agent all the same**: told Tade's agent prompt and
// lent its tools (`told`, whose calls come back to run here —
// `Workbench.answerAgentTool`), working in a checkout of its task's repository
// on its branch (`repo`), steered and answered through its node (`steer`,
// `answer`), brought back to the conversation its box keeps (`reopen`), and
// read as its node tells it (`doingOf`) — until its node says it ended
// (`onEnded`), which ends its run here and frees its room.
//
// **Its work is brought back**: its box's checkout is gone with its box, so
// its branch is fetched out of it into the project's repository after every
// turn it ends, when it ends, and before its box is stopped
// (`Workbench.bringBack`, `onSettled`, `workdirOf`).

/**
 * One file or folder of this machine's carried into a box (`carried.ts`): its
 * name, and its files, each as text or, where it is not text, as base64.
 */
export interface BoxedCarried {
  name: string
  kind: 'file' | 'folder'
  files: { path: string; text?: string; base64?: string }[]
}

/**
 * What a boxed agent is told and lent: its instructions, the tool list its
 * harness registers, as text, and what an agent on the host is given by path
 * — skills, native extension modules, MCP configs without their keys —
 * carried in, which its box sees read-only.
 */
export interface BoxedTold {
  instructions?: string
  tools?: string
  skills?: BoxedCarried[]
  extensions?: BoxedCarried[]
  mcp?: string[]
  /** What Tade writes in its requests does not name Tade (`WorkerExtras.plain`). */
  plain?: true
}

/** The task's repository, as its box checks it out. */
export interface BoxedRepo {
  /** The project's own repository: a path on this machine, or an `https://` address. */
  from: string
  /** `tade/<name>`: the task's branch, made at `base` where the repository has none. */
  branch: string
  base: string
  author?: { name: string; email: string }
  /**
   * What every commit made in it ends with — `Co-authored-by:`, `Tade-Session:`, `Tade-Task:` —
   * where the server's GitHub App pushes its work (`server-github.ts`).
   */
  trailers?: string[]
}

export interface BoxedStart {
  task: string
  harness: string
  /** The provider its route names, which the server turns into a box's route. */
  provider?: string
  /** The opening instruction, said once, at this launch. */
  prompt: string
  model?: string
  /**
   * The route's fallback model, spelled as `model` is, to move to when the
   * first refuses on content policy — handed only where the harness declares
   * it does (`capabilities.refusalFallback`), as a lane's is.
   */
  fallback?: string
  /** What it is told and lent, composed once its box says where it works. */
  told?: (workdir: string | null) => Promise<BoxedTold>
  repo?: BoxedRepo
  /** What its agent may spend in its whole life, in dollars: the proxy refuses its calls past it. */
  budgetUsd?: number
  /** The minutes its agent may work before the proxy refuses its calls (`GIVE_UP`). */
  capMinutes?: number
  /** The model calls its agent may make in its whole life, where a person raised the cap (`TaskFile.calls`). */
  calls?: number
  /**
   * The labels the node it goes on must carry (`TaskFile.needs`): the
   * router's `Want.labels`. A start no node meets throws the router's sentence.
   */
  needs?: readonly string[]
}

/** A boxed agent as its node last told it: what a host agent's supervisor would say of one. */
export interface BoxedDoing {
  task: string
  startedAt: number
  turn: 'running' | 'idle' | 'unknown'
  did: Doing[]
  ends: TurnEnd[]
  /** What it left running past its turn; absent where its harness, or its node, cannot say. */
  background?: BackgroundWork[]
}

/** Why a boxed agent is offered no skill by name: its files are its node's to read. */
/** Why a picture cannot go with words to an agent in a box: it is kept on this machine, and the box is not. */
export const PICTURES_IN_BOX =
  'a picture cannot be sent to an agent that works in a box yet: say in words what it shows'

/**
 * What a boxed agent is told where pictures came with its first words. It is started all the same:
 * what is attached goes with every start its orchestrator makes while answering, so a refusal
 * would leave no way to start it.
 */
export const PICTURES_NOT_SEEN =
  'Pictures came with this that you cannot see: they cannot be opened from your box yet. Where what they show matters and is not said above, ask.'

/** And what whoever started it is told. */
export const STARTED_WITHOUT_PICTURES =
  'it was started without the pictures attached, which an agent in a box cannot be sent yet: tell it in words what they show'

export const SKILLS_IN_BOX = 'a skill cannot be called by name in an agent that works in a box yet'

/** Why a part of a boxed agent cannot be reached, where whatever holds the boxes offers no way to it. */
export const NOT_FROM_HERE =
  'is not reached from here: whatever holds these boxes offers no way to it'

export interface BoxedAgents {
  /** A task's agent started in a box: where it runs. Throws, in words, where it could not. */
  start(agent: BoxedStart): Promise<{ node: string; box: string; lane: string }>
  /** A task's agent stopped and its box gone; false where nothing held it. */
  stop(task: string): Promise<boolean>
  /**
   * Why no agent can start in a box now — no node linked — in words the
   * queue holds its work with (`QueueFacts.nowhere`); null where one can.
   * Asked on every look, so it must answer from what is held, at once.
   */
  nowhere?(): string | null
  /**
   * Why no node can take work that needs these labels now — the router's
   * sentence, naming each node and what it lacks — or null where one can.
   * Asked on every look of queued work that needs any, so it answers from what
   * is held, at once. Absent, nothing here places by label.
   */
  unmet?(needs: readonly string[]): string | null
  /** A task's agent brought back to the conversation its box keeps, told nothing. Throws where no box keeps it. */
  reopen?(agent: {
    task: string
    model?: string
    fallback?: string
    told?: BoxedStart['told']
  }): Promise<{ node: string; box: string; lane: string }>
  /**
   * Whether something holds a task's box, and so the conversation it keeps:
   * what decides that work started again — after a server restarted — is
   * come back to (`reopen`) rather than told its instruction a second time.
   */
  holds?(task: string): Promise<boolean>
  /** Words said to a task's agent, into its turn; `now`, read at once (`steerAgent`). */
  steer?(task: string, message: string, opts?: { now?: boolean }): Promise<void>
  /** What a task's agent was steered and has not read yet, read now (`hurryAgent`). */
  hurry?(task: string): Promise<void>
  /** A task's agent's turn ended once the calls it is in have ended (`pauseAgent`). */
  pause?(task: string): Promise<void>
  /**
   * What a task's running agent may now spend in its whole life, handed to
   * its box's proxy (design §12.4's "+$10"). Throws where nothing holds its box.
   */
  budget?(task: string, budgetUsd: number): Promise<void>
  /**
   * How many model calls a task's running agent may make in its whole life, handed to its box's
   * proxy (`calls_raised`). Throws where nothing holds its box.
   */
  calls?(task: string, calls: number): Promise<void>
  /** A task's agent as its node last told it; null where none told. */
  doingOf?(task: string): BoxedDoing | null
  /** Every boxed agent as its node last told it. */
  doings?(): BoxedDoing[]
  /** Told of each task whose boxed agent ended by itself. Returns the way to stop. */
  onEnded?(listener: (task: string) => void): () => void
  /**
   * Told of each task whose boxed agent ended a turn, or ended: its work in
   * its box may have moved (`Workbench.bringBack`). Returns the way to stop.
   */
  onSettled?(listener: (task: string) => void): () => void
  /**
   * Where a task's agent works in its box — its checkout, the same path
   * inside and out — as whatever holds the box says; null where nothing does.
   */
  workdirOf?(task: string): Promise<string | null>
  /**
   * One page of a boxed agent's own work, read where its record is — on the
   * node beside its box — as the JSON of a `WorkPage`: how its older history
   * is paged on a master whose disk holds none of it. Absent where whatever
   * holds the boxes reads none; it then says so rather than an empty page.
   */
  work?(
    task: string,
    ask: { record: string | null; before: number | null; after: number | null; limit: number },
  ): Promise<string>
  /**
   * A task's branch carried out of its box as a git bundle of the commits
   * `have` lacks, into `file`, where its box's checkout is on another machine
   * than this one (`Nodes.carryBack`, over `tade/1`): its path, or null where
   * there is nothing new. Throws, in words, where it cannot be carried.
   */
  carryBack?(
    task: string,
    branch: string,
    have: readonly string[],
    file: string,
  ): Promise<string | null>
  /**
   * A line run to its end in a task's box, in its checkout, by whatever holds
   * the box — inside it, as its user — and how it ended: how a project's own
   * checks are run for an agent in a box, rather than its code run here.
   * Throws where nothing holds the task's box. Must honour `line.signal`:
   * aborted, the line is stopped in the box, and it answers once it has.
   */
  run?(task: string, line: BoxedLine): Promise<BoxedRan>
  /**
   * A port in a task's box served as a preview, behind the desk's sign-in
   * (`tade_preview`, `shown-from-box.ts`): its address. Throws, in words its
   * agent reads, where none can be. Absent where whatever holds the boxes
   * serves none, and then its agents are not lent the tool.
   */
  preview?(task: string, port: number, label?: string): Promise<{ url: string }>
  /** The preview of a port in a task's box taken down; false where none was open. */
  unpreview?(task: string, port: number): Promise<boolean>
  /**
   * Files a task's agent made in its box, by their paths inside its checkout,
   * kept with the task (`tade_record`): their names, and where they play.
   * Absent where whatever holds the boxes keeps none, and then its agents are
   * not lent the tool.
   */
  keep?(
    task: string,
    paths: readonly string[],
    label?: string,
  ): Promise<{ files: string[]; at: string }>
}

/** A line to run in a box (`BoxedAgents.run`). */
export interface BoxedLine {
  /** Run by a shell, as the project writes it. */
  line: string
  /** A folder inside the checkout; the checkout itself unless said. */
  cwd?: string
  /** Stopped past this, and answered as timed out. */
  ms: number
  env?: Readonly<Record<string, string>>
  /** Aborted, the line is stopped in the box, with everything it started there. */
  signal?: AbortSignal
}

/** How a line run in a box ended, and the end of what it printed. */
export interface BoxedRan {
  code: number | null
  timedOut: boolean
  output: string
  /** How many characters were left off the front of `output`. */
  cut: number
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
