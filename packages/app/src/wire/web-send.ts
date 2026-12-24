import {
  type AgentLane,
  byOf,
  type From,
  Moved,
  NotOffered,
  NotThere,
  type Outcome,
  type TaskFacts,
} from '@tade/web'
import { NEVER_TOLD } from '../away.ts'
import { agentLaneOf } from '../away-lifecycle.ts'
import { type ActingDeps, after } from './web-acting.ts'

// The one door Send all on a page goes through (`review`, `annotate`): the
// message said to a task's agent while it runs, by `steer`'s door — and where
// it has stopped, finished work included, the message it is opened again with,
// where it left off (`Agents.tellReopening`).
//
// **Only an agent that was told something before is opened**, read off the
// journal at the act: one never told anything would take the comments for its
// first instruction and start the work, which is `start`'s to do. And only a
// paired device's act reaches here — a share's reader has no door to either
// verb (`shared.ts`), so what a reader wrote opens nothing.

/** What saying it needs of the window. */
export interface SendDeps extends Pick<ActingDeps, 'steering'> {
  tade: Pick<ActingDeps['tade'], 'steerAgent' | 'lanes' | 'events'>
  lifecycle: Pick<ActingDeps['lifecycle'], 'agents'>
}

/** `message`, said to `task`'s agent as `count` (`2 comments`), and what the page is answered. */
export async function sendTo(
  deps: SendDeps,
  task: string,
  facts: TaskFacts,
  from: From,
  message: string,
  count: string,
): Promise<Outcome> {
  const how = deps.steering(task)
  if (facts.agents > 0 && how.how !== null) {
    try {
      await deps.tade.steerAgent(task, message)
    } catch (err) {
      throw new Moved(err instanceof Error ? err.message : String(err), after(facts))
    }
    return {
      did: true,
      rev: after(facts),
      said: how.how === 'now' ? `sent its agent ${count}` : `sent its agent ${count}, ${how.how}`,
    }
  }
  // Running, and its harness takes no message: nothing to open, and nothing goes.
  if (laneNow(deps, task) === 'running') throw new NotOffered(how.why)
  let came: Awaited<ReturnType<ReturnType<SendDeps['lifecycle']['agents']>['tellReopening']>>
  try {
    came = await deps.lifecycle.agents().tellReopening(task, message, byOf(from))
  } catch (err) {
    throw new Moved(
      err instanceof Error ? err.message : String(err),
      await revNow(deps, task, facts),
    )
  }
  if (came === 'untold') throw new NotOffered(NEVER_TOLD)
  if (came === 'nowhere') throw new NotThere(`the window does not know where ${task} works`)
  if (came === 'busy') throw new Moved(`${task}'s agent is being opened already`, after(facts))
  return {
    did: true,
    rev: await revNow(deps, task, facts),
    said:
      came === 'told'
        ? `sent its agent ${count}`
        : `opened its agent where it left off, and sent it ${count}`,
  }
}

/** The revision after an act that may have opened its agent: its lane and starts as they are now. */
async function revNow(deps: SendDeps, task: string, facts: TaskFacts): Promise<string> {
  const starts = (await deps.tade.events({ types: ['run_started'], task })).length
  return after(facts, { lane: laneNow(deps, task), starts })
}

/** The task's own agent lane as the registry holds it **now**. */
function laneNow(deps: SendDeps, task: string): AgentLane {
  return agentLaneOf({ id: task, lanes: deps.tade.lanes(task) })
}
