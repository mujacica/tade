import { printable } from '@tade/core'
import { type Answer, LinkError, type RemoteLink } from '@tade/remotes-core'

// A press in this window, carried out on another machine — stop, park, remove,
// rename and the rest — asked until it is known what came of it.
//
// **A machine that was slow is not a machine that did nothing.** On 2 December
// a Remove was done on the hub in half a second, and the hub's Tade then
// answered nothing for eight more; the window said its Tade was not open, and
// went on offering Remove for an agent that was gone. So: the press has one
// key, and is asked again with it — across a busy Tade, a dropped connection, a
// link coming back — until that machine says what happened, which it keeps by
// that key (`receipts.ts`) and never does twice. Meanwhile it is said to be
// checking, and "nothing was done" is said only where nothing can have arrived.

/** How long a press is asked about before it is said not to be known. */
export const PRESS_MS = 120_000
/** How long before somebody looking is told it is being checked. */
export const CHECKING_AFTER_MS = 2_500
/** One try, and the wait between two. */
const TRY_MS = 15_000
const AGAIN_MS = 1_000

/** What came of it is not known: it may have been done there. */
export class NotKnown extends Error {}

/** Nothing was done there: no try can have reached that machine. Says why, and not yet that nothing was done. */
export class NotSent extends Error {}

export interface PressThere {
  machine: string
  /** The link to it now, asked again at every try. */
  reach(machine: string): { link: RemoteLink; live: boolean } | null
  path: string
  /** What is asked, with its one key, made again at every try: what it echoes of that machine moves. */
  body(): Record<string, unknown>
  /** Told once, where it is taking a while: what to say to whoever pressed it. */
  checking?(said: string): void
  /** How long it may take in all; `PRESS_MS` unless said. */
  within?: number
  now?: () => number
}

/** The answer to a press there, however long it takes to be heard; throws what to say where there is none. */
export async function pressThere(press: PressThere): Promise<Answer> {
  const { machine } = press
  const now = press.now ?? Date.now
  const until = now() + (press.within ?? PRESS_MS)
  let sent = false
  let last = ''
  let told = false
  const tell = () => {
    if (told) return
    told = true
    press.checking?.(`${machine} has not answered yet: it may be done there, checking…`)
  }
  const slow = setTimeout(tell, CHECKING_AFTER_MS)
  try {
    for (;;) {
      const held = press.reach(machine)
      if (held === null) {
        if (sent) break
        throw new NotSent(`${machine} is not a remote here any more`)
      }
      try {
        const left = Math.max(1, until - now())
        const answer = await held.link.request(machine, press.path, press.body(), {
          again: true,
          within: Math.min(TRY_MS, left),
        })
        if (!unclear(answer)) return answer
        // Refused for an old picture it did nothing; the tries before it may have.
        sent ||= errorOf(answer) !== 'stale'
        last = `it answered ${answer.status}`
        // A record of it begun and not of how it went: asking again says the same.
        if (errorOf(answer) === 'unsure') break
      } catch (err) {
        if (!(err instanceof LinkError)) throw err
        sent ||= err.sent
        last = printable(err.message)
        if (!sent) throw new NotSent(last)
      }
      tell()
      if (now() + AGAIN_MS >= until) break
      await new Promise((resolve) => setTimeout(resolve, AGAIN_MS))
    }
  } finally {
    clearTimeout(slow)
  }
  throw new NotKnown(
    `${machine} was asked and has not said what came of it${last === '' ? '' : ` (${last})`}: it may have been done there. Its row here says so once it answers.`,
  )
}

/** The same for a press, with what is known said to whoever pressed it. */
export async function pressed(press: PressThere): Promise<Answer> {
  try {
    return await pressThere(press)
  } catch (err) {
    if (err instanceof NotSent) throw new Error(`${err.message}, so nothing was done there`)
    throw err
  }
}

/**
 * An answer that does not say what came of it: that machine's own trouble, a
 * press half recorded, or that this window's picture is old. The last is asked
 * again with the newer one, first try or not, because the link asks again by
 * itself under one picture: a try before this answer may have done it, and an
 * old picture says nothing of that. Safe, since the key is what it is done by.
 */
function unclear(answer: Answer): boolean {
  if (answer.status >= 500 || answer.status === 429) return true
  const error = errorOf(answer)
  return error === 'unsure' || error === 'stale'
}

function errorOf(answer: Answer): unknown {
  const body = typeof answer.body === 'object' && answer.body !== null ? answer.body : {}
  return 'error' in body ? body.error : null
}

/** What to say of something asked there with no key, whose answer never came: it may have been done. */
export function maybeDone(err: unknown, machine: string): Error {
  if (!(err instanceof LinkError)) return err instanceof Error ? err : new Error(String(err))
  const said = printable(err.message)
  return err.sent
    ? new NotKnown(
        `${machine} did not say what came of it (${said}): it may have been done there, so look before doing it again`,
      )
    : new Error(`${said}, so nothing was done there`)
}
