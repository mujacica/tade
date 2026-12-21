import { pathRootsVersion, withoutPaths } from './fields.ts'
import { withoutCredentials } from './screen.ts'

// The words of one line of the conversation with Tade, as a page is sent them.
//
// **Every line is cleaned, a person's own included**: every key Tade knows of,
// anything shaped like a credential and every machine path is taken out, each
// one `…`. A model quotes what its tools answered, and a person pastes a key
// into a message by mistake; neither is something a page has to be sent. The
// keys go first, because a key with a `/` in it would otherwise lose a piece
// to the path rule and have the rest let through.
//
// **Kept by the words, because the projection is made again on every beat**
// for every device, and a conversation is hundreds of lines that did not move.
// The keeping is let go whenever the keys Tade knows change, so a key learned a
// moment ago is taken out of lines cleaned before it was.

/** How many lines' words are kept cleaned: more than a window holds of one conversation. */
const KEPT = 2_000

let keys = ''
let rootsVersion = pathRootsVersion()
const made = new Map<string, string>()

/**
 * A line's words, cleaned.
 *
 * While a line is still being written its last word is held back: half of a
 * key or of a path is not shaped like either, so it would go out and the whole
 * of it would be taken out a moment later. Words that are still coming are
 * never kept, because the next ones replace them.
 */
export function chatWords(text: string, known: readonly string[], writing = false): string {
  if (writing) return cleaned(finished(text), known)
  const now = known.join('\n')
  const version = pathRootsVersion()
  if (now !== keys || version !== rootsVersion) {
    keys = now
    rootsVersion = version
    made.clear()
  }
  const held = made.get(text)
  if (held !== undefined) return held
  const clean = cleaned(text, known)
  made.set(text, clean)
  for (const oldest of made.keys()) {
    if (made.size <= KEPT) break
    made.delete(oldest)
  }
  return clean
}

/** All of it up to the last space or line end: the words that have all arrived. */
export function finished(text: string): string {
  let to = text.length
  while (to > 0 && !/\s/.test(text[to - 1] ?? '')) to -= 1
  return text.slice(0, to)
}

const cleaned = (text: string, known: readonly string[]) =>
  withoutPaths(withoutCredentials(text, known))
