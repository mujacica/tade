import { ExtensionHost, type Finding, type WatchAgent } from '@tade/extensions-core'
import { readJournal, type Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import type { Schedules } from '../../src/wire/schedules.ts'
import { type Repo, windowUnderTest } from './harness.ts'

// A look under way when Tade closes. The journal closes with the window, and a
// look that ended after it wrote to a closed journal with nobody holding the
// promise. Held open by hand here, so each test says where the look is as the
// window closes rather than hoping to catch it there.

/** A promise, settled by whoever holds it. */
function held<T>() {
  let settle: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, settle }
}

type Rained = { found: Finding[] }

const RAIN: Rained = { found: [{ key: 'shed', title: 'rain over the shed' }] }
const AGENT: WatchAgent = { title: 'Cover the shed', prompt: 'Cover the shed.' }

describe('a watch still looking when Tade closes', () => {
  let client: Workbench
  let repo: Repo
  let home: string
  const { start } = windowUnderTest((wired) => {
    client = wired.client
    repo = wired.repo
    home = wired.home
  })

  /** A window with one look begun by its schedule, held at `check` and then at `agent`. */
  async function looking() {
    const checking = held<void>()
    const check = held<Rained>()
    const asking = held<void>()
    const agent = held<WatchAgent>()
    let asked = 0
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          watches: [
            {
              id: 'rain',
              title: 'Rain',
              means: 'Looks for rain over a project.',
              // A day: no look of the clock's can land inside this test.
              every: '1d',
              offers: 'agent',
              check: () => {
                checking.settle()
                return check.promise
              },
              agent: () => {
                asked += 1
                asking.settle()
                return agent.promise
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions })
    const { schedules } = window as unknown as { schedules: Schedules }
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    const one = schedules.watching('weather.rain', 'app')
    if (!one) throw new Error('the watch was not turned on')
    // As its clock runs it: nobody waits for the look.
    await schedules.runNow(one.id, false)
    await checking.promise
    // The look under way, which is the one already begun and never a second.
    const look = schedules.lookWith(one)
    return { window, schedules, look, check, asking, agent, asked: () => asked }
  }

  const written = async (type: 'watch_checked' | 'watch_found' | 'task_created') =>
    (await readJournal(home, { types: [type] })).length

  it('lets go of a look still reading: nothing written, started or thrown', async () => {
    const { window, look, check, asked } = await looking()
    const tasks = await written('task_created')

    await window.stop()
    await client.close()
    check.settle(RAIN)

    expect(await look).toBe('Rain stopped looking: Tade is closing')
    expect(asked()).toBe(0)
    expect(await written('watch_checked')).toBe(0)
    expect(await written('watch_found')).toBe(0)
    expect(await written('task_created')).toBe(tasks)
  })

  it('waits for a look already acting on what it found', async () => {
    const { schedules, check, asking, agent } = await looking()
    check.settle(RAIN)
    await asking.promise

    const stopped = schedules.stop()
    agent.settle(AGENT)
    await stopped

    expect(await written('watch_checked')).toBe(1)
    expect(await written('watch_found')).toBe(1)
  })

  it('begins nothing more in a look that closing gave up waiting for', async () => {
    const { window, look, check, asking, agent } = await looking()
    check.settle(RAIN)
    await asking.promise
    const tasks = await written('task_created')

    // Never answered while the window closes, so it is named as given up on.
    await window.stop()
    expect((await window.wait()).map((one) => one.name)).toContain('the watches still looking')
    await client.close()
    agent.settle(AGENT)

    expect(await look).toBe('Rain stopped looking: Tade is closing')
    expect(await written('watch_found')).toBe(0)
    expect(await written('task_created')).toBe(tasks)
  })
})
