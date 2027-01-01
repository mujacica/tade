import { type Arm, AWAY_MS, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Thinker, Wiring } from '../../src/wire/context.ts'
import { Orchestrator, type OrchestratorDeps } from '../../src/wire/orchestrator.ts'

// "Nobody is here" on a turn Tade starts, where the person talks from a device
// of theirs and never presses a key at this window — a Tade Server's held
// Tade, always. On ipax every Tade-started turn said nobody was here a minute
// after they spoke, and the orchestrator parked proposals behind questions.

const NOBODY = 'Nobody has been at a keyboard of theirs'

function talking(arm: Arm) {
  let now = 1_000_000
  const told: string[] = []
  const events: TadeEvent[] = []
  const written: unknown[] = []
  const thinker: Thinker = {
    ask: async () => '',
    tell: async (text) => {
      told.push(text)
    },
    askFrom: async (_text, _arm, _images, began = () => {}) => began(),
    busy: () => false,
    onEvent: () => () => {},
  }
  let state = initialState()
  const wire = {
    opts: {
      config: { surfaces: { web: {} }, orchestrator: {} },
      client: {
        recallAll: () => [],
        log: { append: async (line: unknown) => void written.push(line) },
      },
    },
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    now: () => now,
    live: { events, queueFacts: () => ({ events: [] }) },
    note: () => {},
    draw: () => {},
  } as unknown as Wiring
  const deps = {
    anchored: (next: typeof state) => next,
    voice: { speakChunk: () => {}, speakMessage: () => {}, flushSpeech: () => {} },
    // No key here ever, as on a server: the window would always say nobody.
    nobodyHere: () => `${NOBODY} for 3h.`,
  } as unknown as OrchestratorDeps
  const one = new Orchestrator(wire, deps)
  one.attach(thinker)
  return {
    one,
    told,
    events,
    written,
    arm,
    later: (ms: number) => {
      now += ms
    },
  }
}

describe('somebody here, by their own words from a device', () => {
  it('says nobody is here only once their words from a device of theirs are old', async () => {
    const t = talking({ how: 'owner', device: 'laptop', theirs: true })
    await t.one.askRemote('decide the proposals', t.arm)
    t.later(AWAY_MS - 60_000)
    await t.one.tell('A schedule proposed work.')
    expect(t.told.at(-1)).not.toContain(NOBODY)
    t.later(120_000)
    await t.one.tell('A schedule proposed more work.')
    expect(t.told.at(-1)).toContain(NOBODY)
  })

  it('never counts words that are not theirs', async () => {
    const t = talking({ how: 'owner', device: 'ssh' })
    await t.one.askRemote('an owner device, not their words', t.arm)
    await t.one.tell('A schedule proposed work.')
    expect(t.told.at(-1)).toContain(NOBODY)
  })
})

describe('news that waits for the next thing said', () => {
  it('is left out once what it is about is settled, and written down', async () => {
    const t = talking({ how: 'local' })
    const about = [{ kind: 'parked' as const, task: 'app/fix' }]
    t.one.note('decide app/fix', { about })
    t.one.note('app/web is behind')
    t.later(60_000)
    t.events.push({
      type: 'proposal_decided',
      task: 'app/fix',
      ts: new Date(1_030_000).toISOString(),
      detail: { decision: 'leave' },
    } as unknown as TadeEvent)
    await t.one.tell('the disk is low')
    expect(t.told.at(-1)).toContain('app/web is behind')
    expect(t.told.at(-1)).not.toContain('decide app/fix')
    expect(t.written).toMatchObject([
      { type: 'orchestrator_untold', detail: { why: 'app/fix was decided: leave' } },
    ])
  })
})
