// What a cleanup of finished or idle agents leaves alone, and why.
//
// On 25 Dec a finished task was removed — worktree, folder and all — six
// minutes after the done-gate put its red verdict in the person's Inbox; the
// shots went with it, and "Send it back to the agent" had nobody to send it
// to. So a cleanup that sweeps by state (`tade_run_cleanup`'s filters, the
// window's close-finished `X`) keeps a task while anything is still open for
// it: an Inbox item about it, a gate's verdict nobody settled, or a judge's
// finding its agent has not answered. A person removing one task by name is
// not a sweep and is not held: they can see what they are removing.
//
// Pure: what is open, in; the reason a task is kept, out.

/** What is still open for a task, as the window's folds say. */
export interface OpenFor {
  /** The Inbox items, by the task each is about (`Waiting.task`) and what it says. */
  inbox: readonly { task: string | null; says: string }[]
  /** The tasks a gate holds now (`gate.ts`). */
  gated: ReadonlySet<string>
  /** Judges' findings still there that the agent has not accounted for and nobody judged. */
  findings: readonly {
    tasks: readonly string[]
    question: string
    stillThere: boolean
    account: unknown
    verdict: unknown
  }[]
}

/** Why a sweep keeps this task, in a clause, or null where nothing is open for it. */
export function keptFromCleanup(task: string, open: OpenFor): string | null {
  if (open.gated.has(task)) return 'a done-gate verdict on it is not settled'
  const asked = open.inbox.find((one) => one.task === task)
  if (asked) return `it has an Inbox item open: ${asked.says.split('\n')[0]?.slice(0, 80) ?? ''}`
  const finding = open.findings.find(
    (one) =>
      one.tasks.includes(task) && one.stillThere && one.account === null && one.verdict === null,
  )
  if (finding) return `a judge's finding (${finding.question}) is still waiting on its agent`
  return null
}
