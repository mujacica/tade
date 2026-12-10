import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { filedAs } from '@tade/harnesses-claude/scratch'
import { sessionIdFor as claudeSession } from '@tade/harnesses-claude/transcript'
import { rememberThread } from '@tade/harnesses-codex'
import { testHarness } from '@tade/harnesses-core/conformance'
import { sessionIdFor as piSession } from '@tade/harnesses-pi/adapter'
import { sessionDirFor } from '@tade/harnesses-pi/sessions'
import { afterAll } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { transcript, worked } from '../../../test/fixtures/worked.ts'
import {
  BOXED_HARNESSES,
  type BoxedAt,
  type BoxedHarness,
  claudeConfig,
  codexHome,
  piAgentDir,
} from '../src/harnesses.ts'

// The harness conformance suite, run against each harness's adapter exactly as
// the node makes it for a box (`BOXED_HARNESSES`): every file it writes, its
// channel and its harness's own record under the folder the box is shown, and
// nothing of the node's environment. What every adapter promises on the host
// it promises there; that a boxed agent's signals, gate and spend reach the
// node through that folder is `link.test.ts`'s and `boxed-claude.test.ts`'s.

const boxed = (name: string) => BOXED_HARNESSES[name] as BoxedHarness

/** Where an adapter for a box is: a folder of its own, as `Supervision.open` makes one. */
function at(folder: string, route: BoxedAt['route']): BoxedAt {
  return { folder, route, approvals: 'bypass', type: async () => {}, onWarning: () => {} }
}

// One folder for every adapter: each task the suite names is a conversation of its own.
const claudeFolder = tmp('tade-boxed-claude-')
const scratches: string[] = []
afterAll(() => {
  for (const one of scratches) rmSync(one, { recursive: true, force: true })
})

testHarness('claude-code, as a box runs it', {
  make: () => boxed('claude-code').adapter(at(claudeFolder, { kind: 'anthropic' })),
  cwd: () => tmp('tade-boxed-claude-cwd-'),
  // A box's Claude Code is told no temporary folder: it keeps its sessions' in `/tmp`.
  scratched: (task, cwd) => {
    const own = join(
      realpathSync('/tmp'),
      `claude-${process.getuid?.()}`,
      filedAs(realpathSync(cwd)),
      claudeSession(task),
    )
    mkdirSync(join(own, 'scratchpad'), { recursive: true })
    scratches.push(dirname(own))
    return own
  },
  worked: async (task) => {
    const id = claudeSession(task)
    const file = join(claudeConfig(claudeFolder), 'projects', '-work', `${id}.jsonl`)
    const helper = join(dirname(file), id, 'subagents', 'agent-a0b1c2')
    mkdirSync(dirname(helper), { recursive: true })
    const kept = join(import.meta.dirname, '../../../test/fixtures/transcripts/claude-code/2.1')
    copyFileSync(join(kept, 'work-helper.jsonl'), `${helper}.jsonl`)
    copyFileSync(join(kept, 'work-helper.meta.json'), `${helper}.meta.json`)
    return worked(file, transcript('claude-code/2.1/work.jsonl'), 4)
  },
})

const piFolder = tmp('tade-boxed-pi-')

testHarness('pi, as a box runs it', {
  make: () => boxed('pi').adapter(at(piFolder, { kind: 'openrouter' })),
  cwd: () => tmp('tade-boxed-pi-cwd-'),
  worked: async (task, cwd) => {
    const name = `2026-11-30T08-00-00-000Z_${piSession(task)}.jsonl`
    const file = join(
      sessionDirFor(realpathSync(cwd), join(piAgentDir(piFolder), 'sessions')),
      name,
    )
    return worked(file, transcript('pi/1.7/work.jsonl'), 2)
  },
})

const codexFolder = tmp('tade-boxed-codex-')

testHarness('codex, as a box runs it', {
  // No `codex` to run: the suite asks nothing of a real one.
  make: () =>
    boxed('codex').adapter({ ...at(codexFolder, { kind: 'openai' }), bin: '/nonexistent/codex' }),
  cwd: () => tmp('tade-boxed-codex-cwd-'),
  worked: async (task) => {
    const thread = randomUUID()
    await rememberThread(task, join(codexFolder, 'run'), thread)
    const day = join(codexHome(codexFolder), 'sessions', '2026', '11', '30')
    const file = join(day, `rollout-2026-11-30T09-47-18-${thread}.jsonl`)
    return worked(file, transcript('codex/0.154/work.jsonl'), 3)
  },
})
