import { mkdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { filedAs } from '../src/scratch.ts'
import { sessionIdFor } from '../src/transcript.ts'

const temporary = tmp('tade-claude-tmp-')

testHarness('claude-code', {
  // An account of its own and no `claude` to run: the suite asks nothing of a
  // real one, and must not read anybody's transcripts.
  make: () =>
    new ClaudeAdapter({
      runDir: tmp('tcc-'),
      configDir: tmp('tade-claude-account-'),
      home: tmp('tade-claude-home-'),
      bin: '/nonexistent/claude',
      type: async () => {},
      env: { CLAUDE_CODE_TMPDIR: temporary },
    }),
  cwd: () => tmp('tade-claude-cwd-'),
  scratched: (task, cwd) => {
    const own = join(
      temporary,
      `claude-${process.getuid?.()}`,
      filedAs(realpathSync(cwd)),
      sessionIdFor(task),
    )
    mkdirSync(join(own, 'scratchpad'), { recursive: true })
    return own
  },
})
