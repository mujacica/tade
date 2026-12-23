import { NOTHING_SAID, PROTOCOL_VERSION, SAID_PAGE, type SaidPage, type WebSaid } from '@tade/web'
import { saidWords } from '@tade/workbench'
import type { SaidReading } from './said.ts'

// The window's half of finding what agents said from a page (`@tade/web`'s
// `said-find.ts`): the same search ctrl+k and `tade_search_said` make
// (`wire/said.ts`), every project's agents, out of the index of what was said.
// What it hands over was cleaned before it was kept, and it is only ever what
// was said: a call or what it printed is never in the index.

/** The kinds a page is told of: everything the index keeps. */
const KINDS = new Set(['sent', 'reply', 'thought', 'question', 'answered'])

export interface SaidFinding {
  /** The search, or null where agents' records cannot be read here. */
  reading(): SaidReading | null
  /** A search that went wrong, said at the machine. */
  trouble(err: Error): void
}

export function saidFor(one: SaidFinding): WebSaid {
  return {
    async find(words, signal) {
      const reading = one.reading()
      if (reading === null) return NOTHING_SAID('off')
      const asked = saidWords(words.join(' '))
      if (asked.length === 0) return NOTHING_SAID(null)
      try {
        const answer = await reading.search({ words: asked, project: null, limit: SAID_PAGE })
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
          behind: answer.behind?.length ?? 0,
          why: null,
        }
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        if (/busy/.test(why)) return NOTHING_SAID('busy')
        if (!signal.aborted)
          one.trouble(new Error(`what agents said could not be searched: ${why}`))
        return NOTHING_SAID('unread')
      }
    },
  }
}
