import { join } from 'node:path'
import { type RecordDoor, recordThread } from '@tade/app/wire/record-door'
import { type Config, orchestratorFolders, orchestratorsOf, TADE } from '@tade/core'
import type { HistoryAsk, HistoryPage } from '@tade/harnesses-core'
import { orchestratorAnswer, orchestratorHistory } from '@tade/orchestrator'

export { historyThrough } from '@tade/app/wire/record-door'

/** Where one orchestrator's own record is, for whatever holds the home: Tade's unless said. */
export const recordAt = (home: string, config: Config, id: string = TADE) => {
  const [own = 'orchestrator', ...before] = orchestratorFolders(config, id)
  return {
    config,
    home,
    runDir: join(home, own),
    before: before.map((folder) => join(home, folder)),
    cwd: process.cwd(),
  }
}

/**
 * The orchestrators' records, searched on a thread of its own, for whatever holds the home.
 * `config` is as it is now: which folder is whose moves with it.
 */
export function recordSearch(home: string, config: () => Config): RecordDoor & { close(): void } {
  return recordThread({
    entry: new URL('./record-thread.ts', import.meta.url),
    data: null,
    of: (job) => recordAt(home, config(), job.kind === 'held' ? TADE : job.id),
  })
}

/** What was said to one of them, a page at a time (`orchestratorHistory`). */
export function recordHistory(
  home: string,
  config: () => Config,
): (ask: HistoryAsk, id?: string) => Promise<HistoryPage> {
  return (ask, id) => orchestratorHistory(recordAt(home, config(), id))(ask)
}

/** One of its calls' whole answer, out of the same record, when the away view opens it. */
export const callAnswers = (home: string, config: () => Config) => async (call: string) => {
  // A call is one orchestrator's, and its id says nothing of whose.
  for (const id of orchestratorsOf(config())) {
    const found = await orchestratorAnswer(recordAt(home, config(), id))(call)
    if (found !== null) return found
  }
  return null
}
