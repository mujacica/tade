import { ConfigSchema, type Stuck, stuckFrom, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Stucks } from '../../src/wire/stuck.ts'

// A durable agent whose saved conversation makes every turn error at once: found after three
// tries, started fresh by itself once, said with its error — and, started fresh and failing the
// same way, a person asked. And a cap Tade holds it to: said with its remedy, never healed.

const TASK = 'tade/roam-search'
const ERROR = 'model_error: messages.41: text content blocks must be non-empty'
let seq = 0
let clock = Date.UTC(2026, 11, 24, 8, 0, 0)

function line(type: string, detail: Record<string, unknown> = {}, after = 1): TadeEvent {
  clock += after
  return {
    seq: ++seq,
    ts: new Date(clock).toISOString(),
    type: type as TadeEvent['type'],
    urgency: 'notable',
    task: TASK,
    lane: null,
    run: `${TASK}/agent`,
    detail,
  }
}

const failedAtOnce = () => [
  line('turn_started', {}, 30_000),
  line('turn_done', { status: 'error', why: ERROR }, 11),
]

/** The window, the journal the workbench folds, and what was started fresh and said. */
function window(fails = false) {
  const journal: TadeEvent[] = []
  const fresh: string[] = []
  const told: string[] = []
  const held = {
    opts: { config: ConfigSchema.parse({}) },
    state: initialState(),
    now: () => clock,
    put(state: Wiring['state']) {
      held.state = state
    },
    draw: () => {},
    note: (err: unknown) => {
      throw err
    },
  }
  const stucks = new Stucks(held as unknown as Wiring, {
    orchestrator: () => ({
      started: true,
      tell: async (text: string) => void told.push(text),
      note: (text: string) => void told.push(`note: ${text}`),
    }),
    of: (task): Stuck => stuckFrom(journal.filter((one) => one.task === task)),
    startFresh: async (task, why) => {
      if (fails) throw new Error('its harness cannot start it over')
      fresh.push(`${task}: ${why}`)
      // As `Workbench.startFresh` writes it.
      hear(line('conversation_unresumable', { fresh: 'started', why, by: 'tade' }))
    },
  })
  const hear = (...lines: TadeEvent[]) => {
    for (const one of lines) {
      journal.push(one)
      stucks.heard(one)
    }
  }
  const beat = async () => {
    stucks.beat()
    await stucks.settled()
  }
  const said = () => JSON.stringify(held.state.transcript)
  return { stucks, hear, beat, fresh, told, said }
}

describe('a saved conversation that cannot be resumed', () => {
  it('is found after three tries, started fresh once by itself, and said with its error', async () => {
    const w = window()
    w.hear(...failedAtOnce(), ...failedAtOnce())
    await w.beat()
    expect(w.fresh).toEqual([])
    w.hear(...failedAtOnce())
    await w.beat()
    expect(w.fresh).toHaveLength(1)
    expect(w.fresh[0]).toContain("its saved conversation can't be resumed")
    expect(w.fresh[0]).toContain(ERROR)
    expect(w.told.join('\n')).toContain('started it fresh by itself, once')
    expect(w.said()).toContain(ERROR)
    // Once: another beat with nothing new does nothing more.
    await w.beat()
    expect(w.fresh).toHaveLength(1)
  })

  it('stops and asks a person when the fresh start fails the same way', async () => {
    const w = window()
    w.hear(...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce())
    await w.beat()
    w.hear(...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce())
    await w.beat()
    expect(w.fresh).toHaveLength(1)
    expect(w.told.at(-1)).toContain('a fresh start failed the same way')
    expect(w.told.at(-1)).toContain('Ask the person')
  })

  it('says it needs a person where it could not be started fresh', async () => {
    const w = window(true)
    w.hear(...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce())
    await w.beat()
    expect(w.told.at(-1)).toContain('starting it fresh failed: its harness cannot start it over')
  })

  it('is not healed again for what was done before the window opened', async () => {
    const w = window()
    w.hear(...failedAtOnce(), ...failedAtOnce(), ...failedAtOnce())
    w.stucks.seen(TASK)
    await w.beat()
    expect(w.fresh).toEqual([])
  })
})

describe('a cap Tade holds an agent to', () => {
  it('is said with what lifts it, and never started fresh', async () => {
    const w = window()
    w.hear(
      line('egress_refused', { why: 'give up', cap: 'calls', reached: 400, limit: 400 }),
      ...failedAtOnce(),
      ...failedAtOnce(),
      ...failedAtOnce(),
    )
    await w.beat()
    expect(w.fresh).toEqual([])
    expect(w.said()).toContain('this task has made 400 model calls')
    expect(w.told.join('\n')).toContain('raise its cap')
    expect(w.told.join('\n')).toContain('do not start it over')
  })
})
