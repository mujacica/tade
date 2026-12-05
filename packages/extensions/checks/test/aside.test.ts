import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runQueueDir, STANDS_ASIDE, takeRunLock } from '@tade/checks-core'
import { projectDir } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../../test/fixtures/workflow.ts'
import { checksExtension, waitedFor } from '../src/extension.ts'

// The related run from an agent's side, when its tests stand aside for the full
// checks and when the batch tree is somebody else's. Real commands in a real
// repository, in a shared checkout, so the full checks are batched.

function related(script: string) {
  const repo = mkrepo()
  repo.commit('the gate', {
    [CI_WORKFLOW]: ciWorkflow([{ id: 'hello', run: 'echo hello' }]),
    '.githooks/pre-commit': 'echo the hook ran\n',
    'related.sh': script,
    'package.json': JSON.stringify({ scripts: { 'test:related': 'sh related.sh' } }),
    'pnpm-lock.yaml': '',
  })
  const home = tmp('tade-checks-home-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  return { root: repo.root, home, repo }
}

function load(where: { root: string; home: string }) {
  return ExtensionHost.load({
    builtin: [checksExtension],
    config: { extensions: {}, projects: { demo: { root: where.root } } },
    home: where.home,
    env: {},
  })
}

const WHY = 'pnpm-lock.yaml is something every test runs under: the related tests stand aside.'

describe('related tests that stand aside for the full checks', () => {
  it('are said as standing aside, never as passing, and the commit is left to the hook and the batch', async () => {
    const where = related(`echo "${WHY}"\nexit ${STANDS_ASIDE}\n`)
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
    const answer = await host.call(
      'checks_run',
      { related: true, paths: ['pnpm-lock.yaml'] },
      { caller },
    )
    expect(answer.text).toContain('✓ `pre-commit` passed')
    // The script's own reason, not the package manager's line about exit 77.
    expect(answer.text).toContain(`– \`related\` skipped (here) — ${WHY}`)
    expect(answer.text).toContain('none of them ran and nothing here says they pass')
    expect(answer.text).toContain('Commit on the commit hook alone')
    expect(answer.text).toContain('once for every batch of commits, on HEAD')
    expect(answer.text).not.toContain('`related` passed')
    expect(answer.said).toBe(
      'The related tests stood aside in demo; the full checks judge this change.',
    )

    // Recorded as what it is: the rollup still waits for the full checks.
    const list = await host.call('checks_list', {}, { caller })
    expect(list.text).toContain('**unknown** — related tests stood aside, full run pending')
    const log = await host.call('checks_log', { check: 'related' }, { caller })
    expect(log.text).toContain(WHY)
  })

  it('is red where the script fails for any other reason', async () => {
    const where = related('echo "2 failed"\nexit 1\n')
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
    const answer = await host.call('checks_run', { related: true, paths: ['a.ts'] }, { caller })
    expect(answer.text).toContain('✗ `related` failed')
    expect(answer.text).not.toContain('stood aside')
  })
})

describe('a related run that waits for the batch tree', () => {
  const turnOf = (home: string) => join(projectDir(home, 'demo'), 'batch-turn')

  it('queues for the tree for as long as wait says, and runs once it is let go', async () => {
    const where = related('echo "related to: $*"\n')
    const held = await takeRunLock(turnOf(where.home), 'related checks at 0ceb2fa4')
    if ('held' in held) throw new Error('the tree should have been free')
    const host = await load(where)
    const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
    const asked = host.call('checks_run', { related: true, paths: ['a.ts'], wait: 60 }, { caller })
    let settled = false
    void asked.then(
      () => {
        settled = true
      },
      () => {
        settled = true
      },
    )
    // Still waiting in the queue, not refused, while somebody has the tree.
    await expect.poll(() => turnQueued(turnOf(where.home)), { timeout: 10_000 }).toBe(true)
    expect(settled).toBe(false)
    await held.release()
    const answer = await asked
    expect(answer.text).toContain('✓ `related` passed')
  })

  it('says how long it queued when the tree is still held at the end of the wait', async () => {
    const where = related('echo "related to: $*"\n')
    const held = await takeRunLock(turnOf(where.home), 'related checks at 0ceb2fa4')
    if ('held' in held) throw new Error('the tree should have been free')
    try {
      const host = await load(where)
      const caller = { kind: 'agent' as const, task: 'demo/one', project: 'demo', cwd: where.root }
      await expect(
        host.call('checks_run', { related: true, paths: ['a.ts'], wait: 1 }, { caller }),
      ).rejects.toThrow(/already running in its own tree.*queued for it for 1 s/)
    } finally {
      await held.release()
    }
  })

  it('says that nothing waited when wait was not given', () => {
    expect(waitedFor('busy.', 0)).toContain('Nothing waited, because wait was 0')
    expect(waitedFor('busy.', 600_000)).toContain('queued for it for 600 s')
  })
})

function turnQueued(turn: string): boolean {
  try {
    return readdirSync(runQueueDir(turn)).some((name) => name.endsWith('.wait'))
  } catch {
    return false
  }
}
