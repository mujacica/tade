import {
  checkSaid,
  checkSaidLimit,
  hasWords,
  hitOf,
  olderThan,
  type SaidCapabilities,
  SaidClosedError,
  type SaidEntry,
  type SaidIndex,
  type SaidRead,
  saidWhere,
} from '@tade/journal-index-core'

// An index of what was said held in memory, for tests: the port's meaning with
// nothing under it, so a test of whatever feeds or searches it can count what
// it asked for and break it on purpose. Rebuilt at every open, which is why it
// says it is not durable.

export interface ScriptedSaidIndex extends SaidIndex {
  /** Every call so far, by method name, for a test to read. */
  readonly calls: string[]
  /** Make the next `put` fail with this, once. */
  failNextPut(error: Error): void
}

const CAPABILITIES: SaidCapabilities = {
  durable: false,
  shared: false,
  why: {
    durable: 'it is held in memory and gone with the process, so every conversation is read again',
    shared: 'it lives inside one process, so only that process can read or write it',
  },
}

const keyOf = (one: Pick<SaidEntry, 'conversation' | 'n'>) => `${one.conversation}\n${one.n}`

export function makeScriptedSaidIndex(): ScriptedSaidIndex {
  const entries = new Map<string, SaidEntry>()
  const reads = new Map<string, SaidRead>()
  const calls: string[] = []
  let closed = false
  let failing: Error | null = null
  const open = () => {
    if (closed) throw new SaidClosedError('scripted')
  }
  const drop = (holds: (one: SaidEntry) => boolean) => {
    for (const [key, one] of entries) if (holds(one)) entries.delete(key)
  }

  return {
    name: 'scripted',
    capabilities: CAPABILITIES,
    calls,
    failNextPut(error) {
      failing = error
    },
    async put(given) {
      calls.push('put')
      open()
      if (failing) {
        const error = failing
        failing = null
        throw error
      }
      const batch = checkSaid(given)
      const held = reads.get(batch.conversation)
      if (held && held.record !== batch.record) {
        drop((one) => one.conversation === batch.conversation)
      }
      for (const one of batch.entries) entries.set(keyOf(one), { ...one })
      reads.set(batch.conversation, { record: batch.record, through: batch.through })
    },
    async read(conversation) {
      calls.push('read')
      open()
      const held = reads.get(conversation)
      return held ? { ...held } : null
    },
    async search(query) {
      calls.push('search')
      open()
      checkSaidLimit(query.limit)
      const before = query.before
      return [...entries.values()]
        .filter(
          (one) =>
            saidWhere(one, query) &&
            (before === undefined || olderThan(one, before)) &&
            hasWords(one.text, query.words),
        )
        .sort((a, b) => (olderThan(a, b) ? 1 : -1))
        .slice(0, query.limit)
        .map((one) => hitOf(one, query.words))
    },
    async projects() {
      calls.push('projects')
      open()
      const names = new Set<string>()
      for (const one of entries.values()) if (one.project !== null) names.add(one.project)
      return [...names].sort()
    },
    async forget(scope) {
      calls.push('forget')
      open()
      if (scope === 'everything') {
        entries.clear()
        reads.clear()
      } else if ('conversation' in scope) {
        drop((one) => one.conversation === scope.conversation)
        reads.delete(scope.conversation)
      } else drop((one) => one.author === scope.author)
    },
    async close() {
      closed = true
    },
  }
}
