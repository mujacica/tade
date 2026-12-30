import { ciWaitsOpen, noAgentWaits, waitStep } from '@tade/core'
import type { EventStore } from './events.ts'
import { readTaskFile } from './tasks.ts'

// A ci wait's half in the workbench: which tasks wait on CI, and writing down
// that their forge said it finished.
//
// The checks a task ran here reach the journal on their own (`check_ran`), but
// a forge's runs never did: CI going green on a pushed commit wrote nothing, so
// an agent that waited on it was woken at its deadline, an hour on. The forge
// is asked by the review extension (`review.ci-waits`), which holds the
// credential; what it heard is a `ci_settled` line, and the wait's own fold
// (`waits.ts`) wakes it. Nothing here wakes or finishes anything.

/** The lines that say which ci waits are open: what the fold needs and no more. */
const OPEN_READS = [
  'agent_waiting',
  'agent_woken',
  'task_done',
  'task_removed',
  'person_answered',
  'ci_settled',
] as const

/**
 * One task waiting on CI, and the branch asked about: the one its wait named,
 * else the one its work is on (null: what the project's own checkout is on).
 */
export interface CiWaitingTask {
  task: string
  wait: string
  branch: string | null
}

/** What a forge said CI on one waiting task's commit came to. */
export interface CiSettledReport {
  wait: string
  state: 'passed' | 'failed'
  commit: string
  branch: string
  failed: readonly string[]
}

/**
 * The tasks in one project with a ci wait still open. None is a look that
 * spends nothing.
 */
export async function ciWaitingIn(
  log: Pick<EventStore, 'read'>,
  home: string,
  project: string,
  now: number,
  /** Whose Tade asks, on a server with users: only its own tasks (`Workbench.scope`). */
  scope: { user: string; owner: boolean } | null = null,
): Promise<CiWaitingTask[]> {
  const waits = noAgentWaits()
  for (const line of await log.read({ types: [...OPEN_READS] })) waitStep(waits, line)
  const out: CiWaitingTask[] = []
  for (const open of ciWaitsOpen(waits, now)) {
    if (open.task.split('/')[0] !== project) continue
    const file = await readTaskFile(home, open.task)
    if (!file) continue
    if (scope && (file.for === undefined ? !scope.owner : file.for !== scope.user)) continue
    out.push({ ...open, branch: open.branch ?? (await branchOf(log, open.task, file.workspace)) })
  }
  return out
}

/** The branch a task's work is on, as its own lines name it; null in a shared checkout. */
async function branchOf(
  log: Pick<EventStore, 'read'>,
  task: string,
  workspace: string | undefined,
): Promise<string | null> {
  const lines = await log.read({ task, types: ['task_created', 'task_named'] })
  if (workspace === 'checkout' || lines[0]?.detail.workspace === 'checkout') return null
  for (const line of [...lines].reverse()) {
    const branch = line.detail.branch
    if (typeof branch === 'string' && branch !== '') return branch
  }
  return null
}

/**
 * Write down that CI on a waiting task's commit finished — once per wait: a
 * look every few minutes finding the same green is not news. Returns whether a
 * line was written.
 */
export async function recordCiSettled(
  log: Pick<EventStore, 'read' | 'append'>,
  task: string,
  ci: CiSettledReport,
): Promise<boolean> {
  const before = await log.read({ task, types: ['ci_settled'] })
  if (before.some((line) => line.detail.wait === ci.wait)) return false
  await log.append({
    type: 'ci_settled',
    task,
    detail: {
      wait: ci.wait,
      state: ci.state,
      commit: ci.commit,
      branch: ci.branch,
      failed: [...ci.failed],
    },
  })
  return true
}
