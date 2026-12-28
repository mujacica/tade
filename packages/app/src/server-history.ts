import type { PlaceRead } from './servers.ts'

// The history of an agent on a linked server, as the pane holds it while no
// terminal here is it: `work` pages (`@tade/web`'s `WorkPageOut`) put
// together by their events' numbers, so it scrolls back as a local agent's
// does (`wire/server-agent.ts` asks; `agentScreen` draws).
//
// **One record, numbered, never a gap.** Every number is good only in its own
// record, so a page of another one starts again from it. The newest page is
// asked again every few seconds, and an agent that did more than a page's
// worth meanwhile leaves the page held and the newest apart: what is between
// is read back from the newest with `before` until the two meet
// (`withNewest`'s `gap`), never drawn as if they touched.
//
// Pure: no `node:` import, no clock, nothing awaited.

/** One event of a page, as a server sent it: read, never trusted beyond its number. */
export type HistoryEvent = Readonly<Record<string, unknown>> & { readonly n: number }

/** A `work` page with the fields this reads. */
export interface HistoryPage {
  record: string
  /** Oldest first. */
  events: readonly HistoryEvent[]
  /** What to pass as `before` for the events before these; null at the beginning. */
  earlier: number | null
}

/** The history held of one agent: every page read of it, together, and what `agentScreen` draws. */
export interface HistoryHeld extends HistoryPage {
  /** The pages as one, in the shape of a page, for `agentScreen`: the same object until they change. */
  read: PlaceRead
}

/** The most events held of one agent: past them, older pages are not read in. */
export const HISTORY_HELD_MOST = 2_000

/** How many events a page is asked for, as `HISTORY_QUERY` asks the newest. */
const PAGE = 100

/** The query for the page before `earlier` in `record`. */
export function olderQuery(record: string, earlier: number): string {
  return new URLSearchParams({
    limit: String(PAGE),
    before: String(earlier),
    record,
  }).toString()
}

/**
 * A body as a page with events in it, or null for one that is not — a page
 * that says why it holds nothing, a refusal, words that are not JSON. Events
 * with no number are dropped: nothing could put them in their place.
 */
export function pageOf(body: string | null): HistoryPage | null {
  if (body === null) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const { record, events, earlier } = parsed as Record<string, unknown>
  if (typeof record !== 'string' || !Array.isArray(events)) return null
  const numbered = events.filter(
    (one): one is HistoryEvent =>
      typeof one === 'object' && one !== null && Number.isSafeInteger((one as HistoryEvent).n),
  )
  return {
    record,
    events: numbered,
    earlier: typeof earlier === 'number' && Number.isSafeInteger(earlier) ? earlier : null,
  }
}

/** A page held as it is: the first read of an agent, or one of another record. */
export function heldOf(page: HistoryPage): HistoryHeld {
  return held(page.record, page.events, page.earlier)
}

/**
 * The newest page, put with what is held. `gap` is not null where the two do
 * not meet — the newest starts past the newest held, and there is more before
 * it — and is the `before` to read next; hand what it reads to `joined` and
 * this again. Another record, or nothing held, starts again from the page.
 */
export function withNewest(
  was: HistoryHeld | null,
  page: HistoryPage,
): { held: HistoryHeld; gap: number | null } {
  const last = was?.events.at(-1)
  if (was === null || was.record !== page.record || last === undefined) {
    return { held: heldOf(page), gap: null }
  }
  const first = page.events[0]
  // Nothing newer said: what is held stands.
  if (first === undefined) return { held: was, gap: null }
  if (first.n > last.n && page.earlier !== null && page.earlier > last.n) {
    return { held: was, gap: page.earlier }
  }
  // The held events before the page, then the page: the newest of them may
  // have been a message still being written, which the page has whole.
  const kept = was.events.filter((one) => one.n < first.n)
  const events = [...kept, ...page.events]
  // The same page read again is the same history, the same objects: the pane
  // is kept from the last frame rather than drawn again every few seconds.
  const same =
    events.length === was.events.length && events.every((one, at) => sameEvent(one, was.events[at]))
  if (same) return { held: was, gap: null }
  // An agent watched for long outgrows what is held: its oldest go, and
  // where they would be read back from is where they went.
  const over = events.length - HISTORY_HELD_MOST
  if (over > 0) {
    const left = events.slice(over)
    return { held: held(page.record, left, left[0]?.n ?? page.earlier), gap: null }
  }
  return {
    held: held(page.record, events, kept.length > 0 ? was.earlier : page.earlier),
    gap: null,
  }
}

/**
 * A page read back with `before`, put in front of `page`: what fills a gap
 * between what is held and the newest, one page at a time.
 */
export function joined(older: HistoryPage, page: HistoryPage): HistoryPage {
  if (older.record !== page.record) return page
  const first = page.events[0]?.n ?? Number.POSITIVE_INFINITY
  return {
    record: page.record,
    events: [...older.events.filter((one) => one.n < first), ...page.events],
    earlier: older.earlier,
  }
}

/**
 * An older page, put in front of what is held: scrolling back. A page of
 * another record is not this history's, and what is held stands; so it does
 * past `HISTORY_HELD_MOST` events.
 */
export function withOlder(was: HistoryHeld, page: HistoryPage): HistoryHeld {
  if (page.record !== was.record || was.events.length >= HISTORY_HELD_MOST) return was
  const first = was.events[0]?.n ?? Number.POSITIVE_INFINITY
  const older = page.events.filter((one) => one.n < first)
  if (older.length === 0 && page.earlier === was.earlier) return was
  return held(was.record, [...older, ...was.events], page.earlier)
}

function held(record: string, events: readonly HistoryEvent[], earlier: number | null) {
  // `full`: as much is held as will be, so the row above says older is there
  // without offering to read it.
  const full = earlier !== null && events.length >= HISTORY_HELD_MOST
  const body = JSON.stringify({ record, events, earlier, full })
  return { record, events, earlier, read: { body, refused: null } }
}

function sameEvent(one: HistoryEvent, other: HistoryEvent | undefined): boolean {
  if (one === other) return true
  return other !== undefined && one.n === other.n && JSON.stringify(one) === JSON.stringify(other)
}
