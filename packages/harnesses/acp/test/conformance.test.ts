import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { AcpAdapter } from '../src/adapter.ts'
import { recordPath } from '../src/record.ts'

const runDir = tmp('tacp-')

// Every agent it is configured to drive, on a PATH where none of them is: the
// suite asks nothing of a real one, and must not read anybody's conversations.
testHarness('acp', {
  make: () => new AcpAdapter({ runDir, env: { PATH: tmp('tade-acp-empty-path-') } }),
  cwd: () => tmp('tade-acp-cwd-'),
  worked: async (task) => worked(recordPath(runDir, task), transcript('acp/1/work.jsonl'), 4),
})
