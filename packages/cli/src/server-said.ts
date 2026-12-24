import type { SaidReading } from '@tade/app/wire/said'
import type { SaidAnswer } from '@tade/workbench'

// What one person's Tade on a server finds of what agents said — its
// orchestrator's and its agents' `tade_search_said`, and its Desk's Find — out
// of the server's one index of every conversation (`@tade/server`'s
// `said.ts`), inside what that person may see now, rather than out of records
// read on this machine: a boxed agent's record is in its box.
//
// Only conversations about tasks: the person's own with their orchestrator is
// that orchestrator's, and Find looks through it on its own.

/** The part of the server asked. */
export interface SaidServer {
  findSaid(
    user: string,
    asked: {
      words: readonly string[]
      tasksOnly?: boolean
      project?: string | null
      task?: string | null
      limit: number
    },
  ): Promise<
    | {
        task: string | null
        conversation: string
        n: number
        at: number
        kind: string
        passage: string
      }[]
    | null
  >
}

export const SEARCH_OFF =
  'past conversations cannot be searched on this server now: its journal says why'

export function saidOnServer(server: SaidServer, user: string): SaidReading {
  return {
    async search(ask): Promise<SaidAnswer> {
      const hits = await server.findSaid(user, {
        words: ask.words,
        tasksOnly: true,
        project: ask.project,
        task: ask.task ?? null,
        limit: ask.limit,
      })
      if (hits === null) throw new Error(SEARCH_OFF)
      return {
        found: hits.map((hit) => ({
          task: hit.task ?? hit.conversation.slice(hit.conversation.indexOf(':') + 1),
          n: hit.n,
          at: hit.at > 0 ? new Date(hit.at).toISOString() : null,
          kind: hit.kind,
          tool: null,
          said: hit.passage,
        })),
        unread: [],
        searched: null,
      }
    },
    // A line is read in place by the window's ctrl+k, and a Tade on a server has no window.
    around: async () => ({ events: [], at: null }),
  }
}
