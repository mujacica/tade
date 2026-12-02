import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { PiAdapter, sessionIdFor } from '../src/adapter.ts'
import { sessionDirFor } from '../src/sessions.ts'

const sessionsRoot = tmp('tade-pi-sessions-')

testHarness('pi', {
  make: () => new PiAdapter({ runDir: tmp('tade-pi-conf-'), sessionsRoot }),
  cwd: () => tmp('tade-pi-cwd-'),
  worked: async (task, cwd) => {
    const name = `2026-11-30T08-00-00-000Z_${sessionIdFor(task)}.jsonl`
    const file = join(sessionDirFor(realpathSync(cwd), sessionsRoot), name)
    return worked(file, transcript('pi/1.7/work.jsonl'), 2)
  },
})
