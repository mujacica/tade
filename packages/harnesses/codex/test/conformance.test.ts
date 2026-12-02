import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { CodexAdapter } from '../src/adapter.ts'
import { rememberThread } from '../src/sessions.ts'
import { HELLO, READ, stand } from './stand-in.ts'

const runDir = tmp('tcx-')
const codexHome = tmp('tade-codex-account-')

const adapter = (bin: string) =>
  new CodexAdapter({
    runDir,
    codexHome,
    home: tmp('tade-codex-home-'),
    bin,
    type: async () => {},
  })

testHarness('codex', {
  // A home of its own and no `codex` to run: the suite asks nothing of a real
  // one, and must not read anybody's threads.
  make: () => adapter('/nonexistent/codex'),
  cwd: () => tmp('tade-codex-cwd-'),
  // Its plan asked of a stand-in app server, never the service.
  worked: async (task) => {
    const thread = randomUUID()
    await rememberThread(task, runDir, thread)
    const day = join(codexHome, 'sessions', '2026', '11', '30')
    const file = join(day, `rollout-2026-11-30T09-47-18-${thread}.jsonl`)
    return worked(file, transcript('codex/0.154/work.jsonl'), 3)
  },
  asked: () => adapter(stand({ hello: HELLO, read: READ })),
})
