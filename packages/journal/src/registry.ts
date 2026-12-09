import type { JournalIndex } from '@tade/journal-index-core'
import { openSqliteIndex } from '@tade/journal-index-sqlite'

// Every journal index there is, by name (R1): call sites open one through
// here and never make a concrete one. A test hands its own index straight to
// `Journal.open`, as a test hands a scripted driver to the workbench.

export interface IndexOpening {
  /** Where the index lives: a file for SQLite, the home's `journal.db`. */
  path: string
  /** Read only, for a question asked beside the one writer: nothing is made or written. */
  readonly?: boolean
}

export const JOURNAL_INDEXES: Readonly<Record<string, (opts: IndexOpening) => JournalIndex>> = {
  sqlite: (opts) =>
    openSqliteIndex({ path: opts.path, ...(opts.readonly ? { readonly: true } : {}) }),
}

/** The index a server keeps unless its config names another. */
export const DEFAULT_INDEX = 'sqlite'

/** Open an index by its name, or say which names there are. */
export function openIndex(name: string, opts: IndexOpening): JournalIndex {
  const make = JOURNAL_INDEXES[name]
  if (!make) {
    throw new Error(
      `there is no journal index called ${name}: there is ${Object.keys(JOURNAL_INDEXES).join(', ')}`,
    )
  }
  return make(opts)
}
