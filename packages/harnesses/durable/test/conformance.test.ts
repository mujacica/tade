import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { recordPath } from '../src/record.ts'

const runDir = tmp('tdur-')

// On a PATH with no `claude`, in a home of its own: the suite asks nothing of a real Claude Code,
// and must not read anybody's sign-in or conversations.
testHarness('durable', {
  make: () =>
    new DurableAdapter({
      runDir,
      home: tmp('tade-durable-home-'),
      env: { PATH: tmp('tade-durable-empty-path-') },
    }),
  cwd: () => tmp('tade-durable-cwd-'),
  worked: async (task) => worked(recordPath(runDir, task), transcript('durable/1/work.jsonl'), 4),
})
