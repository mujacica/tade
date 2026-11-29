import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ExtensionHost } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../../test/fixtures/workflow.ts'
import { checksExtension } from '../src/extension.ts'

// A red `bun test` run through the real local runner, as slopmmelier's batch
// ran it: bun's own output (packages/checks/core/test/fixtures/bun/red.txt)
// with a few hundred passing files after its failures, so the end that is
// kept names no file — and what `checks_log` hands back has to.

const RED = readFileSync(
  new URL('../../../checks/core/test/fixtures/bun/red.txt', import.meta.url),
  'utf8',
)

function bigRed(): string {
  const at = RED.indexOf('\n1 tests skipped:')
  const passes = Array.from(
    { length: 250 },
    (_, i) => `other/p${i}.test.ts:\n(pass) passes number ${i} [0.03ms]\n`,
  ).join('\n')
  return `${RED.slice(0, at)}\n${passes}${RED.slice(at)}`
}

function project(): { root: string; home: string } {
  const repo = mkrepo()
  mkdirSync(join(repo.root, '.github', 'workflows'), { recursive: true })
  writeFileSync(
    join(repo.root, CI_WORKFLOW),
    ciWorkflow([
      { id: 'suite', run: 'cat bun-out.txt >&2; exit 1' },
      { id: 'unreadable', run: 'echo "it went somewhere" >&2; exit 1' },
    ]),
  )
  writeFileSync(join(repo.root, 'bun-out.txt'), bigRed())
  const home = tmp('tade-checks-bun-')
  writeFileSync(join(home, 'config.yaml'), `projects:\n  demo:\n    root: ${repo.root}\n`)
  return { root: repo.root, home }
}

describe('a red bun test run, read back with checks_log', () => {
  it('names each failure in its file, with what it said, above the last lines', async () => {
    const where = project()
    const host = await ExtensionHost.load({
      builtin: [checksExtension],
      config: { extensions: {}, projects: { demo: { root: where.root } } },
      home: where.home,
      env: {},
    })
    await host.call('checks_run', {}, { caller: { kind: 'orchestrator' } })
    const log = await host.call(
      'checks_log',
      { check: 'suite', lines: 5 },
      { caller: { kind: 'orchestrator' } },
    )
    // The failures kept at the front, though only five lines of the end were asked for.
    expect(log.text).toContain('[cut from the front of this output, the failures it named:]')
    expect(log.text).toContain('other/afterallslow.test.ts:\n(fail) (unnamed)')
    expect(log.text).toContain('-   "a": 5,\n+   "a": 4,')
    expect(log.text).toContain('Ran 110 tests across 69 files.')
    // And the record's list, for narrowing a red batch by the tests that failed.
    expect(log.text).toContain('Every file it named as failing (8):')
    expect(log.text).toContain('- other/all.test.ts\n')
    expect(log.text).not.toContain('It named no failing file')

    const unread = await host.call(
      'checks_log',
      { check: 'unreadable' },
      { caller: { kind: 'orchestrator' } },
    )
    expect(unread.text).toContain('it went somewhere')
    expect(unread.text).toContain(
      'It named no failing file in a shape Tade reads, so this is only the end of what it printed.',
    )
  })
})
