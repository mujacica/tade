import { type FleetMachine, machineLabel, type TadeEvent } from '@tade/core'
import { readTaskFile } from '@tade/workbench/tasks'
import { afterEach, describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import type { Remotes } from '../../src/wire/remotes.ts'
import { until, windowUnderTest } from './harness.ts'
import { twoHomes } from './two-homes.ts'

// What moved work waits on goes with it, over two real Tades: a wait nobody
// could ever see met refuses the move, on whichever side cannot see it, so
// none holds for ever there and none is dropped.

interface Reached {
  heart: { wire: Wiring; remotes: Remotes }
}

describe('what moved work waits on', () => {
  const mac = windowUnderTest()
  const vps = windowUnderTest()
  const closing: (() => Promise<unknown>)[] = []
  afterEach(async () => {
    for (const close of closing.splice(0).reverse()) await close()
  })

  async function linked() {
    const pair = await twoHomes(mac, vps, closing, { heard: false })
    await vps.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    await mac.client.changeQueued({ change: 'pause', project: 'app', by: 'you' })
    const moves = (pair.mac as unknown as Reached).heart.remotes.moved()
    if (moves === null) throw new Error('nothing moves')
    await until('which project there is this one', () =>
      moves.thereFor('app').some((one) => one.live),
    )
    const here = (pair.mac as unknown as Reached).heart.wire.live
    const there = (pair.vps as unknown as Reached).heart.wire.live
    return { pair, moves, here, there, go: () => moves.startThere('app/landing', 'vps', 'you') }
  }

  const queued = (slug: string, ...after: string[]) =>
    mac.client.createTask({
      project: 'app',
      slug,
      intent: `make ${slug}`,
      by: 'you',
      start: { after: after.map((task) => ({ task, why: 'asked' })), prompt: slug, touches: [] },
    })
  const afterThere = async () =>
    (await readTaskFile(vps.home, 'app/landing'))?.start?.after.map((one) => one.task)
  const staysHere = async () => {
    expect(await readTaskFile(vps.home, 'app/landing')).toBeNull()
    expect((await readTaskFile(mac.home, 'app/landing'))?.parked).toBe(false)
    expect(await mac.client.events({ types: ['task_moved'] })).toEqual([])
  }

  it('goes with it where both machines can see it, whole', async () => {
    const { pair, go } = await linked()
    await queued('first')
    await queued('second')
    await queued('landing', 'app/first', 'app/second')
    await pair.hand()
    expect(await go()).toContain('went to vps as app/landing')
    const self = machineLabel()
    expect(await afterThere()).toEqual([`${self}:app/first`, `${self}:app/second`])
  }, 90_000)

  it('keeps it here where it waits on a task this machine never had, or removed', async () => {
    const { pair, go, moves } = await linked()
    const second = () => moves.startThere('app/second', 'vps', 'you')
    await queued('landing', 'app/never')
    await pair.hand()
    await expect(go()).rejects.toThrow('this machine has no task called app/never')
    await staysHere()
    // Had once, and removed before it finished: the same.
    const made = await queued('first')
    await mac.client.removeTask({ ...made, root: mac.repo.root, task: 'app/first', force: true })
    await queued('second', 'app/first')
    await expect(second()).rejects.toThrow('app/first was removed before it finished')
  }, 90_000)

  it('keeps it here where it waits on a machine nothing is known of', async () => {
    const { pair, go } = await linked()
    await queued('landing', 'laptop:app/gone')
    await pair.hand()
    await expect(go()).rejects.toThrow('laptop:app/gone')
    await staysHere()
  }, 90_000)

  it('reads a wait on a third machine out of what is kept of its journal here', async () => {
    const { pair, here, there, go } = await linked()
    if (!here || !there) throw new Error('no live view')
    const line = (type: TadeEvent['type'], task: string, seq: number): TadeEvent =>
      ({ seq, ts: new Date().toISOString(), type, task, detail: {} }) as unknown as TadeEvent
    const laptop: FleetMachine = { name: 'laptop', heardAt: Date.now(), lines: [] }
    // Kept on both, as the links hand it round.
    for (const live of [here, there]) {
      const read = live.readFleet.bind(live)
      live.readFleet = async () => {
        const fleet = await read()
        return { ...fleet, machines: [...fleet.machines, laptop] }
      }
    }
    await queued('landing', 'laptop:app/step')
    await pair.hand()
    await expect(go()).rejects.toThrow("laptop's journal here has no task called app/step")
    laptop.lines = [line('task_created', 'app/step', 1), line('task_removed', 'app/step', 2)]
    await expect(go()).rejects.toThrow('app/step was removed on laptop')
    await staysHere()
    laptop.lines = [line('task_created', 'app/step', 1)]
    expect(await go()).toContain('went to vps as app/landing')
    expect(await afterThere()).toEqual(['laptop:app/step'])
  }, 90_000)

  it('is not taken by a machine that has heard nothing of the one it waits on', async () => {
    const { pair, go, there } = await linked()
    await queued('first')
    await queued('landing', 'app/first')
    await pair.hand()
    if (!there) throw new Error('no live view there')
    const read = there.readFleet.bind(there)
    there.readFleet = async () => ({ ...(await read()), self: 'vps-itself', machines: [] })
    await expect(go()).rejects.toThrow('vps did not take app/landing')
    await staysHere()
    there.readFleet = read
  }, 90_000)
})
