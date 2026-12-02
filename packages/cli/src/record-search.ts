import { join } from 'node:path'
import { type RecordDoor, recordThread } from '@tade/app/wire/record-door'
import type { Config } from '@tade/core'

export { historyThrough } from '@tade/app/wire/record-door'

/** The orchestrator's record, searched on a thread of its own, for whatever holds the home. */
export function recordSearch(home: string, config: Config): RecordDoor & { close(): void } {
  return recordThread({
    entry: new URL('./record-thread.ts', import.meta.url),
    data: { config, home, runDir: join(home, 'orchestrator'), cwd: process.cwd() },
  })
}
