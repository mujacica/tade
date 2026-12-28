import { boolean, ExtensionHost, object } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import type { Schedules } from '../../src/wire/schedules.ts'
import { Wakes } from '../../src/wire/wakes.ts'
import { type Repo, until, windowUnderTest } from './harness.ts'

// A watch woken by what makes its findings true, rather than at its next turn:
// what jev.verdicts needed, when an hourly look telling eight at a time left
// fifty findings waiting hours for a verdict on 2026-12-16.

describe('a watch woken by what makes its findings true', () => {
  let repo: Repo
  let home: string
  const { start } = windowUnderTest((wired) => {
    repo = wired.repo
    home = wired.home
  })

  /** A weather extension whose `rain` watch looks again when `weather_ping` answers. */
  const weather = async (found: { key: string; title: string }[], counted: { looks: number }) =>
    ExtensionHost.load({
      builtin: [
        {
          name: 'weather',
          title: 'Weather',
          description: 'Whether it is raining.',
          tools: [
            {
              name: 'weather_ping',
              description: 'Says it has started raining.',
              parameters: object({ fail: boolean('throw, as a tool that failed') }, []),
              for: ['orchestrator', 'agent'],
              run: async (input) => {
                if (input.fail === true) throw new Error('the radar is down')
                return { text: 'noted', said: 'noted' }
              },
            },
          ],
          watches: [
            {
              id: 'rain',
              title: 'Rain',
              means: 'Tells the orchestrator where it is raining.',
              // A day: no look of the clock's can land inside this test.
              every: '1d',
              offers: 'ask',
              wokenBy: { tools: ['weather_ping'] },
              check: async () => {
                counted.looks += 1
                return { found }
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })

  it('looks the moment its tool answers, and tells every new finding in one message', async () => {
    // More than any `most` a schedule could have defaulted to, so a cap would show.
    const found = Array.from({ length: 12 }, (_, n) => ({
      key: `shed-${n}`,
      title: `rain over shed ${n}`,
    }))
    const counted = { looks: 0 }
    const told: string[] = []
    const extensions = await weather(found, counted)
    const window = await start({
      extensions,
      thinker: {
        ask: async () => 'ok',
        tell: async (text: string) => {
          told.push(text)
        },
      },
    })
    const { schedules } = window as unknown as { schedules: Schedules }
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    // The schedules' pass is what starts hearing; the beat runs it too.
    await schedules.runDue()
    expect(counted.looks).toBe(0)

    // A tool that threw made nothing true: no look.
    await expect(
      extensions.call('weather_ping', { fail: true }, { caller: { kind: 'you' } }),
    ).rejects.toThrow('the radar is down')
    // Two answers a moment apart are one look, and one message.
    await extensions.call('weather_ping', {}, { caller: { kind: 'you' } })
    await extensions.call('weather_ping', {}, { caller: { kind: 'you' } })
    await until('the orchestrator told', () =>
      told.some((text) => text.includes('found 12 new things')),
    )
    expect(counted.looks).toBe(1)
    const messages = told.filter((text) => text.includes('"Rain", a watch'))
    expect(messages).toHaveLength(1)
    for (const one of found) expect(messages[0]).toContain(`- ${one.title}`)
    expect(messages[0]).not.toMatch(/wait for its next look|waits for its next look/)

    // Woken again, it finds the same twelve, which are not new: nothing told.
    await extensions.call('weather_ping', {}, { caller: { kind: 'you' } })
    await until('it looked again', () => counted.looks === 2)
    expect(told.filter((text) => text.includes('"Rain", a watch'))).toHaveLength(1)
  })

  it('looks again when a look asks to, and only while it keeps asking', async () => {
    // A watch woken by events with an hourly sweep looks again soon only
    // while something it waits for is on its way: CI running, a change settling.
    const counted = { looks: 0 }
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
              means: 'Tells the orchestrator where it is raining.',
              every: '1d',
              offers: 'ask',
              check: async () => {
                counted.looks += 1
                // Clouds on the first look; clear after.
                return counted.looks === 1 ? { found: [], again: 1 } : { found: [] }
              },
            },
          ],
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules } = window as unknown as { schedules: Schedules }
    // A minute is the least a look may ask for: shortened here so the test
    // waits on the look it counts rather than on a clock.
    ;(schedules as unknown as { wakes: Wakes }).wakes.stop()
    const wakes = new Wakes(
      (schedules as unknown as { wire: ConstructorParameters<typeof Wakes>[0] }).wire,
      (id) => schedules.wake(id),
      2_000,
      20,
    )
    ;(schedules as unknown as { wakes: Wakes }).wakes = wakes
    await schedules.turnWatch('weather.rain', 'app', true, 'you')
    const id = schedules.views().find((one) => one.name === 'Rain')?.id ?? ''
    schedules.wake(id)
    await until('it looked again by itself', () => counted.looks === 2)
    // The second look asked for nothing, so no look is held for later.
    expect((wakes as unknown as { later: Map<string, unknown> }).later.size).toBe(0)
    wakes.stop()
  })

  it('refuses a ceiling on a watch that only tells, since it tells everything new', async () => {
    const extensions = await weather([], { looks: 0 })
    const window = await start({ extensions, thinker: { ask: async () => 'ok' } })
    const { schedules } = window as unknown as { schedules: Schedules }
    await expect(
      schedules.set({
        name: 'Rain',
        project: 'app',
        said: '',
        watch: 'weather.rain',
        most: 3,
        by: 'you',
      }),
    ).rejects.toThrow('a watch that tells starts none')
  })
})
