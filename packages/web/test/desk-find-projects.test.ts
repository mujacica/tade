import { describe, expect, it, vi } from 'vitest'
import { findableOf } from '../src/assets/next/findable.js'
import { HOME } from '../src/assets/next/place.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// Find's project rows open the project page. Only the project tabs themselves
// use the remembered agent, so this route must not be caught by that rule.

describe('Find choosing a project', () => {
  it('still opens the project page rather than the tab’s remembered agent', () => {
    const store = emptyStore()
    applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
    const go = vi.fn()
    const ctx = {
      store: () => store,
      rows: () => [],
      session: () => null,
      live: () => true,
      place: () => HOME,
      go,
    }
    const findable = findableOf(ctx, {
      opened: () => null,
      chosen: () => 'here',
      pane: {},
      screens: {},
      talk: { findable: () => [] },
    })
    const one = findable(false).find((item) => item.key === 'open:parcel-api')
    expect(one).toBeDefined()
    one?.does()
    expect(go).toHaveBeenCalledWith(
      { ...HOME, view: 'project', project: 'parcel-api', task: null },
      'push',
    )
  })
})
