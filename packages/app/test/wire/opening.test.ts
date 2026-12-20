import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { showAgent } from '../../src/wire/opening.ts'
import { Search, type SearchDeps } from '../../src/wire/search.ts'
import type { ThereDoor } from '../../src/wire/server-agent.ts'

// Every opener goes through the same selection, including a remote agent found
// by Search rather than a row already standing in its project.

describe('opening an agent from Search', () => {
  it('moves a remote result to its machine, project and agent', async () => {
    let state = initialState()
    const wire = {
      get state() {
        return state
      },
      put: (next: typeof state) => {
        state = next
      },
      draw: () => {},
    } as unknown as Wiring
    const door = { look: () => {} } as unknown as ThereDoor
    const search = new Search(wire, {
      run: async (action: string) => showAgent(wire, action.slice('show-agent:'.length), door),
    } as unknown as SearchDeps)

    await search.from('remote:vps:tade\0tade/answering')

    expect(state.machine).toBe('vps')
    expect(state.focused).toBeNull()
    expect(state.elsewhere).toEqual({
      machine: 'vps',
      project: 'tade',
      agent: 'tade/answering',
    })
  })
})
