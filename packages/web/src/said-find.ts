import { PROTOCOL_VERSION, type SaidPage } from './protocol.ts'
import { inTime } from './request.ts'

// Finding what agents said, across every agent's conversation: `GET /api/said?q=…`
// answers with what was found, newest first, out of the index of what was said
// the window keeps (`@tade/journal-index-core`'s `said.ts`).
//
// **What was said, never what a tool printed**, and cleaned before it was kept,
// so a search here can never answer whether a key was there. It is Find's
// "Search the conversations", beside the conversation with Tade
// (`finding.ts`): one ask, the newest of what has every word.

/** How long the words looked for may be. */
export const SAID_WORDS = 200
/** How many one ask answers. */
export const SAID_PAGE = 40
/** How long one ask may take before the page is told it could not be read now. */
export const SAID_MS = 20_000

/** The window's half. `signal` is the page having stopped asking. */
export interface WebSaid {
  find(words: readonly string[], signal: AbortSignal): Promise<SaidPage>
}

export const NOTHING_SAID = (why: SaidPage['why']): SaidPage => ({
  v: PROTOCOL_VERSION,
  found: [],
  behind: 0,
  why,
})

/** The words of a search, each once and in lower case; none where there is nothing to look for. */
export function saidWordsIn(said: string | null): string[] {
  if (said === null || said.length > SAID_WORDS) return []
  return [...new Set(said.toLowerCase().split(/\s+/))].filter((one) => one !== '')
}

export async function saidHere(
  query: URLSearchParams,
  said: WebSaid | undefined,
  signal: AbortSignal,
): Promise<SaidPage> {
  if (said === undefined) return NOTHING_SAID('off')
  const words = saidWordsIn(query.get('q'))
  if (words.length === 0) return NOTHING_SAID(null)
  return await inTime(said.find(words, signal), SAID_MS, NOTHING_SAID('unread'))
}
