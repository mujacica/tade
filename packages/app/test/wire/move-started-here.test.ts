import type { RemoteLink } from '@tade/remotes-core'
import { type TaskFacts, taskRev } from '@tade/web'
import { readTaskFile } from '@tade/workbench/tasks'
import { afterEach, describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import type { Remotes } from '../../src/wire/remotes.ts'
import { type ActingDeps, park, queued as queueAct } from '../../src/wire/web-acting.ts'
import { until, windowUnderTest } from './harness.ts'
import { twoHomes } from './two-homes.ts'

// Work whose move got no answer, picked up and started where it was: over two
// real Tades, with the other machine asked by the id it was sent under. One
// rule, from the window, a device and the orchestrator's tool.

const TASK = 'app/landing'

interface Reached {
  heart: { wire: Wiring; remotes: Remotes }
}

describe('work whose move got no answer, started here', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  /** Sent once with the answer lost: having arrived there, or never having left. */
  async function lost(arrives: boolean) {
    const pair = await twoHomes(mac, vps, closing, { heard: false })
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    await mac.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    const { remotes } = (pair.mac as unknown as Reached).heart
    const moves = remotes.moved()
    if (moves === null) throw new Error('nothing moves')
    await until('which project there is this one', () =>
      moves.thereFor('app').some((one) => one.live),
    )
    await mac.client.createTask({
      project: 'app',
      slug: 'landing',
      intent: 'make the landing page',
      by: 'you',
      start: { after: [], prompt: 'Build it.', touches: [] },
    })
    const link = remotes.reachFor('vps')?.link as RemoteLink
    const call = link.call.bind(link)
    link.call = async (remote, path, body) => {
      if (path !== '/api/take') return call(remote, path, body)
      if (arrives) await call(remote, path, body)
      throw new Error('the connection was cut')
    }
    await expect(moves.startThere(TASK, 'vps', 'you')).rejects.toThrow('the connection was cut')
    return { pair, link, call, change: pair.mac.queueTools().change }
  }
  const here = () => readTaskFile(mac.home, TASK)
  const ran = async () => (await mac.client.events({ types: ['run_started'] })).length
  const start = { task: TASK, change: 'start', by: 'you' as const }

  it('is finished as moved where vps has it, from every door, and no agent starts', async () => {
    const { link, call, change } = await lost(true)
    link.call = call
    await expect(change(start)).rejects.toThrow('had gone to vps already')
    expect(await here()).toBeNull()
    expect(await ran()).toBe(0)
    expect(
      (await mac.client.events({ types: ['task_moved'] })).map((one) => one.detail.to),
    ).toEqual(['vps'])
  }, 90_000)

  it('is picked up as any work is where it never arrived', async () => {
    const { link, call } = await lost(false)
    link.call = call
    await mac.client.parkTask(TASK, false)
    expect((await here())?.parked).toBe(false)
    expect(await readTaskFile(vps.home, TASK)).toBeNull()
  }, 90_000)

  it('is told of at every door where vps cannot be asked, and only a second press starts it', async () => {
    const { change } = await lost(false)
    const warned = 'vps may have it'
    // The orchestrator's tool, which no second call of its own gets past.
    for (let i = 0; i < 2; i++) {
      await expect(change({ ...start, by: 'orchestrator' })).rejects.toThrow(warned)
    }
    // The menu's pick up, and a device.
    await expect(mac.client.parkTask(TASK, false)).rejects.toThrow(warned)
    const facts: TaskFacts = {
      parked: true,
      approval: false,
      question: false,
      agents: 0,
      finished: false,
      queue: 'paused',
      lane: 'none',
      starts: 0,
    }
    const was = taskRev(facts)
    const deps = { tade: mac.client, seen: () => facts } as unknown as ActingDeps
    const from = { how: 'remote', device: '00112233445566aa' } as const
    const told = [
      await park(deps, { task: TASK, was, parked: false }, from),
      await queueAct(deps, { task: TASK, was, change: 'start' }, from),
    ]
    for (const one of told) {
      expect(one).toMatchObject({ did: false, rev: was })
      expect(one.said).toContain(warned)
    }
    expect((await here())?.parked).toBe(true)
    expect(await ran()).toBe(0)
    // Pressed again by the same person, once they can have read it.
    await until(
      'the second press',
      async () => {
        try {
          await change(start)
          return true
        } catch (err) {
          if (String(err).includes(warned)) return false
          throw err
        }
      },
      20_000,
    )
    await until('its agent runs', async () => (await ran()) === 1, 20_000)
  }, 90_000)
})
