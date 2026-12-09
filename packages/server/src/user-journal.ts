import type { EventInput } from '@tade/core/event-input'
import type { TadeEvent } from '@tade/core/events'
import type { Journal } from '@tade/journal'
import type { EventStore } from '@tade/workbench/events'

// One user's Tade on a server reads and writes the server's one journal
// (design §6.3) through the seam everything that holds a home uses
// (`EventStore`): what it writes is that user's (`for`), and the server checks
// every line's actor and owner as it does anybody's (`Server.append`).
//
// **What it reads is the whole journal**, which in personal mode is the one
// user's. Team mode (phase 6) narrows a user's reads to what their role may
// see; until then nothing here pretends to.
//
// Closing it closes nothing: the journal is the server's, and so is the home's
// lock (`Workbench`'s `held`).

export interface JournalHolder {
  readonly journal: Journal
  append(input: EventInput): Promise<TadeEvent>
}

export function journalFor(server: JournalHolder, user: string): EventStore {
  return {
    append: (input) => server.append(input.for == null ? { ...input, for: user } : input),
    read: (filter) => server.journal.read(filter),
    pages: (filter, size) => server.journal.pages(filter, size),
    subscribe: (fn, filter) => server.journal.subscribe(fn, filter),
    close: async () => {},
  }
}
