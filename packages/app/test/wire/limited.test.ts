import { CONTINUE_AFTER_LIMIT, type EventInput, LIMITED_APART_MS, type TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import type { Wiring } from '../../src/wire/context.ts'
import { LimitedWire } from '../../src/wire/limited.ts'

// Agents a rate limit cut off, told to carry on by the window: one at a time,
// once each, and only where the agent is still there.

const T = Date.UTC(2026, 11, 30, 16, 0, 0)
const DUE = T + 5 * 60_000

let seq = 0
const cut = (task: string): TadeEvent => ({
  seq: ++seq,
  ts: new Date(T).toISOString(),
  type: 'turn_done',
  urgency: 'notable',
  task,
  lane: null,
  run: `${task}/agent`,
  detail: { status: 'error', why: 'model_error: (status 429, rate limit)' },
})

function window(opts: { journal?: TadeEvent[]; there?: string[]; fails?: boolean } = {}) {
  const written: EventInput[] = []
  const told: string[] = []
  const notes: string[] = []
  const wire = {
    note: (said: unknown) => void notes.push(String(said)),
    opts: {
      client: {
        events: async () => opts.journal ?? [],
        log: { append: async (input: EventInput) => void written.push(input) },
        runs: () =>
          (opts.there ?? ['tade/a', 'tade/b']).map((task) => ({ task, lane: `${task}/agent` })),
        steerAgent: async (task: string, words: string) => {
          if (opts.fails) throw new Error('its host is gone')
          expect(words).toBe(CONTINUE_AFTER_LIMIT)
          told.push(task)
        },
      },
    },
  }
  const limited = new LimitedWire(wire as unknown as Wiring)
  const beat = async (at: number) => {
    limited.beat(at)
    await limited.settled()
  }
  return { limited, beat, written, told, notes }
}

describe('agents a rate limit cut off', () => {
  it('are told one at a time, each once, and it is written down', async () => {
    const { limited, beat, written, told } = window({ journal: [cut('tade/a')] })
    limited.heard(cut('tade/b'))
    await beat(DUE)
    await beat(DUE)
    await beat(DUE + 1)
    expect(told).toEqual(['tade/a'])
    await beat(DUE + LIMITED_APART_MS)
    await beat(DUE + 2 * LIMITED_APART_MS)
    expect(told).toEqual(['tade/a', 'tade/b'])
    expect(written.map((one) => [one.type, one.task, one.detail])).toEqual([
      ['agent_continued', 'tade/a', { limited: true, times: 1 }],
      ['agent_continued', 'tade/b', { limited: true, times: 1 }],
    ])
  })

  it('are left closed where somebody closed them, and hold up nobody else', async () => {
    const { beat, told } = window({
      journal: [cut('tade/a'), cut('tade/b')],
      there: ['tade/b'],
    })
    await beat(DUE)
    await beat(DUE)
    expect(told).toEqual(['tade/b'])
  })

  it('that cannot be told are said once, with why, and nothing is written', async () => {
    const { beat, written, notes } = window({ journal: [cut('tade/a')], fails: true })
    await beat(DUE)
    await beat(DUE)
    await beat(DUE + LIMITED_APART_MS)
    expect(notes).toEqual([
      'tade/a was cut off by a rate limit and could not be told to carry on: its host is gone',
    ])
    expect(written).toEqual([])
  })
})
