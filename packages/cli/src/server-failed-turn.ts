import { failedAnswer, failedTurnOf, failedTurnWarning } from '@tade/core'
import type { EventInput } from '@tade/core/event-input'
import type { ConversationId } from '@tade/protocol/frames'

// A person's orchestrator turn on the server that ended in an error, said where they asked as
// a sentence with no provider code or model id in it (`failedAnswer`), and told to the owner
// with the raw reason, as a warning the desk and the Inbox look for trouble by. On 26 December
// Amir's first Slack "hello" got "no_model: Model claude-code/claude-opus-5-6 is not available".
//
// A reason the lending explains plainly (`Lending.plainly`: no sign-in) is not this: that path
// says what to do about it and asks the node again, so it is left to the caller.

/** What the branch needs of the server: the journal, the conversations and the lending. */
export interface FailedTurnServer {
  owner: string
  journal: { append(input: EventInput): Promise<unknown> }
  conversations: {
    reply(
      conversation: ConversationId,
      text: string,
      by: { author: string; for: string; surface: string },
    ): Promise<unknown>
  }
  lending: { plainly(text: string, person: string | null): string }
}

/** Where the turn was, and whose. */
export interface FailedTurnAt {
  /** The user whose orchestrator it is. */
  user: string
  /** The person the lending knows them by: null for the owner. */
  person: string | null
  conversation: ConversationId
  /** Where they last said something: the surface the sentence goes to. */
  surface: string
}

/**
 * True where `text`, a line of the transcript, was a turn that could not answer for a reason
 * the lending does not explain: the owner warned and the sentence said, each failure told to
 * `trouble`. False for any other line, which the caller says as it would have.
 */
export function sayFailedTurn(
  server: FailedTurnServer,
  at: FailedTurnAt,
  text: string,
  trouble: (message: string) => void,
): boolean {
  const reason = failedTurnOf(text)
  if (reason === null || server.lending.plainly(reason, at.person) !== reason) return false
  const words = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))
  void server.journal
    .append({
      type: 'warning',
      actor: 'system',
      for: server.owner,
      detail: { message: failedTurnWarning(at.user, at.surface, reason) },
    })
    .catch((cause: unknown) =>
      trouble(`a turn that could not answer was not told to the owner: ${words(cause)}`),
    )
  void server.conversations
    .reply(at.conversation, failedAnswer(reason, true), {
      author: 'system',
      for: at.user,
      surface: at.surface,
    })
    .catch((cause: unknown) =>
      trouble(`your orchestrator's failure was not written down: ${words(cause)}`),
    )
  return true
}
