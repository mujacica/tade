import { type ChatPlace, type FoundPage, PROTOCOL_VERSION } from './protocol.ts'
import { inTime } from './request.ts'

// Finding something in the whole conversation with Tade, and opening it there.
//
// `GET /api/chat/find?q=…` answers with what was found, newest first, and where
// to carry on from. `GET /api/chat/page?page=…` answers with a stretch of the
// record, so a line from weeks ago opens without reading everything after it.
//
// **The window reads the record in pieces, on a thread of its own**, and never
// holds it. One ask is one bounded piece of work: a page that stops asking has
// stopped the search, and closing the request stops the piece in flight.
//
// **Only words a page would be sent are searched.** A line is cleaned first and
// matched after, so a search can never tell somebody part of a key that cleaning
// takes out.

/** How long the words looked for may be. */
export const FIND_WORDS = 200
/** How long one ask may take before the page is told it could not be read now. */
export const FIND_MS = 20_000

/** A line's id, as `earlier.ts` compares it. */
const LINE_ID = /^[\w:.#-]{1,64}$/
/**
 * A place in the record: where a page of it ends, as its harness spells that,
 * and perhaps a line in that page. `~` is before that line and `^` after it.
 */
const PLACE = /^[\w+=-]{1,80}([~^][\w:.#-]{0,64})?$/

/** What is looked for, and from where. */
export interface FindAsk {
  /** Every one of these is in a line that is found. Lower case. */
  words: readonly string[]
  /** Only lines from before this one. */
  before: string
  /** Where the last answer said to carry on from, or null to start. */
  from: string | null
  /** Whose conversation (`talks.ts`): Tade's unless said. */
  whose?: string
}

/** A stretch of the record: a place in it, or the lines around one line there. */
export interface PlaceAsk {
  page: string
  around: string | null
  /** Whose conversation (`talks.ts`): Tade's unless said. */
  whose?: string
}

/** The window's half. `signal` is the page having stopped asking. */
export interface WebFinding {
  find(ask: FindAsk, signal: AbortSignal): Promise<FoundPage>
  place(ask: PlaceAsk, signal: AbortSignal): Promise<ChatPlace>
}

export const NOT_FOUND = (why: FoundPage['why']): FoundPage => ({
  v: PROTOCOL_VERSION,
  found: [],
  pages: [],
  next: null,
  to: null,
  why,
})
export const NO_PLACE = (why: ChatPlace['why']): ChatPlace => ({
  v: PROTOCOL_VERSION,
  rows: [],
  older: null,
  newer: null,
  why,
})

/** The words of a search, each once and in lower case; none where there is nothing to look for. */
export function wordsIn(said: string | null): string[] {
  if (said === null || said.length > FIND_WORDS) return []
  return [...new Set(said.toLowerCase().split(/\s+/))].filter((one) => one !== '')
}

export async function findHere(
  query: URLSearchParams,
  finding: WebFinding | undefined,
  signal: AbortSignal,
  whose?: string,
): Promise<FoundPage> {
  const words = wordsIn(query.get('q'))
  const before = query.get('before') ?? ''
  const from = query.get('from')
  if (finding === undefined) return NOT_FOUND('off')
  if (words.length === 0 || !LINE_ID.test(before)) return NOT_FOUND(null)
  if (from !== null && !PLACE.test(from)) return NOT_FOUND(null)
  return await inTime(
    finding.find({ words, before, from, ...(whose === undefined ? {} : { whose }) }, signal),
    FIND_MS,
    NOT_FOUND('unread'),
  )
}

export async function placeHere(
  query: URLSearchParams,
  finding: WebFinding | undefined,
  signal: AbortSignal,
  whose?: string,
): Promise<ChatPlace> {
  const page = query.get('page') ?? ''
  const around = query.get('around')
  if (finding === undefined) return NO_PLACE('off')
  if (!PLACE.test(page)) return NO_PLACE(null)
  if (around !== null && !LINE_ID.test(around)) return NO_PLACE(null)
  return await inTime(
    finding.place({ page, around, ...(whose === undefined ? {} : { whose }) }, signal),
    FIND_MS,
    NO_PLACE('unread'),
  )
}
