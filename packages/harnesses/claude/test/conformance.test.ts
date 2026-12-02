import { copyFileSync, mkdirSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../../test/fixtures/worked.ts'
import { ClaudeAdapter } from '../src/adapter.ts'
import { filedAs } from '../src/scratch.ts'
import { sessionIdFor } from '../src/transcript.ts'

// One account for every adapter: each task the suite names is a conversation of its own.
const account = tmp('tade-claude-account-')
const temporary = tmp('tade-claude-tmp-')

testHarness('claude-code', {
  // An account of its own and no `claude` to run: the suite asks nothing of a
  // real one, and must not read anybody's transcripts.
  make: () =>
    new ClaudeAdapter({
      runDir: tmp('tcc-'),
      configDir: account,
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
  worked: async (task) => {
    const id = sessionIdFor(task)
    const file = join(account, 'projects', '-work-shop', `${id}.jsonl`)
    const helper = join(dirname(file), id, 'subagents', 'agent-a0b1c2')
    mkdirSync(dirname(helper), { recursive: true })
    const kept = join(import.meta.dirname, '../../../../test/fixtures/transcripts/claude-code/2.1')
    copyFileSync(join(kept, 'work-helper.jsonl'), `${helper}.jsonl`)
    copyFileSync(join(kept, 'work-helper.meta.json'), `${helper}.meta.json`)
    return worked(file, transcript('claude-code/2.1/work.jsonl'), 4)
  },
})
