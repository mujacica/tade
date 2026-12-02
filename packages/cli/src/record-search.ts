import { join } from 'node:path'
import { type RecordDoor, recordThread } from '@tade/app/wire/record-door'
import type { Config } from '@tade/core'
import { orchestratorAnswer } from '@tade/orchestrator'

export { historyThrough } from '@tade/app/wire/record-door'

/** Where the orchestrator's own record is, for whatever holds the home. */
export const recordAt = (home: string, config: Config) => ({
  config,
  home,
  runDir: join(home, 'orchestrator'),
  cwd: process.cwd(),
})

/** The orchestrator's record, searched on a thread of its own, for whatever holds the home. */
export function recordSearch(home: string, config: Config): RecordDoor & { close(): void } {
  return recordThread({
    entry: new URL('./record-thread.ts', import.meta.url),
    data: recordAt(home, config),
  })
}

/** One of its calls' whole answer, out of the same record, when the away view opens it. */
export const callAnswers = (home: string, config: Config) =>
  orchestratorAnswer(recordAt(home, config))
