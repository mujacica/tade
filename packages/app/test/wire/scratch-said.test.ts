import type { TadeEvent } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { tellNow } from '../../src/wire/handed.ts'

// Something of a removed task is left on this disk, and nothing looks at it
// again by itself: the person sees where, in the transcript, when it happens.

function window() {
  const held = {
    state: initialState(),
    live: null,
    now: () => 1,
    put(state: Wiring['state']) {
      held.state = state
    },
  }
  const wire = held as unknown as Wiring
  const told: string[] = []
  const orchestrator = {
    started: true,
    tell: async (text: string) => void told.push(text),
    note: (text: string) => void told.push(text),
  }
  const hear = (type: TadeEvent['type'], detail: Record<string, unknown>) =>
    tellNow(wire, orchestrator, {
      seq: 1,
      ts: '2026-12-02T12:00:00.000Z',
      type,
      urgency: 'notable',
      task: 'shop/refunds',
      lane: null,
      run: null,
      detail,
    })
  return { wire, told, hear, said: () => JSON.stringify(wire.state.transcript) }
}

describe('a removed task’s temporary folder, in the window', () => {
  it('is said where work in it was saved or it was kept, and waits as news for the orchestrator', () => {
    const { hear, said, told } = window()
    expect(hear('scratch_saved', { saved: '/home/saved/refunds', checkouts: 1 })).toBe(false)
    expect(said()).toContain('saved as patches in /home/saved/refunds')
    expect(hear('scratch_kept', { folder: '/tmp/s', why: 'a process runs' })).toBe(false)
    expect(said()).toContain('/tmp/s was kept: a process runs')
    expect(told).toEqual([])
  })

  it('is not said where it simply went', () => {
    const { wire, hear } = window()
    const before = wire.state
    hear('scratch_deleted', { folder: '/tmp/s', bytes: 1 })
    expect(wire.state).toBe(before)
  })
})
