import { describe, expect, it } from 'vitest'
import { initialState } from '../../src/model.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { Links } from '../../src/wire/links.ts'

// Copy link in the window: on the clipboard and said, the link itself said
// where the clipboard could not be reached, and why where nothing would open one.

function wired() {
  let state = initialState()
  const wire = {
    get state() {
      return state
    },
    put: (next: typeof state) => {
      state = next
    },
    draw: () => {},
    now: () => 1_000,
  } as unknown as Wiring
  return { wire, said: () => JSON.stringify(state), last: () => state.notice }
}

describe('Copy link in the window', () => {
  const task = { kind: 'task', task: 'tade/fix' } as const

  it('puts the link on the clipboard and says so', async () => {
    const { wire, said } = wired()
    const copied: string[] = []
    const links = new Links(wire, {
      servers: () => [],
      away: () => 'http://localhost:7777',
      copy: async (text) => {
        copied.push(text)
        return true
      },
    })
    await links.copy(task)
    expect(copied).toEqual(['http://localhost:7777/t/tade/fix'])
    expect(said()).toContain('copied http://localhost:7777/t/tade/fix')
  })

  it('says the link where the clipboard could not be reached', async () => {
    const { wire, last } = wired()
    const links = new Links(wire, {
      servers: () => [{ name: 'ipax', url: 'https://tade.example.com', device: 'd1' }],
      away: () => null,
      copy: async () => false,
    })
    await links.copy(task)
    expect(last()).toBe('https://tade.example.com/t/tade/fix?m=d1')
    // A server's own agent: at its address, and no machine named.
    await links.copy(task, 'ipax')
    expect(last()).toBe('https://tade.example.com/t/tade/fix')
  })

  it('says why where nothing would open a link', async () => {
    const { wire, said } = wired()
    const links = new Links(wire, { servers: () => [], away: () => null, copy: async () => true })
    await links.copy(task)
    expect(said()).toContain('nothing would open a link')
  })
})
