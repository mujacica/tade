import type { TadeEvent } from './events.ts'
import type { TurnState } from './model.ts'
import { endedOnLimit, LIMITED_STALE_MS } from './rate-limited.ts'
import type { WaitingKind } from './waiting.ts'
import { WAIT_MOST_MINUTES } from './waits.ts'

// When a finished agent's lane closes by itself (`close_when_done`).
//
// Only ever on the journal's word that the task is finished (`task_done`) and
// never on what an agent looks like: one that asked a question and one that is
// done look the same from outside. And it is about one `task_done`: an agent
// somebody opened again, or that was handed work again and asked something, has
// nothing owed until it finishes again, or a press of Open would be undone two
// seconds later by this rule.
//
// **The window bringing an agent back is not somebody opening it again**: that
// start says `back`, and leaves what is owed as it was. On 30 December 2026
// thirteen agents that had finished before `close_when_done` was turned on were
// brought back by a restart, read as opened again, and so stayed open through
// every restart after it with nothing left to do.
//
// **And one that never says it is done has no other end** (`close_idle_hours`):
// it answered a last question, or stopped without a word, and its process stayed
// for good. Hours of nothing, with nothing it is waiting for, close its lane the
// same way (`idleWaitsOn`). That is not a claim that it finished: the task's
// state is untouched and its conversation is there to open.
//
// Pure: lines of the journal and what can be seen now, in; an answer, out. The
// acting is the window's (`app/src/wire/close-when-done.ts`).

/** What this is decided from, read whole: a task finished yesterday may still have its agent open. */
export const CLOSE_READS = [
  'task_done',
  'task_removed',
  'run_started',
  // A boxed agent's start, and coming back to it: a server writes these and never `run_started`.
  'box_started',
  'box_reopened',
  'turn_started',
  'turn_done',
  'document_ready',
  'question_asked',
  'agent_waiting',
  'agent_woken',
  'message_sent',
  'message_delivered',
  'agent_closed',
] as const

const READS: ReadonlySet<string> = new Set(CLOSE_READS)

/**
 * How long after a turn ended, or a task was marked finished, its lane is left
 * alone. Not evidence of anything and never what decides that it closes: the
 * time for what arrives behind a turn's last word — its usage, a steer already
 * on its way — to arrive while there is still a process to receive it.
 */
export const CLOSE_SETTLE_MS = 5_000

/** What the setting says, on both of its rows. */
export const CLOSE_WHEN_DONE_MEANS =
  'a finished agent closes once its turn has ended and the orchestrator has been told, which costs the orchestrator a turn, and never while you are looking at it; its task, branch and conversation stay, so it can be opened again'

/** What somebody would say for it, which is what finds the row and what names it (`namedBy`). */
export const CLOSE_WHEN_DONE_WORDS = [
  'auto-close',
  'auto close',
  'close when done',
  'closing',
  'finished agents',
  'done agents',
  'clean up',
  'cleanup',
]

/**
 * What names the setting in a person's words (`Setting.saidAs`): never
 * `closing` or `finished agents` alone, which is how somebody asks for an
 * agent to be closed now rather than for the rule to change.
 */
export const CLOSE_WHEN_DONE_SAID = [
  'close agents when done',
  'close when done',
  'auto-close',
  'auto close',
]

/** How long an agent may do nothing before its lane closes, where nobody said. */
export const CLOSE_IDLE_HOURS_DEFAULT = 2

/** What the setting says, on its row. */
export const CLOSE_IDLE_MEANS =
  'hours; an agent that has done nothing for this long closes, finished or not, unless it is waiting for an answer, a check or a time, has something running, or you are looking at it; its task, files and conversation stay, so it can be opened again. 0 never closes one'

/** One task, as far as closing its agent goes. */
export interface CloseFacts {
  /** The `task_done` still owed a close, or null where nothing is. */
  done: TadeEvent | null
  /** Its agent's turn, as the journal last said. */
  turn: TurnState | 'unknown'
  /** When it last went quiet: a turn ending, being marked finished, or being opened. */
  quietSince: number
  /** It asked something, or handed over what it waits on, and no turn has begun since. */
  asked: boolean
  /** Its last turn was cut off by a rate limit, and it is to be told to carry on (`rate-limited.ts`). */
  limited: boolean
  /** When what it asked to be woken for (`tade_wait`) gives up, or 0 where it waits for nothing. */
  wakeBy: number
  /**
   * What it was told and has not got to: the work it was started on (`start`), until a turn
   * begins, or a message, until it reads it or ends a turn well. A machine that slept in between
   * would otherwise wake to an agent hours quiet that had never begun, and a turn that failed
   * before it read a message would lose the message with the lane.
   */
  told: 'start' | 'message' | null
}

/** Take one line in. A line this does not read changes nothing, so anything may be handed to it. */
export function closeStep(facts: Map<string, CloseFacts>, event: TadeEvent): void {
  if (!event.task || !READS.has(event.type)) return
  const one = facts.get(event.task) ?? {
    done: null,
    turn: 'unknown',
    quietSince: 0,
    asked: false,
    limited: false,
    wakeBy: 0,
    told: null,
  }
  facts.set(event.task, one)
  const at = Date.parse(event.ts)
  switch (event.type) {
    case 'task_done':
      one.done = event
      one.asked = false
      one.wakeBy = 0
      one.quietSince = Math.max(one.quietSince, at)
      break
    case 'turn_started':
      one.turn = 'running'
      if (one.told === 'start') one.told = null
      one.asked = false
      one.limited = false
      break
    case 'turn_done':
      one.turn = 'idle'
      if (event.detail.status === 'ok') one.told = null
      one.limited = endedOnLimit(event)
      one.quietSince = Math.max(one.quietSince, at)
      break
    // Started again, or come back to in its box: nothing is owed until it finishes again. Reading
    // only `run_started`, a boxed agent opened again after its close was still owed one.
    case 'run_started':
    case 'box_started':
    case 'box_reopened':
      // Brought back by Tade itself: what it was owed, and how long it has been quiet, still
      // stand. A turn the window went in the middle of is the only thing no longer known.
      if (event.detail.back === true) {
        if (one.turn === 'running') one.turn = 'unknown'
        break
      }
      one.turn = 'unknown'
      one.told = event.detail.told === true ? 'start' : null
      one.done = null
      one.quietSince = Math.max(one.quietSince, at)
      break
    // A draft handed over while it carries on is not somebody being waited on.
    case 'document_ready':
      if (event.detail.waits !== false) {
        one.done = null
        one.asked = true
      }
      break
    // The orchestrator's own questions about a task are not its agent's to wait on.
    case 'question_asked':
      if (event.detail.by === 'agent') one.asked = true
      break
    case 'agent_waiting': {
      const until = Number(event.detail.until)
      one.wakeBy = Number.isFinite(until) ? until : at + WAIT_MOST_MINUTES * 60_000
      break
    }
    case 'agent_woken':
      one.wakeBy = 0
      break
    case 'message_sent':
      one.told = 'message'
      break
    case 'message_delivered':
      one.told = null
      break
    default:
      one.done = null
  }
}

/** Every task's facts, out of the journal's lines. */
export function closeFactsFrom(events: readonly TadeEvent[]): Map<string, CloseFacts> {
  const facts = new Map<string, CloseFacts>()
  for (const event of events) closeStep(facts, event)
  return facts
}

/** What can only be seen now, beside what the journal says. */
export interface CloseNow {
  now: number
  /** Its turn as its run last said, which knows nothing of a run this window never saw start. */
  turn: TurnState | 'unknown'
  /** Something it asked is waiting on a person. */
  approval: boolean
  /** Its process went with the window, so there is no turn to wait for (`lost`). */
  lost: boolean
  /** The orchestrator has what it reported. */
  told: boolean
  /** A person has it in front of them. */
  looking: boolean
}

/** What a close is waiting for, or null when nothing is. A turn nobody can see the end of never ends. */
export function closeWaitsOn(
  facts: CloseFacts,
  seen: CloseNow,
): 'finished' | 'report' | 'turn' | 'approval' | 'settling' | 'looking' | null {
  if (!facts.done) return 'finished'
  if (!seen.told) return 'report'
  if (seen.lost) return null
  // Either saying it is at work is enough, and one of them has to say it is not.
  if (seen.turn === 'running' || facts.turn === 'running') return 'turn'
  if (seen.turn !== 'idle' && facts.turn !== 'idle') return 'turn'
  if (seen.approval) return 'approval'
  if (seen.now - facts.quietSince < CLOSE_SETTLE_MS) return 'settling'
  return seen.looking ? 'looking' : null
}

/** What can only be seen now of an agent that may be idle, beside what the journal says. */
export interface IdleNow {
  now: number
  /** How long it may do nothing (ms): 0 is for ever. */
  after: number
  /** Its turn as its run last said. */
  turn: TurnState | 'unknown'
  /** What it is still waiting on or running, in a word or two, or null where nothing is. */
  held: () => string | null
  /** A person has it in front of them. */
  looking: boolean
}

/** Whether an agent has been off its turn for `after`, as far as the journal and its run say. */
function quietFor(facts: CloseFacts, seen: Pick<IdleNow, 'now' | 'after' | 'turn'>): boolean {
  if (seen.after <= 0 || facts.quietSince === 0) return false
  if (seen.turn === 'running' || facts.turn === 'running') return false
  if (seen.turn !== 'idle' && facts.turn !== 'idle') return false
  return seen.now - facts.quietSince >= seen.after
}

/**
 * What an idle close is waiting for, or null when the lane may go. `held` is
 * asked for only once it has been quiet long enough: it reads the Inbox, and
 * this is asked of every agent on every look.
 */
export function idleWaitsOn(facts: CloseFacts, seen: IdleNow): string | null {
  if (!quietFor(facts, seen)) return 'quiet'
  if (facts.told) return 'what it was told'
  if (facts.asked) return 'an answer'
  if (facts.limited && seen.now - facts.quietSince < LIMITED_STALE_MS) return 'its rate limit'
  if (seen.now < facts.wakeBy) return 'what it asked to be woken for'
  if (seen.looking) return 'looking'
  return seen.held()
}

/** Inbox items that are about a task without its agent waiting on them: nothing said to it follows. */
const NOT_ITS_WAIT: ReadonlySet<WaitingKind> = new Set<WaitingKind>([
  'document',
  'proposal',
  'request',
  'guest',
])

/** Whether something in the Inbox about this task is what its agent waits to hear. */
export function askedInInbox(
  task: string,
  items: readonly { task: string | null; kind: WaitingKind }[],
): boolean {
  return items.some((one) => one.task === task && !NOT_ITS_WAIT.has(one.kind))
}
