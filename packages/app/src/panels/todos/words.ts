import { keptWords, type Todo, todoKept } from '@tade/core/pure'

// What a to-do's row says beside its marks: read by the drawing and by the filter, so
// whatever can be read on a row finds it.

/** When something comes back, in this machine's own clock: `Mon 4 Jan, 09:00`. */
function momentWords(at: number): string {
  const day = new Date(at)
  const date = day.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  return `${date}, ${day.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
}

/** When one left until a time comes back, or since when it is due; empty for any other. */
export const untilWords = (todo: Todo, now: number): string =>
  todo.until === null
    ? ''
    : `${todo.until <= now ? 'due since' : 'back'} ${momentWords(todo.until)}`

/** Everything beside the marks but how long ago it was said. */
export function besideWords(todo: Todo, now: number): string {
  const kept = todoKept(todo)[0]?.kept
  return [
    todo.confirmed === null ? '' : 'done',
    todo.kind === 'yours' ? 'no agent' : '',
    kept ? keptWords(kept) : '',
    untilWords(todo, now),
  ]
    .filter(Boolean)
    .join(' ')
}
