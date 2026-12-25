import type { JournalIndex, SaidIndex } from '@tade/journal-index-core'
import { openSqliteIndex, openSqliteSaidIndex } from '@tade/journal-index-sqlite'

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

export interface SaidOpening {
  /** Where the index lives: a file for SQLite, the home's `said.db`. */
  path: string
}

/**
 * Every index of what was said there is, by name (R1): the window's search
 * across agents' conversations and a server's across its people's open one
 * through here, never a concrete one.
 */
export const SAID_INDEXES: Readonly<Record<string, (opts: SaidOpening) => SaidIndex>> = {
  sqlite: (opts) => openSqliteSaidIndex({ path: opts.path }),
}

/** The index of what was said a home keeps. */
export const DEFAULT_SAID_INDEX = 'sqlite'

/** Open an index of what was said by its name, or say which names there are. */
export function openSaidIndex(name: string, opts: SaidOpening): SaidIndex {
  const make = SAID_INDEXES[name]
  if (!make) {
    throw new Error(
      `there is no index of what was said called ${name}: there is ${Object.keys(SAID_INDEXES).join(', ')}`,
    )
  }
  return make(opts)
}
