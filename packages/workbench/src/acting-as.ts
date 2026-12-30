import { AsyncLocalStorage } from 'node:async_hooks'

// Which orchestrator an act is, carried with the work it starts, so the journal says whose
// each of its lines is (`core/src/orchestrators.ts`'s `readAs`): one that heard of several
// companies may write about one of them, and that one's orchestrator is told what happened
// and never what was said of it. Only where there are several.

const acting = new AsyncLocalStorage<string>()

/** Do `act` as an orchestrator: what it writes down as the orchestrator's says which. */
export function asOrchestrator<T>(id: string | null, act: () => T): T {
  return id === null ? act() : acting.run(id, act)
}

/** Which orchestrator is acting now, or null: a person, or the one there is. */
export function actingAs(): string | null {
  return acting.getStore() ?? null
}

/** The detail of a line with whose it is, where an orchestrator wrote it in an act of its own. */
export function whoseLine(detail: Record<string, unknown>): Record<string, unknown> {
  const id = acting.getStore()
  if (id === undefined || detail.with !== undefined) return detail
  return detail.by === 'orchestrator' || detail.caller === 'orchestrator'
    ? { ...detail, with: id }
    : detail
}
