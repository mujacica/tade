import { parentPort, workerData } from 'node:worker_threads'
import { serveRecord } from '@tade/app/wire/record-serve'
import { type OrchestratorOptions, orchestratorHistory } from '@tade/orchestrator'

// The thread the orchestrator's record is searched on (`record-door.ts`). It
// reads the record through the harness's own adapter, as the window does.

if (parentPort !== null) {
  serveRecord(
    parentPort,
    orchestratorHistory(
      workerData as Pick<OrchestratorOptions, 'config' | 'home' | 'runDir' | 'cwd'>,
    ),
  )
}
