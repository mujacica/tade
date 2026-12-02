import { join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { GrokAdapter } from '../src/adapter.ts'
import { sessionIdFor } from '../src/record.ts'

const grokHome = tmp('tade-grok-account-')

testHarness('grok', {
  // An account folder of its own and no `grok` to run: the suite asks nothing
  // of a real one, and must not read anybody's sessions.
  make: () =>
    new GrokAdapter({
      runDir: tmp('tade-grok-runs-'),
      grokHome,
      home: tmp('tade-grok-home-'),
      bin: '/nonexistent/grok',
      type: async () => {},
    }),
  cwd: () => tmp('tade-grok-cwd-'),
  worked: async (task) => {
    const file = join(grokHome, 'sessions', '%2Fwork%2Fshop', sessionIdFor(task), 'updates.jsonl')
    return worked(file, transcript('grok/1.0/work/updates.jsonl'), 2)
  },
})
