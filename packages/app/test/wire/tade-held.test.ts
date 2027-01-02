import { ConfigSchema } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { type AppState, initialState } from '../../src/model.ts'
import { talkOf } from '../../src/talks.ts'
import { REPEAT_MS } from '../../src/transcript.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Settings } from '../../src/wire/settings.ts'

// Tade on an account that may not carry a project it hears of, said in its own conversation
// before anything is refused there (`Settings.sayHeld`). Every name is made up.

const config = (links: Record<string, string[]>, account = 'one') =>
  ConfigSchema.parse({
    orchestrator: { per_company: true, account },
    accounts: { one: { harness: 'durable' }, both: { harness: 'durable' } },
    projects: Object.fromEntries(
      Object.entries(links).map(([name, to]) => [
        name,
        { root: `/${name}`, links: to.map((one) => ({ account: one })) },
      ]),
    ),
  })
const HELD = { ledger: ['one', 'both'], tides: ['both'] }

function world() {
  let state: AppState = initialState()
  let now = 1_000
  const wire = {
    opts: { home: '/no-such-tade-home', config: config(HELD), client: {}, extensions: null },
    get state() {
      return state
    },
    put: (next: AppState) => {
      state = next
    },
    live: null,
    now: () => now,
    draw: () => {},
    note: () => {},
  } as unknown as Wiring
  const settings = new Settings(wire, {
    holdSleep: () => {},
    away: () => ({ follow: () => {} }),
  } as never)
  const said = () =>
    talkOf(state, '@tade').transcript.entries.filter((one) =>
      JSON.stringify(one).includes('which may not be sent tides'),
    ).length
  return { settings, said, later: () => (now += REPEAT_MS + 1) }
}

describe('Tade on an account that may not carry what it hears of', () => {
  it('is said in Tade’s conversation once, and again only where a change makes it so again', () => {
    const { settings, said, later } = world()
    settings.sayHeld(config(HELD))
    expect(said()).toBe(1)
    // Any other change of the config says nothing more.
    settings.use(config(HELD))
    expect(said()).toBe(1)
    later()
    settings.use(config(HELD))
    settings.use(config(HELD, 'both'))
    expect(said()).toBe(1)
    settings.use(config(HELD))
    expect(said()).toBe(2)
  })
})
