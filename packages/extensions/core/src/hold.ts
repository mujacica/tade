// A hold: what an extension may say before an act that reaches somebody else —
// a review opened, an agent started — with whoever asked for it waiting.
//
// Its own file because it is a small port within the port, and `port.ts` is at
// the size a file is allowed to be. Types only.
//
// **It may only ever hold** (CLAUDE.md, Judges: "a finding, a wait, a raised
// tier, a person asked"). There is no answer here that allows anything, skips
// a check or shortens a review: an extension says what should happen first, in
// a sentence somebody wrote, or says nothing. The act is refused with that
// sentence, and whoever asked — an agent, the orchestrator — does it and asks
// again. A hold that fails or runs late holds nothing, and is said.

/** What an act is, as the extensions are asked about it. */
export type HoldAct =
  /** A review is about to be opened for a task's change (`ExtensionTool.holds`). */
  | 'review'
  /** A task's agent is about to be started with its opening instruction. */
  | 'start'

export interface HoldRequest {
  act: HoldAct
  project: string
  /** The task the act is for, where there is one. */
  task: string | null
  /**
   * What the agent would be told first, for a `start`: the request a judge may
   * read before anything is spent on an agent.
   */
  request?: string
  /**
   * The words the task was made with (`intent_spoken`), for a `start` whose
   * instruction says something else: what was asked, which the instruction —
   * the plan — is read against for what it adds (design §12.3).
   */
  asked?: string
  /**
   * The task's context file, for a `start`: the brief the agent reads before
   * it begins, which the instruction usually points at rather than repeats. A
   * request read without it reads "the steps are in your context file" as
   * steps missing.
   */
  context?: string
  /** Dropped when the answer is no longer wanted: somebody is waiting on this. */
  signal: AbortSignal
}

/** What an extension says should happen first. */
export interface Hold {
  /** One sentence: what to do before asking again. Never a probability, never a model's words. */
  wait: string
  /** What answered, and which version of it, where a judge did. */
  version?: string
}
