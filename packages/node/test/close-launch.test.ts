import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import type { BoxedHarness } from '../src/harnesses.ts'
import { carriedFolder, Supervision } from '../src/supervised.ts'

// A box stopped while one of its agents is being launched: the launch writes
// its run's files — its tool list in the supervision folder, its skills in
// `r_*/skills` of the carried folder — and removing either while that goes on
// failed the stop with ENOTEMPTY, or left them made again after it. `close`
// waits for the launch, and stops the run it began.

const harness = (adapter: FakeAdapter): BoxedHarness => ({
  routes: ['anthropic'],
  why: '',
  env: () => ({}),
  files: () => ({}),
  adapter: () => adapter,
})

const journal = {
  append: async (input: object) => ({ ts: new Date().toISOString(), ...input }),
  read: async () => [],
  subscribe: () => () => {},
}

/** Many skills of many files, so writing them is still going on when `close` begins. */
const skills = Array.from({ length: 40 }, (_, at) => ({
  name: `skill-${at}`,
  kind: 'folder' as const,
  files: Array.from({ length: 10 }, (_, n) => ({ path: `part-${n}/SKILL.md`, text: 'x\n' })),
}))

describe('a box’s supervision closed while a launch is writing its run’s files', () => {
  it('waits for the launch, stops its run, and leaves nothing written after it', async () => {
    const home = tmp('tade-close-launch-')
    const adapter = new FakeAdapter()
    const supervision = await Supervision.open({
      home,
      box: 'b1',
      task: 'app/one',
      route: { kind: 'anthropic' },
      harness: harness(adapter),
      approvals: 'bypass',
      base: 'http://127.0.0.1:1',
      journal: journal as never,
      onWarning: () => {},
    })
    let settled = false
    const launch = supervision
      .launch({ cwd: '/work', extras: { tools: '{"tools":[]}', skills } })
      .finally(() => (settled = true))
    // In the same tick: the launch has only begun writing.
    await supervision.close()
    expect(settled).toBe(true)
    const { run } = await launch
    // Its skills were all written before close returned, so the node's removal of them that follows has nothing racing it.
    expect(existsSync(join(carriedFolder(home, 'b1'), run, 'skills', '39', 'skill-39'))).toBe(true)
    expect(existsSync(supervision.folder)).toBe(false)
    expect(supervision.has(run)).toBe(false)
    // No launch begins once it is closing.
    await expect(supervision.launch({ cwd: '/work' })).rejects.toThrow(/being stopped/)
  })
})
