import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TaskId } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CodexAdapter } from '../src/adapter.ts'
import { rememberThread } from '../src/sessions.ts'

// What Codex leaves on the disk past an agent, as the disk sweep is told it:
// the rollouts of the thread Tade wrote down for a task, in whichever day's
// folder Codex filed them, and no temporary folders. Real folders, laid out as
// Codex lays them out.

const THREAD = '019a1c2e-7b4d-7f00-9a3b-1c2d3e4f5a6b'
const OTHER = '019a1c2e-7b4d-7f00-9a3b-000000000000'

function world() {
  const runDir = tmp('tade-codex-run-')
  const codexHome = tmp('tade-codex-left-')
  const adapter = new CodexAdapter({
    runDir,
    codexHome,
    home: tmp('tade-codex-home-'),
    bin: '/nonexistent/codex',
    type: async () => {},
  })
  return { runDir, codexHome, adapter }
}

describe('codex leftovers', () => {
  it('names every rollout of a task’s thread, compressed or not, and no other thread’s', async () => {
    const { runDir, codexHome, adapter } = world()
    await rememberThread('shop/refunds', runDir, THREAD)
    const one = join(codexHome, 'sessions', '2026', '12', '01')
    const two = join(codexHome, 'sessions', '2026', '12', '02')
    mkdirSync(one, { recursive: true })
    mkdirSync(two, { recursive: true })
    writeFileSync(join(one, `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`), '{}\n')
    writeFileSync(join(two, `rollout-2026-12-02T10-00-00-${THREAD}.jsonl.gz`), '')
    writeFileSync(join(one, `rollout-2026-12-01T11-00-00-${OTHER}.jsonl`), '{}\n')

    const left = adapter.leftovers
    const named = await left.conversationFiles('shop/refunds' as TaskId)
    expect(named.sort()).toEqual(
      [
        join(one, `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`),
        join(two, `rollout-2026-12-02T10-00-00-${THREAD}.jsonl.gz`),
      ].sort(),
    )
    for (const path of named) {
      expect(adapter.records().some((root) => path.startsWith(`${root}/`))).toBe(true)
    }
    expect(await left.scratches()).toEqual([])
  })

  it('names nothing for a task Tade wrote down no thread for', async () => {
    const { codexHome, adapter } = world()
    const day = join(codexHome, 'sessions', '2026', '12', '01')
    mkdirSync(day, { recursive: true })
    writeFileSync(join(day, `rollout-2026-12-01T10-00-00-${THREAD}.jsonl`), '{}\n')
    expect(await adapter.leftovers.conversationFiles('shop/refunds' as TaskId)).toEqual([])
  })
})
