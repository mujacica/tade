import type { Intent } from './intent.ts'

// A yes that could answer either of two things.
//
// The orchestrator asks "shall I queue the rest?", and an agent waits on a
// command: one `yes` fits both. Carrying out the command would be a guess
// about the one thing that must never be guessed, and handing the yes to the
// orchestrator would be the same guess the other way — it can approve a
// command too. So where both are open neither is answered, and the person is
// told how to answer each.
//
// Pure, and one rule for every door a yes comes in by: the window's line, the
// voice and both of the away view's pages. It may only ever hold a decision
// back; nothing here makes a command easier to approve.

/** What the orchestrator last said, as far as a yes is concerned. */
export interface LastWords {
  /** When its words ended. */
  at: number
  /** It asked something and has not been answered since. */
  asked: boolean
}

/** A command an agent waits on, with what this needs of it. */
export interface WaitingCommand {
  summary: string
  tier: string
  /** When it began to wait. */
  at: number
}

/** Yes, no and the rest: words that answer whatever was asked, and name no command. */
export function answersAnything(intent: Intent): boolean {
  return (intent.kind === 'approve' || intent.kind === 'deny') && !intent.command
}

/**
 * Whether a bare yes or no could be for the orchestrator as well as for a
 * command: it has spoken since one of them began to wait, or what it asked
 * before that was never answered.
 */
export function couldMeanEither(
  waiting: readonly WaitingCommand[],
  spoke: LastWords | null,
): boolean {
  if (spoke === null || waiting.length === 0) return false
  return spoke.asked || waiting.some((one) => spoke.at >= one.at)
}

/** What is said then: one sentence, with how each is answered. */
export function bothAreOpen(
  waiting: readonly WaitingCommand[],
  from: 'here' | 'away' = 'here',
): string {
  const [only] = waiting
  const one = waiting.length === 1 && only !== undefined ? only : null
  const what =
    one === null
      ? `one of ${waiting.length} commands`
      : from === 'here'
        ? `the command ${one.summary}`
        : 'a waiting command'
  const press =
    one === null
      ? 'allow or deny each command on its own card'
      : from === 'away'
        ? 'allow or deny the command on its card'
        : one.tier === 'hard'
          ? 'for the command, say confirm and what it does, or say deny'
          : 'for the command, say approve or deny'
  return `Your answer could be for ${what} or for the orchestrator, so nothing was done: ${press}; for the orchestrator, say more than that, like "yes, do that".`
}
