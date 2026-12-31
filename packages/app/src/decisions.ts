import type { ProposalStanding } from '@tade/core/proposals'
import type { Waiting, WaitingTask } from '@tade/core/pure'
import type { TaskIn } from '@tade/web'

// What the window's DECISIONS are folded from, and what handing some of them
// to the orchestrator says. Pure: no `node:` import, no clock read.

/**
 * The fold's view of each task, out of the away projection's own rows
 * (`awayCollections`): the very rows the page's Inbox is built from, every
 * command in them already let out as `commandOut` lets one out — so the
 * window, the page and a tile are counted from one set of facts.
 */
export function waitingTasksOf(rows: readonly TaskIn[]): WaitingTask[] {
  return rows.map((row) => {
    return {
      task: row.id,
      title: row.title || null,
      mark: row.mark,
      reason:
        row.reason.kind === 'clause'
          ? row.reason.said
          : `wants approval: ${row.reason.tool}${row.reason.also > 0 ? ` and ${row.reason.also} more` : ''}`,
      approval: row.approval
        ? {
            id: row.approval.id,
            tool: row.approval.tool,
            command: row.approval.command,
            since: row.approval.sinceAt || null,
          }
        : null,
      stalled: row.stalled,
      red: row.checks.state === 'fail' && !row.checks.overridden,
      since: row.since ?? null,
    }
  })
}

/**
 * The proposals that still wait on a decision: unsettled in the journal, and
 * still a piece of parked work in an open project. One whose task was marked
 * finished, removed, picked up some other way or is in a project that is not
 * open has nothing left for Start or Leave to do, so it leaves the Inbox rather
 * than staying there for every press to fail on (`vrolta/a-roster-helper-…`,
 * 51 days, 19 Dec).
 *
 * `rows` are the task rows of the open projects; `looked` says whether they
 * have been looked at yet, so a window that has not looked yet never reads
 * every task as gone.
 */
export function proposalsStanding(
  proposals: readonly ProposalStanding[],
  facts: {
    /** The task rows, or only whether each is parked: all this reads of them. */
    rows: readonly Pick<TaskIn, 'id' | 'parked'>[]
    looked: boolean
    open: (project: string) => boolean
    finished: (task: string) => boolean
  },
): ProposalStanding[] {
  const rows = new Map(facts.rows.map((row) => [row.id, row]))
  return proposals.filter((one) => {
    if (one.settled !== null) return true
    const task = one.proposal.task
    const project = task.slice(0, task.indexOf('/'))
    if (!facts.open(project) || facts.finished(task)) return false
    if (!facts.looked) return true
    return rows.get(task)?.parked === true
  })
}

/**
 * What the orchestrator is told, beside the person's next words, about the
 * items they handed it: Tade's words, never theirs, so it goes as news under
 * Tade's heading and their sentence stays a `said` line of its own.
 */
export function handedSays(items: readonly Waiting[]): string {
  const lines = items.map((one, at) => {
    const options = one.options.length > 0 ? ` Options: ${one.options.join(' / ')}.` : ''
    return `${at + 1}. [${one.key}] ${one.task ?? 'Tade'} — ${one.kind}: ${one.says}.${options}`
  })
  return [
    `The person handed you ${items.length === 1 ? 'this' : `these ${items.length}`} from the Inbox, to settle with what they say next:`,
    ...lines,
    'Settle each with the tool for it — tade_approve or tade_deny for an approval, tade_steer for an agent that asked or stopped — or tade_inbox_dismiss for one that stopped and needs nothing more — for a document what they say it is — its agent told with tade_steer, follow-up queued naming its task in follows, or nothing — then tade_document_triage once, tade_proposal_decide for a proposal, tade_answer for a question put with tade_ask — then say in a line which you settled, and name any you could not.',
  ].join('\n')
}

/**
 * The person's own line when Hand sends an item at once. Only its key crosses
 * as their words: the question and any outside material stay in `handedSays`,
 * under Tade's heading, rather than becoming instructions attributed to the
 * person. The detail travels with the turn as news (`handedSays`).
 */
export function handedLine(items: readonly Waiting[]): string {
  const lines = items.map((one, at) => `${at + 1}. [${one.key}]`)
  return [
    `Please settle ${items.length === 1 ? 'this Inbox item' : `these ${items.length} Inbox items`} now:`,
    ...lines,
    'Use the appropriate Tade tool for each, then tell me what you settled and what you could not.',
  ].join('\n')
}
