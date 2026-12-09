import { findingsAbout, findingsOf } from './loop.ts'
import { titleOf } from './questions.ts'
import type { Review } from './reviews.ts'

// Jev before a review opens (Tade Server design §12.3): the agent fixes or
// accounts for each finding about its own change before the pull request
// does, and the change has been read at all.
//
// It is a **hold** and nothing else — a sentence saying what to do first, or
// nothing — so it can only ever add caution: it never opens a review, never
// closes a finding and never decides one is false, and an account is still
// the agent's testimony rather than a verdict. Nothing about it grows old: a
// finding is answered by a sentence somebody wrote, or it holds.
//
// **Read at least once, never "read at this head".** In a checkout agents
// share, a task's head moves every time anybody commits, so asking for a
// reading at the head would ask the agent to read itself again for somebody
// else's work. What holds is a change Jev never read, and what it raised that
// nobody answered.
//
// Pure: the record in, a sentence out.

/** How many open findings a hold names before it counts the rest. */
const NAMED = 5

/**
 * Why a review of a task's change should wait, or null for nothing to wait
 * for. `act` is the probability a finding is worth acting on at
 * (`thresholds(ctx).act`); below it a finding is reported and never holds.
 */
export function beforeReview(reviews: readonly Review[], task: string, act: number): string | null {
  const read = reviews.some((one) => one.unit === task || one.tasks.includes(task))
  if (!read) {
    return `Jev has not read ${task}'s change: call jev_review, answer what it flags with jev_account, then open the review.`
  }
  const open = findingsAbout(findingsOf(reviews), task).filter(
    (one) => !one.account && !one.verdict && one.probability >= act,
  )
  if (open.length === 0) return null
  const named = open
    .slice(0, NAMED)
    .map((one) => `${one.key} (${titleOf(one.question)})`)
    .join('; ')
  const more = open.length > NAMED ? `, and ${open.length - NAMED} more` : ''
  return `Jev flagged ${open.length === 1 ? 'one thing' : `${open.length} things`} about ${task} that nobody has accounted for: ${named}${more}. Read each in the diff, fix it or say why it is not real with jev_account, then open the review.`
}
