// What the page concludes about the connection, and the words it says about it.
//
// **Nothing here touches the DOM**, so it is importable by a test as well as by
// the page. `src/stream.ts` has the same rule in TypeScript — a browser cannot
// import that file — and `test/client.test.ts` asserts the two agree over a
// table, so the copy cannot drift. Written out twice deliberately, because the
// alternative is a build step for one function.
//
// **The rule that keeps the page honest.** When the stream drops, every row
// keeps its last state and the page gains one line: no row changes, no count
// changes, nothing becomes nought. *Unreachable is never stopped* — a sleeping
// laptop runs nothing, and a page that drew `0 working` because it could not
// ask would be lying about somebody's morning.

/** How long after the last frame a stream stops counting as live. 15s + slack. */
export const STALE_AFTER_MS = 20_000

/** 1, 2, 4, 8, 15 and then every 15 seconds. */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 15_000]

export function backoffAt(tries) {
  const at = Math.min(Math.max(0, tries), BACKOFF_MS.length - 1)
  return BACKOFF_MS[at] ?? 15_000
}

/**
 * The four states, told apart by what happened rather than by how long ago.
 *
 * `closed` first and whatever else is true: a server that said why is the one
 * answer no timeout can improve on.
 */
export function connectionOf(seen, now) {
  if (seen.ended !== null && seen.ended !== undefined) {
    return { kind: 'closed', why: seen.ended }
  }
  if (!seen.open) return { kind: 'unreachable', sinceAt: seen.lastAt }
  if (now - seen.lastAt > STALE_AFTER_MS) return { kind: 'stale', sinceAt: seen.lastAt }
  return { kind: 'live', sinceAt: seen.lastAt }
}

/**
 * How many failed reopens are a tunnel that blinked, rather than a machine that
 * has gone.
 *
 * Derived from the backoff curve rather than chosen: once the wait has climbed
 * to its ceiling, the page has spent the whole of 1+2+4+8 seconds getting
 * nowhere, and calling that *reconnecting* for the next hour would be a page
 * that never admits it cannot reach anything.
 */
export const GIVEN_UP_AFTER = BACKOFF_MS.length

/**
 * What the page says it is, which is the connection plus how the retries are
 * going.
 *
 * `connectionOf` is deliberately not asked to know this: what it is for is what
 * the *stream* did, and a closed stream is one state however many times it has
 * been reopened. Whether that is worth a bar at the top of somebody's phone is
 * the page's question, and the answer is how many tries have failed.
 */
export function standingOf(connection, tries = 0) {
  if (connection.kind !== 'unreachable') return connection.kind
  return tries >= GIVEN_UP_AFTER ? 'unreachable' : 'reconnecting'
}

/**
 * How a page with **no session** stands: `unpaired` where Tade itself answered
 * and said this device is not let in — a `401` or a `403`, and nothing else —
 * and `unreachable` for every other answer, which is not Tade's word about
 * this device: no answer at all (`0`), or the proxy in front saying Tade is
 * not behind it (Caddy's `502` while `tade serve` restarts), or any other.
 * Drawn as *not paired*, a restart sent a phone that was paired to a pairing
 * screen with nothing to scan.
 *
 * Never `reconnecting`, which is a stream retrying — and a page with no session
 * opens no stream, so drawing it was a page that looked like a broken
 * connection when the one thing to do was scan the code at the machine.
 */
export function outsideOf(status) {
  return status === 401 || status === 403 ? 'unpaired' : 'unreachable'
}
