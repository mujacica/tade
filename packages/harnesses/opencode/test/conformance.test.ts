import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { testHarness } from '@tade/harnesses-core/conformance'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { OpenCodeAdapter } from '../src/adapter.ts'
import { sessionIdFor } from '../src/record.ts'

/** Where a stand-in `opencode` finds the sessions it is asked to export. */
const exported = tmp('tade-opencode-exported-')

/** A stand-in `opencode` that exports those sessions, and says it has not got any other. */
function exporter(): string {
  const bin = join(tmp('tade-opencode-bin-'), 'opencode')
  writeFileSync(
    bin,
    `#!/bin/sh\nif [ "$1" = session ] && [ "$2" = list ]; then echo '[]'; exit 0; fi\nif [ "$1" = session ] && [ "$2" = export ]; then\n  if [ -f "${exported}/$3" ]; then cat "${exported}/$3"; exit 0; fi\n  echo "Session not found: $3" >&2\nfi\nexit 1\n`,
  )
  chmodSync(bin, 0o755)
  return bin
}

/**
 * A stand-in `opencode` that answers only the question of a plan, the way
 * OpenCode 2.4.1's `api experimental.usage.limits` answered it for an account
 * on OpenCode Go: never the service.
 */
function onGo(): string {
  const bin = join(tmp('tade-opencode-bin-'), 'opencode')
  const said = {
    location: { directory: '/tmp' },
    data: {
      workspace: { id: 'wrk_1', usageURL: 'https://opencode.ai/workspace/wrk_1' },
      go: {
        rolling: { percent: 30, limited: false, resetsAt: 1_795_600_000_000 },
        weekly: { percent: 55, limited: false, resetsAt: 1_795_900_000_000 },
        monthly: { percent: 12, limited: false, resetsAt: 1_797_000_000_000 },
      },
      budgets: [],
    },
  }
  writeFileSync(
    bin,
    `#!/bin/sh\nif [ "$1" = api ] && [ "$2" = experimental.usage.limits ]; then printf '%s\\n' '${JSON.stringify(said)}'; exit 0; fi\nexit 1\n`,
  )
  chmodSync(bin, 0o755)
  return bin
}

const adapter = (bin: string) =>
  new OpenCodeAdapter({
    runDir: tmp('tade-opencode-runs-'),
    home: tmp('tade-opencode-home-'),
    bin,
    env: { PATH: process.env.PATH ?? '' },
  })

testHarness('opencode', {
  // A stand-in `opencode` that only exports, and a home of its own: the suite
  // asks nothing of a real one, and must not read anybody's sessions.
  make: () => adapter(exporter()),
  cwd: () => tmp('tade-opencode-cwd-'),
  worked: async (task) => {
    const kept = join(import.meta.dirname, '../../../../test/fixtures/transcripts/opencode/2.4.1')
    const doc = JSON.parse(readFileSync(join(kept, 'work.json'), 'utf8'))
    const write = (messages: unknown[]) =>
      writeFileSync(join(exported, sessionIdFor(task)), JSON.stringify({ ...doc, messages }))
    write(doc.messages.slice(0, 6))
    return { grow: async () => write(doc.messages) }
  },
  asked: () => adapter(onGo()),
})
