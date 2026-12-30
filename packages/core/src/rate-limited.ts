import { isChatTask, isThreadAgent } from './chat.ts'
import type { TadeEvent } from './events.ts'

// An agent whose turn its provider's rate limit cut off, told to carry on.
//
// The harness tries a refused request again for a moment, and one that keeps
// being refused ends the turn. Nothing took it up after that: on 30 December
// 2026 eight agents on one account were cut off within the hour, and sat for
// up to an hour and forty minutes until somebody typed into them.
//
// So a turn that ended on a limit is due again a few minutes on, later after
// each one that fails the same way, and left alone after `LIMITED_WAITS` of
// them: past five hours, which is a plan's own window. A turn that begins,
// whoever began it, takes it off the list. One at a time, `LIMITED_APART_MS`
// between them: they share the account, and all at once meet the limit again.
//
// Pure: lines in, agents out. No I/O, no clock — `now` is handed in.

const MINUTE = 60_000

/** How long after each cut-off turn in a row it is told to carry on. */
export const LIMITED_WAITS: readonly number[] = [5, 10, 20, 40, 60, 60, 60, 60].map(
  (minutes) => minutes * MINUTE,
)

/** How long between telling one agent and the next. */
export const LIMITED_APART_MS = 30_000

/** Past this a cut-off turn is history: its agent, opened again, is not told by itself. */
export const LIMITED_STALE_MS = 6 * 60 * MINUTE

/** The lines the fold reads. */
export const LIMITED_READS = [
  'turn_started',
  'turn_done',
  'task_done',
  'task_removed',
  'agent_closed',
] as const

/** What the agent is told: about the limit, and never its first instruction again. */
export const CONTINUE_AFTER_LIMIT =
  'Your last turn was cut off by the rate limit of the account you run on — that is the error above, and nothing you did. Carry on from where you stopped, and do not start the task over.'

/** One agent, as far as limits go. */
export interface Limited {
  /** Turns in a row a limit ended. */
  times: number
  /** When the last of them ended, while nothing has begun since; null otherwise. */
  since: number | null
}

const LIMIT = /rate.?limit|status 429|\b429 |too many requests|overloaded|usage limit/i

/** Whether a turn's recorded end says its provider was limiting it. */
export function endedOnLimit(event: TadeEvent): boolean {
  const { status, why } = event.detail
  return status === 'error' && typeof why === 'string' && LIMIT.test(why)
}

/** Take one line in. A line it does not read changes nothing. */
export function limitedStep(limited: Map<string, Limited>, event: TadeEvent): void {
  const { task } = event
  // A chat or a thread has somebody in it, who sees the error and answers it.
  if (!task || isChatTask(task) || isThreadAgent(task)) return
  switch (event.type) {
    case 'turn_started': {
      const one = limited.get(task)
      if (one) one.since = null
      return
    }
    case 'turn_done':
      if (endedOnLimit(event)) {
        const times = (limited.get(task)?.times ?? 0) + 1
        limited.set(task, { times, since: Date.parse(event.ts) })
      } else limited.delete(task)
      return
    case 'task_done':
    case 'task_removed':
    case 'agent_closed':
      limited.delete(task)
      return
  }
}

/** The tasks whose agents are due to be told to carry on at `now`, longest waiting first. */
export function limitedDue(limited: ReadonlyMap<string, Limited>, now: number): string[] {
  return [...limited]
    .flatMap(([task, { times, since }]) => {
      const wait = LIMITED_WAITS[times - 1]
      if (since === null || wait === undefined) return []
      const past = now - since
      return past >= wait && past < LIMITED_STALE_MS ? [{ task, since }] : []
    })
    .sort((a, b) => a.since - b.since)
    .map((one) => one.task)
}
