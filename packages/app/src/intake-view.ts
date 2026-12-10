import type { InboxState } from '@tade/core'
import type { AgentMark } from './model.ts'

// How a request's state is drawn — another machine's, on its page here
// (`panels/intake/there.ts`): this machine takes no work from outside, so it
// draws no requests of its own.
//
// **One mapping from a state to a mark, and it is the window's existing one.**
// Seven inbox states are drawn with the seven marks an agent already wears
// (`markGlyph`, `MARK_TONES`), because a second vocabulary for "this needs
// you" is how every agent once wore the same dot — and because somebody who
// has learned what `!` means down the side has learned what it means here.

/**
 * Which of the window's marks each state wears.
 *
 * Three of the seven are somebody at that machine's to answer and all three
 * wear `needs-you`, because that is what the mark means and the word under it
 * is what says which. A refusal is `stopped` and not `failed`: nothing went
 * wrong, somebody said no, and a red row would have people looking for a bug.
 */
const MARKS: Readonly<Record<InboxState, AgentMark | 'queued'>> = {
  noticed: 'queued',
  proposed: 'needs-you',
  accepted: 'queued',
  started: 'working',
  held: 'needs-you',
  refused: 'stopped',
  failure: 'failed',
}

/** The mark a request in this state wears. */
export function inboxStateMark(state: InboxState): AgentMark | 'queued' {
  return MARKS[state]
}
