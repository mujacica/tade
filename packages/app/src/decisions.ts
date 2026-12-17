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
    const up = row.inLane ?? null
    // One question's options are pressed in place; a form of several is
    // answered at its own screen or handed to Tade, so it offers none here.
    const only = up && up.questions.length === 1 ? up.questions[0] : undefined
    const options = only && !only.many ? only.options.map((one) => one.label) : []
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
      inLane: up
        ? { id: up.id, kind: up.kind, says: up.says, options, since: up.since ?? null }
        : null,
      stalled: row.stalled,
      red: row.checks.state === 'fail' && !row.checks.overridden,
      since: row.since ?? null,
    }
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
    'Settle each with the tool for it — tade_approve or tade_deny for an approval, tade_steer for an agent that asked or stopped, for a document what they say it is — its agent told with tade_steer, follow-up queued naming its task in follows, or nothing — then tade_document_triage once, tade_proposal_decide for a proposal, tade_answer for a question put with tade_ask — then say in a line which you settled, and name any you could not. A yes/no in an agent’s own lane is answered there or from the Inbox, never by you.',
  ].join('\n')
}
