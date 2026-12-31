import type { TaskState } from './model.ts'
import { IDLE_REASON, onlyLimited, STOPPED_REASON } from './state.ts'

/**
 * What an agent is doing, as its mark says at a glance: working right now,
 * idle with its session open, waiting on you, failed, finished, not running,
 * or parked.
 *
 * **Finished is `task_done` and nothing else** (and a merge, which cannot be
 * taken back). An agent that stopped — on purpose or not — before anything
 * said it was finished is `stopped`, never `done`, however clean its work.
 *
 * **One rule for every surface.** The window draws it beside every agent, and
 * the away view carries the window's own answer on each task row rather than
 * deriving one of its own: a phone that read `deriveState`'s `blocked` where
 * the window reads `done` drew every finished agent as one wanting you.
 */
export const AGENT_MARKS = [
  'working',
  'idle',
  'needs-you',
  'failed',
  'done',
  'stopped',
  'parked',
] as const
export type AgentMark = (typeof AGENT_MARKS)[number]

/** What a mark is read from: an agent's state and why, and whether anything waits on you. */
export interface Marked {
  state: TaskState
  reason?: string
  /** An approval is waiting on it. */
  waiting?: boolean
  approval?: object | null
  /** The journal says it is finished (`task_done`), out of the **whole** journal. */
  finished?: object | null
  queued?: { state: { kind: string } } | null
  /** Its agent's live lane, where the caller knows: `null` is none running. */
  lane?: string | null
}

export function markOf(pane: Marked): AgentMark {
  // Held queued work is a decision nobody has made yet, like an approval.
  if (pane.waiting || pane.approval || pane.queued?.state.kind === 'held') return 'needs-you'
  // Finished is what its rule says, or what someone said: an agent that ended
  // its turn after saying so is done, not idle. Put back to work, it is working.
  if (pane.finished && pane.state !== 'working' && pane.state !== 'parked') return 'done'
  switch (pane.state) {
    case 'working':
      return 'working'
    // Stopped on purpose with nothing done is stopped, which is nobody's to look at.
    case 'failed':
      return pane.reason === STOPPED_REASON ? 'stopped' : 'failed'
    case 'parked':
      return 'parked'
    // Landed: nothing anybody does now unmerges it.
    case 'merged':
      return 'done'
    // Its turn is over with work to look at, and nothing said it is finished:
    // never the done mark, which is what the window's `×` removes in one press
    // and what `X` closes. Stopped before it finished, it is drawn as stopped
    // beside Start agent, which picks its conversation back up; still running
    // and between turns, it is idle.
    case 'review':
      return pane.lane ? 'idle' : 'stopped'
    // Its turn is over. Only waiting to be told something is not a decision to make.
    case 'blocked':
      return pane.reason === IDLE_REASON || onlyLimited(pane.reason) ? 'idle' : 'needs-you'
    default:
      return 'stopped'
  }
}
