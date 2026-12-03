import type { TadeEvent } from './events.ts'

// What became of words for an agent that were not said to it, in one reading of
// the line, for the window, the orchestrator and the account of a task.

/** How words for an agent stand: kept to be tried again, perhaps typed, or never said. */
export type Unsent = 'waiting' | 'unsure' | 'lost'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * What a `message_unsent` line says, with the words themselves as `clean` gives
 * them; without it they are left out. Null for any other line.
 */
export function unsentSaid(event: TadeEvent, clean?: (words: string) => string): string | null {
  if (event.type !== 'message_unsent') return null
  const why = text(event.detail.why).replace(/[.\s]+$/, '') || 'nobody said why'
  const who = `${event.task}’s agent`
  const stands = event.detail.stands
  const head =
    stands === 'waiting'
      ? `A message for ${who} waits: ${why}. It is tried again until it can be typed, at the latest when the agent’s next turn ends. Stopping the agent drops it.`
      : stands === 'unsure'
        ? `A message for ${who} may have been typed or not: ${why}. It is not sent again, so look in its lane.`
        : `A message for ${who} was not delivered: ${why}. It is not sent again.`
  return clean === undefined ? head : `${head} The message: ${clean(text(event.detail.said))}`
}
