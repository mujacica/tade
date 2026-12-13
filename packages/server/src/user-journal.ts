import type { EventInput } from '@tade/core/event-input'
import type { EventFilter, TadeEvent } from '@tade/core/events'
import type { Journal } from '@tade/journal'
import type { EventStore } from '@tade/workbench/events'

// One user's Tade on a server reads and writes the server's one journal
// (design §6.3) through the seam everything that holds a home uses
// (`EventStore`): what it writes is that user's (`for`), and the server checks
// every line's actor and owner as it does anybody's (`Server.append`).
//
// **What it reads**: the owner's Tade reads the whole journal, which in
// personal mode is the one user's, and every line a local Tade ever wrote with
// nobody named is the owner's. Anybody else's own Tade, on a team's server,
// reads only the lines that are theirs (`for`) — its tasks, its agents, its
// turns — so another member's work is never folded into its queue, its spend
// or what its orchestrator is told.
//
// Closing it closes nothing: the journal is the server's, and so is the home's
// lock (`Workbench`'s `held`).

export interface JournalHolder {
  readonly journal: Journal
  append(input: EventInput): Promise<TadeEvent>
}

export function journalFor(server: JournalHolder, user: string, whole = true): EventStore {
  const mine = (filter: EventFilter = {}): EventFilter =>
    whole ? filter : { ...filter, for: user }
  return {
    append: (input) => server.append(input.for == null ? { ...input, for: user } : input),
    read: (filter) => server.journal.read(mine(filter)),
    pages: (filter, size) => server.journal.pages(mine(filter), size),
    subscribe: (fn, filter) => server.journal.subscribe(fn, mine(filter)),
    close: async () => {},
  }
}
