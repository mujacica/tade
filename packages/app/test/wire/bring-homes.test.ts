import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CI_WORKFLOW, ciWorkflow } from '../../../../test/fixtures/workflow.ts'
import { SPAWNING_MS, until, windowUnderTest } from './harness.ts'
import { twoHomes } from './two-homes.ts'

// Two real Tades whose projects say `sync: merge` and `push: never`: their
// mains come back together with no agent and no person, through everything a
// window really has between them — the mirrors, the duties, the batch tree.

describe('two Tades under sync: merge', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  it('come back together by themselves, each moving only its own checkout, round what is uncommitted in it', async () => {
    const pair = await twoHomes(mac, vps, closing, {
      sync: 'merge',
      files: { [CI_WORKFLOW]: ciWorkflow([{ id: 'tests', run: 'test ! -e broken' }]) },
    })
    const mine = pair.commitOn('mac', { 'mac.txt': 'mac\n' })
    const theirs = pair.commitOn('vps', { 'vps.txt': 'vps\n' })
    // Somebody on the mac has a file open where the vps's commit adds one.
    const path = join(mac.repo.root, 'vps.txt')
    writeFileSync(path, 'an agent on the mac is writing this\n')
    await pair.hand()
    // The mac is not the hub: it makes nothing, whenever it looks.
    await pair.look('mac', { again: true })
    expect(pair.heads()).toEqual({ mac: mine, vps: theirs })
    await until(
      'the vps to bring the two together',
      async () => {
        await pair.look('vps', { again: true })
        return pair.heads().vps !== theirs
      },
      SPAWNING_MS,
    )
    const merged = pair.heads().vps
    expect(vps.repo.git('log', '-1', '--format=%P', merged).trim()).toBe(`${theirs} ${mine}`)
    // Handed over, and refused by the mac's own rules, with the file as it was.
    await pair.hand()
    expect(await pair.look('mac')).toContain('vps.txt')
    expect(pair.heads().mac).toBe(mine)
    expect(readFileSync(path, 'utf8')).toBe('an agent on the mac is writing this\n')
    // Put away, and the mac moves to the merge: one main on both.
    mac.repo.git('clean', '-fq', 'vps.txt')
    await pair.look('mac')
    expect(pair.heads()).toEqual({ mac: merged, vps: merged })
    expect(await pair.proposed('mac')).toEqual([])
    expect(await pair.proposed('vps')).toEqual([])
    // And nothing was pushed: origin is where it was when they began.
    expect(mac.repo.git('rev-parse', 'refs/remotes/origin/main').trim()).not.toBe(merged)
    expect(mac.repo.git('ls-remote', 'origin', 'refs/heads/main')).not.toContain(merged)
  })

  it('stay as they are while the hub cannot be reached', async () => {
    const pair = await twoHomes(mac, vps, closing, { sync: 'merge' })
    const mine = pair.commitOn('mac', { 'mac.txt': 'mac\n' })
    pair.commitOn('vps', { 'vps.txt': 'vps\n' })
    await pair.hand()
    await pair.vps.stop()
    for (let n = 0; n < 3; n++) {
      await pair.look('mac', { again: true })
      await mac.beats(1)
    }
    expect(pair.heads().mac).toBe(mine)
    expect(await pair.proposed('mac')).toEqual([])
  })
})
