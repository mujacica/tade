import type { ReactionState } from './slack-reactions.ts'
import type { Thread, ThreadAsk, ThreadLine } from './threads.ts'

// What a thread says about the work asked for in it, as it goes, as Junior and Tade's own Slack
// do: one live message per piece of work, changed in place (`liveOf`); a line of its own only for
// what matters (`milestoneOf`); and one mark under each message that asked for something
// (`reactionOf`), in the states a Server's Slack marks a message with (`REACTION_STATES`).
//
// **Nothing here is stored or sent by itself.** The milestones are lines of the fold. The live
// message and the marks are worked out from the fold and what the window holds in memory, for the
// thread on screen or one page of a channel, and only when somebody looks: a machine with thousands
// of threads works out none for the rest. A time is said as a total and when the turn began, so the
// reader counts the seconds and nothing is sent again for them.
//
// Pure: no I/O, no clock reads, no async.

/** What makes a line of its own in a thread, and never the live message alone. */
export const THREAD_MILESTONES = [
  'asks',
  'review',
  'checks-passed',
  'checks-failed',
  'finished',
  'failed',
  'stopped',
] as const
export type ThreadMilestone = (typeof THREAD_MILESTONES)[number]

/** A piece of work made in a thread, as the journal says it. */
export interface ThreadJob {
  task: string
  /** The line it was made at, and when (ms). */
  seq: number
  at: number
  /** The message it was made for, by its line; null where nobody had asked anything. */
  for: number | null
  /** How it ended, and when: finished, failed, stopped or declined. Null while it has not. */
  ended: { how: 'done' | 'failed' | 'stopped' | 'declined'; at: number } | null
}

/** The most pieces of work one thread remembers: the newest. */
export const THREAD_JOBS_KEPT = 50

/** The most of an agent's own steps a live message lists; the rest are counted. */
export const LIVE_STEPS_MOST = 12

/** One step of an agent's own to-do list. */
export interface LiveStep {
  text: string
  state: 'waiting' | 'doing' | 'done'
}

/** How a piece of work stands now, as its live message says it. */
export const THREAD_LIVE_STATES = [
  'queued',
  'working',
  'needs-you',
  'idle',
  'parked',
  'done',
  'failed',
  'stopped',
  'declined',
  'unknown',
] as const
export type ThreadLiveState = (typeof THREAD_LIVE_STATES)[number]

/** What the window knows of a piece of work now: all of it in memory already. */
export interface LiveIn {
  /** How its agent stands (`calledStateOf`): an agent mark, `gone`, or `unknown`. */
  called: string
  /** It waits in the queue and was never started. */
  queued?: boolean
  /** What it is doing, in the agent rows' words; null between turns. */
  doing: string | null
  /** How long it has worked (`TaskWorked`); null not known. */
  worked: { ms: number; unknown: boolean; since: number | null } | null
  /** Its own to-do list, where its harness keeps one. */
  steps?: readonly LiveStep[] | null
}

/** One piece of work's live message. */
export interface ThreadLive {
  is: ThreadLiveState
  /** What it says: what it does now while it works, else its state in words. */
  says: string
  /** Time worked in ended turns, and when the turn under way began: the reader adds the clock. */
  worked: { ms: number; since: number | null; atLeast: boolean } | null
  steps: { done: number; of: number; list: LiveStep[] } | null
  /** When it ended (ms), where it did. */
  ended: number | null
}

/** Each state in words, where there is nothing more to say. */
export const THREAD_LIVE_WORDS: Readonly<Record<ThreadLiveState, string>> = {
  queued: 'Waiting to start',
  working: 'Working',
  'needs-you': 'Needs you',
  idle: 'Idle',
  parked: 'Set aside',
  done: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
  declined: 'Declined',
  unknown: 'Cannot tell',
}

/** Each mark in words: beside it, or read out. */
export const REACTION_WORDS: Readonly<Record<ReactionState, string>> = {
  seen: 'Seen',
  working: 'Working',
  needs_you: 'Needs you',
  done: 'Done',
  failed: 'Failed',
  declined: 'Declined',
}

/**
 * How a piece of work stands: what the window sees now, else — for one whose task is gone, or that
 * the window has not looked at — how the journal says it ended.
 */
export function liveStateOf(
  job: Pick<ThreadJob, 'ended'>,
  now: Pick<LiveIn, 'called' | 'queued'>,
): ThreadLiveState {
  const { ended } = job
  // Declined work keeps its parked task, so what the window sees says less than the decision.
  if (ended?.how === 'declined' && now.called !== 'working') return 'declined'
  switch (now.called) {
    case 'working':
    case 'needs-you':
    case 'done':
    case 'failed':
    case 'parked':
    case 'idle':
      return now.called
    case 'stopped':
      return now.queued === true ? 'queued' : 'stopped'
    default:
      return ended?.how ?? 'unknown'
  }
}

/** One piece of work's live message, out of the journal's word and what the window sees. */
export function liveOf(job: ThreadJob, now: LiveIn): ThreadLive {
  const is = liveStateOf(job, now)
  const doing = is === 'working' ? (now.doing ?? '').trim() : ''
  const { worked, steps } = now
  const over = is === 'done' || is === 'failed' || is === 'stopped' || is === 'declined'
  return {
    is,
    says: doing || THREAD_LIVE_WORDS[is],
    worked:
      worked === null || (worked.ms <= 0 && worked.since === null)
        ? null
        : { ms: worked.ms, since: is === 'working' ? worked.since : null, atLeast: worked.unknown },
    steps:
      steps == null || steps.length === 0
        ? null
        : {
            done: steps.filter((one) => one.state === 'done').length,
            of: steps.length,
            list: stepsShown(steps),
          },
    ended: over ? (job.ended?.at ?? null) : null,
  }
}

/** The steps listed where there are too many: a run of them around the first not done. */
function stepsShown(steps: readonly LiveStep[]): LiveStep[] {
  const at = steps.findIndex((one) => one.state !== 'done')
  const from = Math.min(
    Math.max(0, (at < 0 ? steps.length : at) - 2),
    Math.max(0, steps.length - LIVE_STEPS_MOST),
  )
  return steps.slice(from, from + LIVE_STEPS_MOST)
}

/** What a mark is read from besides its thread. */
export interface ReactionFacts {
  /** How one piece of work stands now. */
  liveOf(job: ThreadJob): ThreadLiveState
  /** Whether whoever was asked is on it: an orchestrator at its turn, an agent in a turn. */
  answering(ask: ThreadAsk): boolean
}

/** What a piece of work's state marks the message that asked for it with. A stop takes the mark off. */
const MARKS: Readonly<Record<ThreadLiveState, ReactionState | null>> = {
  queued: 'seen',
  working: 'working',
  'needs-you': 'needs_you',
  // Between turns and not finished: still being worked on, as a Server's Slack keeps it.
  idle: 'working',
  parked: 'seen',
  done: 'done',
  failed: 'failed',
  stopped: null,
  declined: 'declined',
  unknown: null,
}

/** Which state a message shows where it asked several or made several things: the first that is so. */
const FIRST: readonly ReactionState[] = [
  'needs_you',
  'working',
  'seen',
  'failed',
  'declined',
  'done',
]

/**
 * The one mark under a person's message, or null for none: a line that asked nobody, somebody
 * else's words, one from before a message said whom it asked, and work that was stopped. An answer
 * is done, unless the message made work: then the work's state is its.
 */
export function reactionOf(
  thread: Pick<Thread, 'asks' | 'jobs'>,
  line: Pick<ThreadLine, 'seq' | 'by' | 'to'>,
  facts: ReactionFacts,
): ReactionState | null {
  if (line.by !== 'you' && line.by !== 'device') return null
  const jobs = thread.jobs.filter((one) => one.for === line.seq)
  const asked = (line.to ?? []).length > 0
  if (!asked && jobs.length === 0) return null
  const states = new Set<ReactionState | null>(jobs.map((job) => MARKS[facts.liveOf(job)]))
  for (const ask of thread.asks) {
    if (ask.seq !== line.seq) continue
    states.add(ask.failed !== undefined ? 'failed' : facts.answering(ask) ? 'working' : 'seen')
  }
  if (states.size === 0) return 'done'
  return FIRST.find((one) => states.has(one)) ?? null
}

/**
 * Who is thinking, in the words the foot of a thread and its line in a channel say: what an agent
 * does now where that is known, and how many an orchestrator answers first.
 */
export function askSays(
  name: string,
  at: { ahead: number; doing: string | null; failed: boolean },
): string {
  if (at.failed) return `${name} could not answer`
  if (at.ahead > 0) return `${name} is on something else · ${at.ahead} ahead`
  const doing = (at.doing ?? '').trim()
  return doing === '' || doing === 'Thinking' ? `${name} is thinking…` : `${name} · ${doing}`
}

/** Which milestone a journal line is in its thread, or null for one that is none. */
export function milestoneOf(event: {
  type: string
  detail: Readonly<Record<string, unknown>>
}): ThreadMilestone | null {
  const passed = event.detail.state === 'passed'
  switch (event.type) {
    case 'question_asked':
    case 'document_ready':
    case 'permission_request':
      return 'asks'
    case 'review_opened':
      return 'review'
    case 'ci_settled':
    case 'check_ran':
      return passed ? 'checks-passed' : 'checks-failed'
    case 'task_done':
      return 'finished'
    case 'failed':
      return 'failed'
    default:
      return null
  }
}

/**
 * Whether an agent's process ended by itself and badly (`run_exited`): never a stop, and never the
 * signals closing a window sends (hang-up, interrupt, terminate).
 */
export function crashed(detail: Readonly<Record<string, unknown>>): boolean {
  const { code, stopped } = detail
  return stopped !== true && typeof code === 'number' && ![0, 129, 130, 143].includes(code)
}
