import { NOTHING_SAID, PROTOCOL_VERSION, SAID_PAGE, type SaidPage, type WebSaid } from '@tade/web'
import { type SaidAnswer, saidWords } from '@tade/workbench'
import type { SaidReading } from './said.ts'

// The window's half of finding what agents said from a page (`@tade/web`'s
// `said-find.ts`): the same search ctrl+k and `tade_search_said` make
// (`wire/said.ts`), every project's agents, out of the index of what was said.
// What it hands over was cleaned before it was kept, and it is only ever what
// was said: a call or what it printed is never in the index.
//
// **One ask from a page is answered whole where it can be.** A search reads
// agents into the index for at most `READ_MS` (`work-said.ts`) and says who is
// not all read in yet (`behind`); ctrl+k asks again by itself, and a page's Find
// asks once, so it is asked again here until nobody is behind, and agents'
// records that are busy a second later, for `SAID_READING_MS` — under the
// route's own `SAID_MS`. Whatever is still behind then is counted on the answer.

/** The kinds a page is told of: everything the index keeps. */
const KINDS = new Set(['sent', 'reply', 'thought', 'question', 'answered'])

/** How long one ask keeps reading agents in, and waiting for busy records, before it answers. */
export const SAID_READING_MS = 12_000
/** How long busy records are left before they are asked again. */
export const SAID_BUSY_MS = 1_000

export interface SaidFinding {
  /** The search, or null where agents' records cannot be read here. */
  reading(): SaidReading | null
  /** A search that went wrong, said at the machine. */
  trouble(err: Error): void
  /** The clock and a wait, for a test; `Date.now` and a timer unless said. */
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

export function saidFor(one: SaidFinding): WebSaid {
  const now = one.now ?? Date.now
  const wait = one.wait ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)))
  return {
    async find(words, signal) {
      const reading = one.reading()
      if (reading === null) return NOTHING_SAID('off')
      const asked = saidWords(words.join(' '))
      if (asked.length === 0) return NOTHING_SAID(null)
      const until = now() + SAID_READING_MS
      for (;;) {
        let answer: SaidAnswer
        try {
          answer = await reading.search({ words: asked, project: null, limit: SAID_PAGE })
        } catch (err) {
          const why = err instanceof Error ? err.message : String(err)
          if (/busy/.test(why)) {
            if (signal.aborted || now() + SAID_BUSY_MS >= until) return NOTHING_SAID('busy')
            await wait(SAID_BUSY_MS)
            continue
          }
          if (!signal.aborted)
            one.trouble(new Error(`what agents said could not be searched: ${why}`))
          return NOTHING_SAID('unread')
        }
        const behind = answer.behind?.length ?? 0
        if (behind === 0 || signal.aborted || now() >= until) return pageOf(answer, behind)
      }
    },
  }
}

function pageOf(answer: SaidAnswer, behind: number): SaidPage {
  return {
    v: PROTOCOL_VERSION,
    found: answer.found
      .filter((found) => KINDS.has(found.kind))
      .map((found) => ({
        task: found.task,
        n: found.n,
        at: found.at,
        kind: found.kind as SaidPage['found'][number]['kind'],
        said: found.said,
      })),
    behind,
    why: null,
  }
}
