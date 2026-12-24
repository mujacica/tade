import { parentPort } from 'node:worker_threads'
import { serveWork } from '@tade/app/wire/work-serve'
import { DEFAULT_SAID_INDEX, openSaidIndex } from '@tade/journal/registry'
import { adapterOf } from '@tade/workbench/agent-work'

// The thread agents' records are read on (`work-door.ts`). Each is read through
// its harness's own adapter, made here from plain data and never running anything,
// and what each said is read into the index of what was said here too.

if (parentPort !== null) {
  serveWork(
    parentPort,
    (source) => {
      const adapter = adapterOf(source)
      return {
        work: (task, cwd, ask) => adapter.work(task as never, cwd, ask),
        workThreads: (task, cwd) => adapter.workThreads(task as never, cwd),
        findWork: (task, cwd, ask) => adapter.findWork(task as never, cwd, ask),
      }
    },
    (path) => openSaidIndex(DEFAULT_SAID_INDEX, { path }),
  )
}
