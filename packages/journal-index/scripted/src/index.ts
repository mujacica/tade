import {
  checkLimit,
  type IndexCapabilities,
  IndexClosedError,
  type IndexRow,
  inScope,
  type JournalIndex,
  matchesWhere,
  OWN,
  type RangeQuery,
  type RebuildScope,
  type Where,
} from '@tade/journal-index-core'

// A journal index held in memory, for tests: the port's meaning with nothing
// under it, so a test of the journal can count what it asked for and break the
// index on purpose. Rebuilt at every open, which is why it says it is not
// durable.

export interface ScriptedIndex extends JournalIndex {
  /** Every call so far, by method name, for a test to read. */
  readonly calls: string[]
  /** Make the next `append` fail with this, once. */
  failNextAppend(error: Error): void
}

const CAPABILITIES: IndexCapabilities = {
  durable: false,
  shared: false,
  why: {
    durable:
      'it is held in memory and gone with the process, so the journal rebuilds it at every open',
    shared: 'it lives inside one process, so only that process can read or write it',
  },
}

const keyOf = (row: Pick<IndexRow, 'origin' | 'seq'>) => `${row.origin}\n${row.seq}`

export function makeScriptedIndex(): ScriptedIndex {
  const rows = new Map<string, IndexRow>()
  const calls: string[] = []
  let closed = false
  let failing: Error | null = null
  const open = () => {
    if (closed) throw new IndexClosedError('scripted')
  }
  const sorted = (where: Where | undefined) =>
    [...rows.values()].filter((one) => matchesWhere(one, where)).sort((a, b) => a.seq - b.seq)

  const range = async (query: RangeQuery): Promise<IndexRow[]> => {
    calls.push('range')
    open()
    checkLimit(query.limit)
    const within = sorted(query.where).filter(
      (one) =>
        (query.after === undefined || one.seq > query.after) &&
        (query.before === undefined || one.seq < query.before),
    )
    const ordered = query.order === 'desc' ? within.reverse() : within
    return ordered.slice(0, query.limit).map((one) => ({ ...one }))
  }

  return {
    name: 'scripted',
    capabilities: CAPABILITIES,
    calls,
    failNextAppend(error) {
      failing = error
    },
    async append(list) {
      calls.push('append')
      open()
      if (failing) {
        const error = failing
        failing = null
        throw error
      }
      for (const one of list) rows.set(keyOf(one), { ...one })
    },
    range,
    byCursor(after, limit, where) {
      return range({ ...(where ? { where } : {}), order: 'asc', after, limit })
    },
    async rebuild(scope: RebuildScope, list) {
      calls.push('rebuild')
      open()
      const fresh: IndexRow[] = []
      for await (const one of list) fresh.push({ ...one })
      for (const [key, one] of rows) if (inScope(one, scope)) rows.delete(key)
      for (const one of fresh) rows.set(keyOf(one), one)
    },
    async last(origin = OWN) {
      calls.push('last')
      open()
      let high = 0
      for (const one of rows.values()) if (one.origin === origin && one.seq > high) high = one.seq
      return high
    },
    async count(where) {
      calls.push('count')
      open()
      return sorted(where).length
    },
    async close() {
      closed = true
    },
  }
}

export { makeScriptedSaidIndex, type ScriptedSaidIndex } from './said.ts'
