import { describe, expect, it } from 'vitest'
import { startsOnFor } from '../src/machines.ts'
import type { AppState } from '../src/model.ts'

// Which machines a queued card offers "Start on": parked work offers none, but
// for a move nobody answered, which offers only the machine it was sent to.

describe('where a card offers to start its work instead', () => {
  const state = (parked: boolean) =>
    ({
      panes: [
        {
          task: 'app/landing',
          project: 'app',
          queued: { state: { kind: 'paused', parked }, after: [] },
        },
      ],
    }) as unknown as AppState
  const on = { app: ['vps', 'other'] }

  it('offers nothing for parked work', () => {
    expect(startsOnFor(state(true), on, 'app/landing')).toEqual([])
    expect(startsOnFor(state(false), on, 'app/landing')).toEqual(['vps', 'other'])
  })

  it('offers only the machine it was sent to, where no answer came, parked or not', () => {
    const again = { 'app/landing': 'vps' }
    for (const parked of [true, false]) {
      expect(startsOnFor(state(parked), on, 'app/landing', again)).toEqual(['vps'])
    }
    // Another task's move, or a machine that is not linked now, offers nothing.
    expect(startsOnFor(state(true), on, 'app/landing', { 'app/other': 'vps' })).toEqual([])
    expect(startsOnFor(state(true), { app: ['other'] }, 'app/landing', again)).toEqual([])
  })
})
