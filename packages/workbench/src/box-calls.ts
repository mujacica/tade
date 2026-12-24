import { GIVE_UP } from '@tade/core'
import { type BoxedAgents, NOT_FROM_HERE } from './boxed.ts'
import { readTaskFile, setTaskCalls } from './tasks.ts'

// A task's model-call cap raised by a person: how many calls its agent may make in its whole life
// past the give-up cap (`GIVE_UP.calls`, design §12.6), which a server's egress proxy holds it to.
//
// On ipax, 24 Dec 2026, `tade/roam-search` reached 400 calls and every call after was refused
// with words telling it to stop — correctly, and silently, until it read as a broken
// conversation. The way on was a new task; this is the other: the person says it may go on.
//
// **Only where something holds it to one**, as a budget is (`box-budget.ts`): a cap enforced by a
// box's proxy and nowhere else, so where agents do not run in boxes it is refused. **Raised by a
// person, never by its agent**: the window's press, a device's, or the orchestrator on their own
// words — and written down with who (`calls_raised`). **The box first, then the file**, so a node
// that refused leaves the file saying what the box still holds it to.

/** How many more calls one raise allows: the cap again, once. */
export const RAISE_CALLS = GIVE_UP.calls

/** The most a task file may say (`TaskFile.calls`). */
const MOST_CALLS = 100_000

/** How many calls a task's agent may make where a box holds it to it; null where nothing does. */
export async function callsOf(
  home: string,
  boxed: BoxedAgents | null,
  task: string,
): Promise<number | null> {
  if (!boxed) return null
  const file = await readTaskFile(home, task)
  if (file === null) return null
  return file.calls ?? GIVE_UP.calls
}

/**
 * Raise a task's call cap by `by`: handed to its running agent's box where one holds it, and
 * written in its task file for every box after. Throws, in words, where nothing holds agents to a
 * cap, where there is no such task, past what a task file may say, or where its box refused.
 */
export async function raiseCalls(
  home: string,
  boxed: BoxedAgents | null,
  task: string,
  by: number = RAISE_CALLS,
): Promise<{ calls: number; running: boolean }> {
  if (!boxed)
    throw new Error(
      `${task}'s model calls are not capped here: only a server's boxes hold an agent to a cap`,
    )
  if (!Number.isInteger(by) || by <= 0) throw new Error(`a cap is raised by calls, not ${by}`)
  const was = await callsOf(home, boxed, task)
  if (was === null) throw new Error(`there is no task ${task}`)
  const calls = was + by
  if (calls > MOST_CALLS)
    throw new Error(
      `${task} may make at most ${MOST_CALLS} model calls in all, and ${calls} is more`,
    )
  const running = (await boxed.holds?.(task)) ?? false
  if (running) {
    if (!boxed.calls) throw new Error(`raising ${task}'s call cap in its box ${NOT_FROM_HERE}`)
    await boxed.calls(task, calls)
  }
  await setTaskCalls(home, task, calls)
  return { calls, running }
}
