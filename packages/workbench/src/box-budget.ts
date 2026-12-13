import { taskBudgetUsd } from '@tade/core'
import { type BoxedAgents, NOT_FROM_HERE } from './boxed.ts'
import { readTaskFile, setTaskBudget } from './tasks.ts'

// A task's budget raised by a person (design §12.4's "+$10"): what its agent
// may spend in its whole life, which a server's egress proxy holds it to.
//
// **Only where something holds it to one.** A budget is enforced by a box's
// proxy and nowhere else, so where agents do not run in boxes there is no
// budget to raise (`budgetOf` is null) and raising one is refused: a figure
// written into a task file that nothing reads is a setting Tade accepts and
// ignores. Raised by a person, never by its agent (`TaskFile.budget`).
//
// **The box first, then the file.** A running agent's box is handed the new
// budget before the task file says it, so a node that refused — one older
// than `tade/1`'s `budget` — leaves the file saying what the box still holds
// it to. Where no box holds the task, the file is what its next box starts
// with (`Workbench.launchBoxed` reads it).

/** The most a task file may say (`TaskFile.budget`). */
const MOST_USD = 1_000

/** What a task's agent may spend in its whole life where a box holds it to it; null where nothing does. */
export async function budgetOf(
  home: string,
  boxed: BoxedAgents | null,
  task: string,
): Promise<number | null> {
  if (!boxed) return null
  const file = await readTaskFile(home, task)
  if (file === null) return null
  return taskBudgetUsd({ kind: file.kind, budget: file.budget })
}

/**
 * Raise a task's budget by `by` dollars: handed to its running agent's box
 * where one holds it, and written in its task file for every box after.
 * Throws, in words, where nothing holds agents to a budget, where there is no
 * such task, past what a task file may say, or where its box refused.
 */
export async function raiseBudget(
  home: string,
  boxed: BoxedAgents | null,
  task: string,
  by: number,
): Promise<{ budgetUsd: number; running: boolean }> {
  if (!boxed)
    throw new Error(`${task}'s budget is not held here: only a server's boxes hold an agent to one`)
  if (!(by > 0) || !Number.isFinite(by)) throw new Error(`a budget is raised by dollars, not ${by}`)
  const was = await budgetOf(home, boxed, task)
  if (was === null) throw new Error(`there is no task ${task}`)
  // In cents, so $10 on $1.50 is $11.50 and never $11.499999.
  const budgetUsd = Math.round((was + by) * 100) / 100
  if (budgetUsd > MOST_USD)
    throw new Error(`${task} may spend at most $${MOST_USD} in all, and $${budgetUsd} is more`)
  const running = (await boxed.holds?.(task)) ?? false
  if (running) {
    if (!boxed.budget) throw new Error(`raising ${task}'s budget in its box ${NOT_FROM_HERE}`)
    await boxed.budget(task, budgetUsd)
  }
  await setTaskBudget(home, task, budgetUsd)
  return { budgetUsd, running }
}
