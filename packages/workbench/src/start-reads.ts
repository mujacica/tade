import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  afterGates,
  answersFor,
  type BudgetState,
  type Config,
  checkBudget,
  type EventFilter,
  GATE_READS,
  noSpend,
  type PlanBusy,
  pricesFrom,
  projectDir,
  spendFrom,
  startOfToday,
  type TadeEvent,
} from '@tade/core'
import { inScope, type ScheduleScope } from './schedules.ts'
import { readTaskFile } from './tasks.ts'

// What somebody about to start work is told, read without the window: what
// the projects already have going that it would run into (`busyFrom`) and
// what each has spent today against what it may (`budgetFrom`). An intake
// request's approval says both (`intakeWouldRun`).

/** What these reads need: a home, a config and the journal. */
export interface StartReads {
  home: string
  config: Config
  /**
   * Whose Tade reads, on a server with users: only its own task files
   * (`Workbench.scope`), as its journal is only its own lines. Absent is every one.
   */
  scope?: ScheduleScope | null
  events(filter: EventFilter): Promise<readonly TadeEvent[]>
}

/**
 * What could not be read, said rather than swallowed.
 *
 * Every read below goes through this, and each one names what the answer is
 * missing as a result — because the alternative is an answer that reports an
 * unreadable journal as an empty one, which reads as "nothing is running and
 * nothing has been spent". A figure nobody could read is never nought.
 */
export type Unread = (said: string) => void

/**
 * Work the projects already have that a plan cannot see, read off the task
 * files rather than out of a live window.
 *
 * What a queued or working task says it will touch is in its own task file, so
 * this is answerable without the workbench — which is what lets a command line
 * warn about the same collisions the window would. A task
 * nobody has started and nobody parked is queued work; a parked one is not
 * going anywhere, so it is not in anybody's way.
 */
export async function busyFrom(
  deps: StartReads,
  projects: readonly string[],
  unread?: Unread,
): Promise<PlanBusy[]> {
  const done = new Set<string>()
  const finished = await deps.events({ types: [...GATE_READS] }).catch((err) => {
    unread?.(
      `Could not read the journal (${String(err?.message ?? err)}), so work that has already finished may be listed as being in the way.`,
    )
    return []
  })
  // Work a gate holds is not finished yet, so it is still in the way.
  for (const event of afterGates(finished, Date.now()).events) {
    if (event.type === 'task_done' && event.task) done.add(event.task)
  }
  const busy: PlanBusy[] = []
  for (const project of projects) {
    const root = join(projectDir(deps.home, project), 'tasks')
    let folders: string[]
    try {
      folders = (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      // A project Tade has not made a task in yet, and nothing is wrong.
      continue
    }
    for (const folder of folders.sort()) {
      const id = `${project}/${folder}`
      const file = await readTaskFile(deps.home, id)
      if (!file || file.parked || !inScope(file, deps.scope ?? null)) continue
      const touches = file.start?.touches ?? []
      const after = (file.start?.after ?? []).map((dep) => dep.task)
      // One with nothing to touch is still a link in a chain somebody waits on.
      if ((touches.length === 0 && after.length === 0) || done.has(id)) continue
      busy.push({ task: id, said: file.start ? 'queued' : 'working', touches, after })
    }
  }
  return busy
}

/**
 * What each project has spent today against what it may, and the machine
 * against what it may — every project together (`budget.ts`) — for whoever is
 * about to start work. `machine` is null where no machine budget is set.
 */
export async function budgetFrom(
  deps: StartReads,
  projects: readonly string[],
  unread: Unread,
): Promise<{ budget: { project: string; said: string }[]; machine: string | null }> {
  // Not caught to an empty list: with no usage read, `checkBudget` answers
  // `ok` and this would say "inside its budget for today" about a
  // journal nobody could open. The projects with a budget are dropped from the
  // list instead, and the reason is said above them.
  let usage: readonly TadeEvent[]
  try {
    usage = await deps.events({ types: ['usage'] })
  } catch (err) {
    unread(
      `Could not read the journal (${String((err as Error)?.message ?? err)}), so what has been spent today is unknown — not nought, and nothing here says a budget is clear.`,
    )
    return { budget: [], machine: null }
  }
  const prices = pricesFrom(deps.config.prices)
  const spend = spendFrom(usage, {
    since: startOfToday(Date.now()),
    prices,
    accounts: deps.config.accounts,
  })
  const said = (state: BudgetState): string =>
    state.reason
      ? `${state.reason}${state.verdict === 'over' ? ' — a start would be refused' : state.verdict === 'warn' ? ' — near its budget' : ''}`
      : 'inside its budget for today'
  const out: { project: string; said: string }[] = []
  for (const project of projects) {
    const budget = answersFor(deps.config, project).budget
    if (!budget) continue
    out.push({ project, said: said(checkBudget(spend.byProject[project] ?? noSpend(), budget)) })
  }
  const machine = deps.config.budget
  const set = machine.usd_per_day !== undefined || machine.tokens_per_day !== undefined
  return { budget: out, machine: set ? said(checkBudget(spend.total, machine)) : null }
}
