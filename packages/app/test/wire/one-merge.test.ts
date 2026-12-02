import { afterEach, describe, expect, it } from 'vitest'
import { runGit } from '../../../../test/fixtures/mkrepo.ts'
import { until, windowUnderTest } from './harness.ts'
import { type Pair, twoHomes } from './two-homes.ts'

// Two real Tades committing to one main each, linked, with nothing pushed: what
// went wrong on 2 December was a merge proposed on one while the other's was
// still waiting, and again after every commit once one was declined.

describe('the merge of one branch on two machines', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  /** Both look, handed each other's work before and after, `times` over, each having committed. */
  async function goOn(pair: Pair, times: number, from: number): Promise<void> {
    for (let n = from; n < from + times; n++) {
      pair.commitOn('mac', { [`mac-${n}.ts`]: `${n}\n` })
      pair.commitOn('vps', { [`vps-${n}.ts`]: `${n}\n` })
      await pair.hand()
      await pair.look('vps')
      await pair.look('mac')
      // The mac's claim is answered on its own beat, and then it looks again.
      await mac.beats(2)
      await pair.look('mac')
      await pair.look('vps')
      await pair.hand()
    }
  }

  const all = async (pair: Pair) => [
    ...(await pair.proposed('mac')).map((task) => ({ on: 'mac' as const, task })),
    ...(await pair.proposed('vps')).map((task) => ({ on: 'vps' as const, task })),
  ]

  it('is proposed once between them, however many commits arrive on either', async () => {
    const pair = await twoHomes(mac, vps, closing)
    await goOn(pair, 3, 0)
    await until('a merge proposed', async () => (await all(pair)).length > 0)
    expect(await all(pair)).toHaveLength(1)
  })

  it('is not proposed again on either for commits after it was declined, and is once they have met and parted', async () => {
    const pair = await twoHomes(mac, vps, closing)
    await goOn(pair, 1, 0)
    const [first] = await all(pair)
    expect(first).toBeDefined()
    if (!first) return
    // Declined, as the orchestrator's `leave` does it.
    const its = first.on === 'mac' ? mac : vps
    const made = (await pair.events(first.on, 'task_created')).find(
      (one) => one.task === first.task,
    )
    await its.client.removeTask({
      root: its.repo.root,
      task: first.task,
      worktree: String(made?.detail.worktree),
      branch: String(made?.detail.branch),
      force: true,
    })
    await goOn(pair, 2, 10)
    expect(await all(pair)).toEqual([first])

    // Merged by hand on the mac, and the vps fast-forwarded by hand: they have met.
    const there = pair.heads().vps
    runGit(mac.repo.root, 'fetch', '-q', vps.repo.root, 'main')
    runGit(mac.repo.root, 'merge', '-q', '--no-edit', there)
    runGit(vps.repo.root, 'fetch', '-q', mac.repo.root, 'main')
    runGit(vps.repo.root, 'merge', '-q', '--ff-only', 'FETCH_HEAD')
    await pair.hand()
    await pair.look('mac')
    await pair.look('vps')
    await goOn(pair, 1, 20)
    expect(await all(pair)).toHaveLength(2)
  })

  it('is not proposed on the vps while the mac, which may have one, has its lid shut', async () => {
    const pair = await twoHomes(mac, vps, closing)
    pair.commitOn('mac', { 'mac.ts': 'mac\n' })
    pair.commitOn('vps', { 'vps.ts': 'vps\n' })
    await pair.hand()
    await pair.mac.stop()
    for (const n of [1, 2, 3]) {
      pair.commitOn('vps', { [`more-${n}.ts`]: `${n}\n` })
      await pair.look('vps')
      await vps.beats(1)
    }
    expect(await pair.look('vps')).toContain('not linked now')
    expect(await all(pair)).toEqual([])
  })

  it('is not proposed on the mac while the vps, which decides whose it is, cannot be reached', async () => {
    const pair = await twoHomes(mac, vps, closing)
    pair.commitOn('mac', { 'mac.ts': 'mac\n' })
    pair.commitOn('vps', { 'vps.ts': 'vps\n' })
    await pair.hand()
    await pair.vps.stop()
    for (const n of [1, 2, 3]) {
      pair.commitOn('mac', { [`more-${n}.ts`]: `${n}\n` })
      await pair.look('mac')
      await mac.beats(1)
    }
    expect(await pair.look('mac')).toContain('cannot be asked now')
    expect(await all(pair)).toEqual([])
  })
})
