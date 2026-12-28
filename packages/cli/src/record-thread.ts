import { parentPort } from 'node:worker_threads'
import { serveRecord } from '@tade/app/wire/record-serve'
import { orchestratorHistory } from '@tade/orchestrator'

// The thread the orchestrator's record is searched on (`record-door.ts`). It
// reads the record through the harness's own adapter, as the window does.

type Record = Parameters<typeof orchestratorHistory>[0]

if (parentPort !== null) serveRecord(parentPort, (of) => orchestratorHistory(of as Record))
