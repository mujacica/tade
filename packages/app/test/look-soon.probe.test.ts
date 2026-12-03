import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { makeCollector, type StatusCollector } from '@tade/status'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { Live } from '../src/live.ts'
import { LOOK_APART_MS, LOOK_SOON_MS, LOOKS_AT, lookIn } from '../src/look-soon.ts'

// Looking when something happens, and never faster than its ceiling: a look is
// git and ps, and an agent's journal can grow a hundred lines a second.

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close()
})

/** A `Live` whose beat never comes, every look begun written down with when. */
async function liveWithNoBeat() {
  const home = mkdtempSync(join(tmpdir(), 'tade-look-soon-'))
  const client = await Workbench.open({ home })
  const real = makeCollector('here')
  const looks: number[] = []
  const waiting: { at: number; done: () => void }[] = []
  const status: StatusCollector = {
    id: 'counted',
    collect: (ask) => {
      looks.push(performance.now())
      for (const one of waiting.filter((w) => looks.length >= w.at)) one.done()
      return real.collect(ask)
    },
    close: () => real.close(),
  }
  const live = await Live.start({
    client,
    config: ConfigSchema.parse({ projects: {} }),
    home,
    tadeHome: home,
    status,
    pollMs: 600_000,
  })
  closing.push(
    () => client.close(),
    () => status.close(),
    () => live.stop(),
  )
  await live.looked
  const until = (at: number) =>
    looks.length >= at ? Promise.resolve() : new Promise<void>((done) => waiting.push({ at, done }))
  return { live, client, looks, until }
}

describe('a look brought by what happened', () => {
  it('begins in a moment after one that was quiet, and is held apart after another', () => {
    expect(lookIn(10_000, Number.NEGATIVE_INFINITY)).toBe(LOOK_SOON_MS)
    expect(lookIn(10_000, 10_000 - LOOK_APART_MS)).toBe(LOOK_SOON_MS)
    expect(lookIn(10_000, 9_900)).toBe(LOOK_APART_MS - 100)
  })

  it('is not brought by what an agent says and uses while it works', () => {
    for (const type of ['output', 'usage', 'tool_call', 'queue_held', 'remote_synced'] as const)
      expect(LOOKS_AT.has(type), type).toBe(false)
  })

  it('follows a line that moves how a task stands, without the beat', async () => {
    const { client, looks, until } = await liveWithNoBeat()
    const before = looks.length
    await client.log.append({ type: 'turn_started', task: 'app/a' })
    await until(before + 1)
    expect(looks.length).toBe(before + 1)
  })

  it('looks no oftener than its ceiling while lines keep coming', async () => {
    const { client, looks, until } = await liveWithNoBeat()
    const first = looks.length
    let going = true
    const lines = (async () => {
      while (going) {
        await client.log.append({ type: 'turn_started', task: 'app/a' })
        await client.log.append({ type: 'turn_done', task: 'app/a', detail: { status: 'ok' } })
        await new Promise((resolve) => setImmediate(resolve))
      }
    })()
    await until(first + 4)
    going = false
    await lines
    const begun = looks.slice(first, first + 4)
    for (let i = 1; i < begun.length; i++) {
      // The timer may fire a couple of milliseconds early by this clock.
      expect((begun[i] as number) - (begun[i - 1] as number)).toBeGreaterThan(LOOK_APART_MS - 20)
    }
  })

  it('is let go when the window closes', async () => {
    const { live, client, looks } = await liveWithNoBeat()
    const before = looks.length
    await client.log.append({ type: 'turn_started', task: 'app/a' })
    await live.stop()
    live.soon()
    await new Promise((resolve) => setTimeout(resolve, LOOK_SOON_MS * 3))
    expect(looks.length).toBe(before)
  })
})
