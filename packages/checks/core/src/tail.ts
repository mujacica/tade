import { failureReader, type NamedFailure, plain } from './outcome.ts'
import type { Failing } from './port.ts'

// How a run's output is kept: its end, because that is where a command says
// how it went — and the failures it named, wherever they were.
//
// The end alone was not enough. A red suite prints one block per failure,
// code frame and all, and ten of them are more than the room there is: a run
// of ten failures in five files was recorded with the last four and three of
// the files, and the other six could not be named by anybody, nor run again
// on their own when a red batch was narrowed (`narrowingCommand` reads the
// files out of this). So each failure — vitest's and jest's `FAIL` line, and
// bun's `(fail)` with the file header it was under and what it said — is kept
// when the output above the end is cut, at the front, under a line of Tade's
// own that says it was cut.
//
// Bun is why a failure is more than a line. It names a file once, as a
// header, and ends a red run with a recap of `(fail) test` lines and no file:
// slopmmelier's batch went red three times one night with a 4,000-character
// tail that said `(fail) (unnamed)` — a hook that timed out — and nothing
// about where, so nothing could be run again on its own.

/** Of the room, how much the names may take when there are any. */
const NAMES_SHARE = 4

/**
 * How many failing files a run's record keeps, whatever the tail holds: a
 * full run at 7a487708 failed about 165 tests, and the tail named the first
 * few and `[and 159 more]`. A few hundred names is every file of a red suite
 * here and still a line of a record, not a log.
 */
export const FAILING_KEPT = 300

/** How many failures are held while a run goes on: the rest are counted, and the last kept. */
const FAILURES_HELD = 1_000

/** How long a line is read for a failing file before its front is let go. */
const LINE_CHARS = 4_000

/** What opens the failures kept at the front of a cut tail. */
export const CUT_HEAD = '[cut from the front of this output, the failures it named:]'

export interface KeptTail {
  /** More of what the command printed. */
  add(chunk: string): void
  /** What is kept: at most the room it was made with. */
  text(): string
  /**
   * Every file it named as failing (`failureReader`), read from all of what
   * it printed rather than from the tail, in the order named, at most
   * `FAILING_KEPT` of them and the rest counted.
   */
  failing(): Failing
}

/**
 * Keep what a command prints within `room` characters: the end, and, once
 * anything above the end is cut, the failures it named. Holds a few times the
 * room while it runs rather than everything, because a suite prints megabytes.
 */
export function keepTail(room: number): KeptTail {
  // Only ever cut just after a newline, so it always starts at the start of a
  // line and a name is read whole.
  let held = ''
  // Every character it printed, and where the line still being printed began.
  let total = 0
  let line = ''
  const reader = failureReader()
  // Held as the reader handed them out, and said only when asked: bun's
  // `^ a beforeEach/afterEach hook timed out` comes on the line after its
  // `(fail)`, and is added to the failure then.
  const failures: NamedFailure[] = []
  let dropped = 0
  let lastOver: NamedFailure | null = null
  const files: string[] = []
  const seen = new Set<string>()
  let more = 0
  const file = (one: string | null) => {
    if (!one || seen.has(one)) return
    seen.add(one)
    if (files.length < FAILING_KEPT) files.push(one)
    else more += 1
  }
  const hold = (failure: NamedFailure) => {
    if (failures.length < FAILURES_HELD) failures.push(failure)
    else {
      dropped += 1
      lastOver = failure
    }
  }
  // Lines read in order, each with the position it began at.
  const read = (text: string, from: number) => {
    let at = from
    for (const raw of text.split('\n')) {
      for (const one of plain(raw).split('\n')) {
        const said = reader.read(one, at)
        if (!said) continue
        file(said.failure?.file ?? said.file)
        if (said.failure) hold(said.failure)
      }
      at += raw.length + 1
    }
  }
  return {
    add(chunk) {
      const joined = line + chunk
      const begun = total - line.length
      total += chunk.length
      const ended = joined.lastIndexOf('\n')
      if (ended === -1) line = joined.slice(-LINE_CHARS)
      else {
        read(joined.slice(0, ended), begun)
        line = joined.slice(ended + 1).slice(-LINE_CHARS)
      }
      held += chunk
      if (held.length <= room * 4) return
      held = held.slice(lineAfter(held, held.length - room * 2))
    },
    text() {
      const front = total - held.length
      if (front === 0 && held.length <= room) return held
      // What is cut to make room for the names is cut by the same rule
      // whether or not there are any, so asking never depends on how the
      // output arrived.
      const at = lineAfter(held, held.length - (room - Math.floor(room / NAMES_SHARE)))
      // A failure is said at the front when where it began is cut: its file
      // header may be all that says which file a `(fail)` in the end was in.
      const cut = front + at
      const over = lastOver as NamedFailure | null
      const all = said(
        [...failures, ...(over ? [over] : [])].filter((one) => one.at < cut),
        Math.floor(room / NAMES_SHARE) - 1,
        over && over.at < cut ? dropped - 1 : dropped,
      )
      return all === null ? held.slice(-room) : `${all}\n${held.slice(at)}`
    },
    failing() {
      // The last line, which may never have ended, is read too, and left
      // where it is: asking twice says the same.
      const out = [...files]
      let over = more
      const alone = failureReader()
      for (const one of plain(line).split('\n')) {
        const said = alone.read(one, 0)
        const named = said?.failure?.file ?? said?.file
        if (!named || seen.has(named) || out.includes(named)) continue
        if (out.length < FAILING_KEPT) out.push(named)
        else over += 1
      }
      return { files: out, more: over }
    },
  }
}

/** Where a cut at `from` goes so no line is split: just after the next newline. */
function lineAfter(text: string, from: number): number {
  if (from <= 0) return 0
  const newline = text.indexOf('\n', from - 1)
  return newline === -1 ? from : newline + 1
}

/**
 * The failures, said as cut, within `room`: each whole where it fits, as
 * short as still names it where it does not; what fits neither way is
 * counted, never dropped silently — and the last is always said, after the
 * count: it is the failure nearest the end, the one a stopped run was in when
 * it stopped. `uncounted` are failures named beyond what was held at all.
 */
function said(named: readonly NamedFailure[], room: number, uncounted = 0): string | null {
  // The same failure printed twice is said once.
  const seen = new Set<string>()
  const failures: { lines: string; short: string }[] = []
  for (const one of named) {
    const lines = one.lines.join('\n')
    if (seen.has(lines)) continue
    seen.add(lines)
    failures.push({ lines, short: one.short.join('\n') })
  }
  if (failures.length === 0) return null
  const final = failures.at(-1)
  const kept: string[] = []
  let used = CUT_HEAD.length + 1
  const total = failures.length + uncounted
  // Room for the count and the last failure is set aside whatever they come to.
  const more = `[and ${total} more]`.length + 1
  const lastRoom = (final?.short.length ?? 0) + 1
  for (const [i, one] of failures.entries()) {
    const last = i === failures.length - 1
    const reserve = last ? 0 : more + lastRoom
    const fits = (text: string) => used + text.length + 1 + reserve <= room
    const text = fits(one.lines) ? one.lines : fits(one.short) ? one.short : null
    if (text === null) break
    kept.push(text)
    used += text.length + 1
  }
  if (kept.length === failures.length && uncounted === 0) return [CUT_HEAD, ...kept, ''].join('\n')
  // Said only where it fits, which is everywhere but a room smaller than one name.
  const ends =
    final !== undefined && kept.length < failures.length && used + more + lastRoom <= room
      ? [final.short]
      : []
  const left = total - kept.length - ends.length
  return [CUT_HEAD, ...kept, `[and ${left} more]`, ...ends, ''].join('\n')
}

/**
 * A kept tail, split into the failures Tade kept at its front and the end of
 * the output, so that whoever shows the last lines of the end can still show
 * which failures it named. `named` is null where nothing was cut.
 */
export function splitKept(tail: string): { named: string | null; end: string } {
  if (!tail.startsWith(`${CUT_HEAD}\n`)) return { named: null, end: tail }
  const gap = tail.indexOf('\n\n')
  if (gap === -1) return { named: tail, end: '' }
  return { named: tail.slice(0, gap), end: tail.slice(gap + 2) }
}
