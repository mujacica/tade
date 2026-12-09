import type { TadeEvent } from '@tade/core/events'
import { lineOf } from './segments.ts'

// A line held to a size, for a journal whose lines travel one to a frame (a
// node's, given to its master over `tade/1`): one too large for a frame could
// never be given, and since the chain runs over every line, nothing after it
// could be either. So it is made to fit **as it is written**, never on the way
// out — the journal holds the line it gives, and the chain is over that.
//
// What is cut is the longest strings in its `detail`, each saying so in its own
// words, so the line keeps its shape and every figure in it: a `usage` line
// still folds into the spend. Only a detail with no long string left to cut is
// put aside whole, and that says so too.

/** A string this long or shorter is never cut: the words saying so would be longer than what they saved. */
const SHORTEST = 128

/** The size of a line as it travels: the JSON string it is sent as, in bytes. */
export function travellingBytes(line: string): number {
  return Buffer.byteLength(JSON.stringify(line))
}

/**
 * The event as it may be written under `max` bytes (`travellingBytes`): itself
 * where it fits, otherwise with the longest strings of its detail cut, then
 * with its detail put aside. Never longer than `max` unless `max` cannot hold
 * the event's own fields.
 */
export function fitted(event: TadeEvent, max: number): TadeEvent {
  const size = travellingBytes(lineOf(event))
  if (size <= max) return event
  const detail = structuredClone(event.detail)
  for (;;) {
    const longest = longestString(detail)
    if (longest === null || longest.value.length <= SHORTEST) break
    longest.set(cut(longest.value))
    const tried = { ...event, detail }
    if (travellingBytes(lineOf(tried)) <= max) return tried
  }
  return {
    ...event,
    detail: {
      cut: `the line was ${size} bytes as written, more than a line of this journal may be (${max}), and was not kept`,
    },
  }
}

/** The words a cut string ends with, which say how long it was. */
const CUT = /… \(cut from (\d+) characters, too long for a line\)$/

/** Half of a string, ending where a character does, and saying it was cut and from how long. */
function cut(value: string): string {
  const marked = CUT.exec(value)
  const body = marked ? value.slice(0, marked.index) : value
  const from = marked ? Number(marked[1]) : value.length
  let keep = Math.floor(body.length / 2)
  // Never half of a surrogate pair.
  const code = body.charCodeAt(keep - 1)
  if (code >= 0xd800 && code <= 0xdbff) keep--
  return `${body.slice(0, keep)}… (cut from ${from} characters, too long for a line)`
}

interface Found {
  value: string
  set(value: string): void
}

/** The longest string anywhere in a value, and how to put another in its place. */
function longestString(root: Record<string, unknown> | unknown[]): Found | null {
  let best: Found | null = null
  const walk = (node: Record<string, unknown> | unknown[]): void => {
    const entries: [string | number, unknown][] = Array.isArray(node)
      ? node.map((value, i) => [i, value])
      : Object.entries(node)
    for (const [key, value] of entries) {
      if (typeof value === 'string') {
        if (best === null || value.length > best.value.length) {
          best = {
            value,
            set: (next) => {
              ;(node as Record<string | number, unknown>)[key] = next
            },
          }
        }
      } else if (value !== null && typeof value === 'object') {
        walk(value as Record<string, unknown> | unknown[])
      }
    }
  }
  walk(root)
  return best
}
