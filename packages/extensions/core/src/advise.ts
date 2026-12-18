// Advice: what an extension may say about an act that has already happened —
// a plan kept, queued work held because the code moved under it — to whoever
// made it, beside the answer they were going to get anyway.
//
// It is the softest thing an extension can say, softer than a hold
// (`hold.ts`): a hold refuses an act until something is done first, and
// advice refuses nothing, adds no wait, changes no order and starts nothing.
// It is lines appended to a tool's result, as material, and the one who reads
// them decides what to do — in their own words, because the reason anybody is
// given is a sentence somebody wrote, never a probability (CLAUDE.md, Judges).
//
// **It never slows the act.** The act has happened by the time anybody is
// asked, and advice that is late is advice nobody waits for: it is cut at
// `ADVISE_TIMEOUT_MS` and what could not be read is said, so a plan is never
// held up by a judge, and silence is never mistaken for "nothing stood out".
//
// Its own file for the same reason `hold.ts` is: a small port within the port.
// Types and one constant.

/** What an act is, as the extensions are asked about it afterwards. */
export type AdviseAct =
  /** A plan was kept: its agents are queued work now (`tade_plan`). */
  | 'plan'
  /** Queued work was held because what it was planned to change has moved (`queue_held` with `changed`). */
  | 'held'

/** One agent of the plan, as it was kept. */
export interface AdvisedAgent {
  /** Its task: `project/slug`. */
  task: string
  /** What its agent will be told first. */
  prompt: string
  /** The words it was made with, where they differ from the prompt: what was asked. */
  asked?: string
  /** The plan's own context, which every agent in it reads before it starts. */
  context?: string
  /** What it is expected to change. */
  touches: readonly string[]
  /** The tasks in the plan it already waits on. */
  after: readonly string[]
}

export interface AdviseRequest {
  act: AdviseAct
  project: string
  agents: readonly AdvisedAgent[]
  /** For `held`: what has actually changed since, path — who changed it. */
  changed?: readonly string[]
  /** Dropped when the answer is no longer wanted. */
  signal: AbortSignal
}

/** One pair an extension thinks is worth a look, by task. */
export interface AdvisedPair {
  first: string
  second: string
  /** Question ids, each with the probability it was answered with. */
  concerns: Readonly<Record<string, number>>
}

/** What an extension says about the act: lines to read, and what they were about. */
export interface Advice {
  /** What to read, each a line. Never a refusal and never an instruction to the tool. */
  lines: readonly string[]
  /** The pairs it flagged, by task, so a fold can later ask what became of them. */
  pairs?: readonly AdvisedPair[]
  /** Every pair it read, flagged or not, by task: an unflagged pair that collided is a miss. */
  read?: readonly (readonly [string, string])[]
  /** The tasks it flagged on their own, with the question ids. */
  agents?: Readonly<Record<string, Readonly<Record<string, number>>>>
  /** What could not be read, named rather than passed over: "12 pairs not read". */
  unread?: string
  /** What answered, and which version of it, where a judge did. */
  version?: string
}

/**
 * How long a plan's answer waits for advice. Short on purpose: the plan is
 * already kept and the queue already has it, so this only bounds how long the
 * orchestrator's tool call can take — a plan of fifteen pairs read in
 * parallel answers in one or two seconds (measured: 0.3 s a request).
 */
export const ADVISE_TIMEOUT_MS = 6_000
