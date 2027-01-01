import type { TadeEvent } from './events.ts'
import { JOB_LINES, jobsFrom, jobsRunning } from './jobs.ts'
import { markOf } from './mark.ts'
import {
  BackgroundWork,
  type DoneRule,
  type Project,
  type Task,
  type TaskState,
  type TurnState,
  type Workspace,
} from './model.ts'
import { IDLE_REASON } from './state.ts'

// When a task is finished.
//
// Finishing is recorded, not worked out again each time it is asked: an agent
// says so, a person marks it, or Tade sees the task's own rule met and writes
// that down once. The journal is then the one answer to "is it done" — the same
// from the window, the CLI and the orchestrator, and still true long after the
// agent that did the work is gone.
//
// Pure: events and what can be seen, in; answers, out.

export interface Finished {
  /** When it was recorded. */
  at: string
  /** `agent`, `you`, `orchestrator`, or `rule`. */
  by: string
  /** What was done, in a line, when whoever finished it said. */
  summary: string
}

/** The tasks that have finished, as the journal says: each one's latest word. */
export function finishedFrom(events: readonly TadeEvent[]): Map<string, Finished> {
  const out = new Map<string, Finished>()
  for (const event of events) {
    if (event.type !== 'task_done' || !event.task) continue
    out.set(event.task, {
      at: event.ts,
      by: typeof event.detail.by === 'string' ? event.detail.by : 'unknown',
      summary: typeof event.detail.summary === 'string' ? event.detail.summary : '',
    })
  }
  return out
}

/** A finish as a task's own state: what status answers where `deriveState` can only say its agent is idle. */
export const FINISHED_STATE = 'finished'

/** What an agent asks of a person stands, whatever its task said before it. */
const ASKS = /^(?:wants approval|wants permission|asks you)\b/

/** A task as status answers it: its derived state, or `finished`, and the finish itself. */
export type StatusTask = Omit<Task, 'state'> & {
  state: TaskState | typeof FINISHED_STATE
  finished?: Finished
}

/** A look at everything, as status answers it. */
export type StatusSeen = Omit<Workspace, 'projects'> & {
  projects: (Omit<Project, 'tasks'> & { tasks: StatusTask[] })[]
}

/**
 * Status with what the journal says is finished on it (`heldFinished`'s answer). `deriveState`
 * reads git and processes and no journal, so a finished agent idle at its prompt derives
 * `blocked · agent idle`: answered as that, it had Tade's own orchestrator call finished
 * work stuck. Put back to work it reads working, and one merged stays merged (`markOf`).
 * The summary is on `finished` alone, where a company's boundary takes it off.
 */
export function withFinished(ws: Workspace, finished: ReadonlyMap<string, Finished>): StatusSeen {
  return {
    ...ws,
    projects: ws.projects.map((project) => ({
      ...project,
      tasks: project.tasks.map((task): StatusTask => {
        const done = finished.get(task.id)
        if (!done) return task
        const over =
          task.state !== 'merged' &&
          !ASKS.test(task.reason) &&
          markOf({ state: task.state, reason: task.reason, finished: done }) === 'done'
        return over
          ? { ...task, state: FINISHED_STATE, reason: 'finished', finished: done }
          : { ...task, finished: done }
      }),
    })),
  }
}

/** What Tade can see about a task that its own rule might be met by. */
export interface RuleFacts {
  state: TaskState
  reason: string
  workspace: 'checkout' | 'worktree'
  /** Its agent has ended a turn since it last started: it has done something. */
  worked: boolean
  /** An agent of its is in the middle of a turn now. */
  turning: boolean
  /** An agent of its is alive and between turns: it ended one, and nobody stopped it. */
  idle: boolean
  /** Its forge said the review it opened was merged or closed, since its agent last started (`settledFrom`). */
  settled?: boolean
}

/**
 * Whether a task's rule is met by what can be seen now. Only the rules Tade
 * watches for itself: `said` and `manual` are recorded when they happen, so
 * nothing here can meet them.
 */
export function ruleMet(rule: DoneRule, facts: RuleFacts): boolean {
  switch (rule) {
    case 'idle':
      // A turn that ended waiting on a person's approval is not a job done.
      // Nor is an agent somebody stopped: `review` is also what a stopped
      // agent derives (its work in a shared checkout, or commits on its
      // branch), so it counts only while an agent is there between turns.
      return (
        facts.worked &&
        ((facts.state === 'blocked' && facts.reason === IDLE_REASON) ||
          (facts.state === 'review' && facts.idle))
      )
    case 'committed':
      return facts.worked && facts.workspace === 'worktree' && facts.state === 'review'
    case 'merged':
      // `merged` is ahead of everything in `deriveState`, an agent at work
      // included, so the rule waits for the turn to end: an agent still
      // answering a review or mid-merge is not finished because a branch
      // reads merged under it, and finishing it takes its lane away.
      return facts.state === 'merged' && !facts.turning
    case 'settled':
      // Merged or closed, the forge's word for both (design §8.3): a review
      // closed unmerged leaves nothing for the task to do either. It waits for
      // the turn to end for the same reason `merged` does.
      return facts.settled === true && !facts.turning
    default:
      return false
  }
}

/**
 * Whether each task's agent has ended a turn since it last started, from the
 * journal: a run that started and has said nothing yet has done nothing yet.
 */
export function workedFrom(events: readonly TadeEvent[]): Set<string> {
  const worked = new Set<string>()
  for (const event of events) {
    if (!event.task) continue
    if (event.type === 'run_started') worked.delete(event.task)
    if (event.type === 'turn_done') worked.add(event.task)
  }
  return worked
}

/** What `settledFrom` reads, out of the whole journal: a review may settle long after its agent last spoke. */
export const SETTLED_READS = ['run_started', 'review_settled'] as const

/**
 * The tasks whose review their forge has said is merged or closed since their
 * agent last started, from the journal (`review_settled`). An agent started
 * again after that — somebody reopened the work — has something to do, so the
 * line no longer stands for it, as `workedFrom` forgets a turn.
 */
export function settledFrom(events: readonly TadeEvent[]): Set<string> {
  const settled = new Set<string>()
  for (const event of events) {
    if (!event.task) continue
    if (event.type === 'run_started') settled.delete(event.task)
    if (event.type === 'review_settled') settled.add(event.task)
  }
  return settled
}

/** What a run's turn signals are journalled as, for whoever reads `turnsFrom` out of the file. */
export const TURN_READS = ['run_started', 'turn_started', 'turn_done'] as const

/**
 * Whether each run is in the middle of a turn, from the journal: for whoever
 * cannot ask the workers, as the window does — `tade status` from another
 * terminal or over ssh. Without it every live agent read `working`, a finished
 * one included, while the window drew it done. A run that started and has said
 * nothing since is not in the map: that is `unknown`, never `idle`.
 */
export function turnsFrom(events: readonly TadeEvent[]): Map<string, TurnState> {
  const turns = new Map<string, TurnState>()
  for (const event of events) {
    if (!event.run) continue
    if (event.type === 'run_started') turns.delete(event.run)
    if (event.type === 'turn_started') turns.set(event.run, 'running')
    if (event.type === 'turn_done') turns.set(event.run, 'idle')
  }
  return turns
}

/** A task's job as the work its agent left running. */
export function jobWork(job: { id: string }): BackgroundWork {
  return { kind: 'command', id: job.id, until: null }
}

/** What a run's `background` signals are journalled as, for whoever reads `backgroundFrom`. */
export const BACKGROUND_READS = ['run_started', 'background_work', ...JOB_LINES] as const

/**
 * What each run left running past its turn, from the journal (`background_work`):
 * for whoever cannot ask the workers, as `turnsFrom` is. Without it an idle
 * agent waiting on its tests read waiting on you in `tade status` while the
 * window drew it working. A run started again begins from nothing; a run never
 * said about is not in the map, which is "cannot say", never "nothing running";
 * a line whose work does not parse says nothing. A job its task left running
 * (`Job.task`) is its agent's too, and outlives a run.
 */
export function backgroundFrom(events: readonly TadeEvent[]): Map<string, BackgroundWork[]> {
  const left = new Map<string, BackgroundWork[]>()
  for (const event of events) {
    if (!event.run) continue
    if (event.type === 'run_started') left.delete(event.run)
    if (event.type !== 'background_work') continue
    const work = BackgroundWork.array().safeParse(event.detail.work)
    if (work.success) left.set(event.run, work.data)
  }
  for (const job of jobsRunning(jobsFrom(events))) {
    if (job.task === null) continue
    const run = `${job.task}/agent`
    left.set(run, [...(left.get(run) ?? []), jobWork(job)])
  }
  return left
}
