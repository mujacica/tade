import type { QueuedThere } from '@tade/core'
import { afterEach, describe, expect, it } from 'vitest'
import { until, windowUnderTest } from './harness.ts'
import { twoHomes } from './two-homes.ts'

// Another machine's queue, as a window here holds it, between two real Tades:
// what is only put to that machine's orchestrator is not in it, what is queued
// there says why it waits, and what was removed there goes with the next
// exchange of their journals.

describe('another machine’s queued work, in this one’s window', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  it('holds what is queued there and why, never what waits for a decision, and lets go of what was removed', async () => {
    const pair = await twoHomes(mac, vps, closing)
    const live = (pair.mac as unknown as { heart: { wire: { live: Live } } }).heart.wire.live
    interface Live {
      queuedThere: readonly QueuedThere[]
    }
    const held = () => live.queuedThere.map((one) => `${one.task}: ${one.why}`)
    // Its queue is paused, so nothing a look finds ready starts for real.
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    const make = (slug: string, after: string[] = []) =>
      vps.client.createTask({
        project: 'app',
        slug,
        intent: slug,
        start: { after: after.map((task) => ({ task, why: 'asked' })), prompt: slug, touches: [] },
      })
    await make('first')
    await make('second', ['app/first'])
    await make('left')
    await vps.client.parkTask('app/left', true, { by: 'agent:app/first' })
    await pair.hand()
    await until('what is queued there', () => held().length > 0)
    await mac.beats(1)
    expect(held()).toEqual(['app/first: waiting for room', 'app/second: after first'])

    // Taken up by somebody there: it is queued now.
    await vps.client.parkTask('app/left', false, { by: 'orchestrator' })
    await pair.hand()
    await until('what was taken up', () => held().length === 3)
    expect(held()).toContain('app/left: waiting for room')

    // Removed there: gone here with the next exchange, and nothing else waited for.
    const made = (await pair.events('vps', 'task_created')).find((one) => one.task === 'app/left')
    await vps.client.removeTask({
      root: vps.repo.root,
      task: 'app/left',
      worktree: String(made?.detail.worktree),
      branch: String(made?.detail.branch),
      force: true,
    })
    await pair.hand()
    await mac.beats(2)
    expect(held()).toEqual(['app/first: waiting for room', 'app/second: after first'])
  })
})
