import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  agentsAtHeld,
  agentsAtIn,
  agentsAtKeep,
  agentsAtKept,
  agentsAtOf,
} from '../src/assets/next/agents-at.js'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'

// Agents → Tade → Agents, or through the Inbox, comes back to the project, the
// agent and the tab it was left on: kept per device, so a reload and a turn of
// the screen keep it as well (`agents-at.js`).

const kept = new Map<string, string>()
const was = Reflect.get(globalThis, 'localStorage')

beforeEach(() => {
  kept.clear()
  Reflect.set(globalThis, 'localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  })
})

afterEach(() => {
  Reflect.set(globalThis, 'localStorage', was)
})

const agent = '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter'

describe('where the agents were left', () => {
  it('is a project’s agents, an agent open there, its shell or its actions', () => {
    expect(agentsAtOf(placeOf('?v=agents&j=parcel-api'))).toBe('/?v=agents&j=parcel-api')
    expect(agentsAtOf(placeOf('?v=agents&j=parcel-api&t=parcel-api/refill-limiter'))).toBe(agent)
    const shell = '/?v=terminals&j=parcel-api&w=parcel-api/refill-limiter'
    expect(agentsAtOf(placeOf(shell.slice(1)))).toBe(shell)
    const actions = '/?v=changes&j=parcel-api&w=parcel-api/refill-limiter'
    expect(agentsAtOf(placeOf(actions.slice(1)))).toBe(actions)
  })

  it('is nothing on the Inbox, Tade or Settings, which leave it where it was', () => {
    for (const view of ['you', 'tade', 'settings']) expect(agentsAtOf({ ...HOME, view })).toBeNull()
    expect(agentsAtKeep({ ...HOME, view: 'tade' }, agent)).toBe(agent)
  })

  it('comes back through Tade and the Inbox to the same agent', () => {
    const held = agentsAtHeld()
    held.seen(placeOf(agent.slice(1)))
    held.seen({ ...HOME, view: 'tade' })
    held.seen(HOME)
    const back = held.back({ ...HOME, view: 'agents' })
    expect(pathOf(back)).toBe(agent)
  })

  it('is kept on this device, so a reload opens Agents where they were', () => {
    agentsAtKeep(placeOf(agent.slice(1)), null)
    expect(agentsAtKept()).toBe(agent)
    expect(pathOf(agentsAtHeld().back({ ...HOME, view: 'agents' }))).toBe(agent)
  })

  it('opens on the first project where nothing was left', () => {
    const fallback = { ...HOME, view: 'agents' }
    expect(agentsAtHeld().back(fallback)).toBe(fallback)
  })

  it('is never another machine’s place, nor an address off this page', () => {
    expect(agentsAtIn('/?m=build-box&v=agents&j=x')).toBeNull()
    expect(agentsAtIn('https://elsewhere.example/?v=agents')).toBeNull()
    expect(agentsAtIn('/settings')).toBeNull()
    expect(agentsAtIn(agent)).toBe(agent)
    // On another machine nothing is kept for this one.
    const held = agentsAtHeld()
    held.seen(placeOf('?v=agents&j=elsewhere'), false)
    expect(held.at()).toBeNull()
    expect(held.at(false)).toBeNull()
  })

  it('keeps nothing where the browser keeps nothing', () => {
    Reflect.set(globalThis, 'localStorage', {
      getItem: () => {
        throw new Error('private')
      },
      setItem: () => {
        throw new Error('private')
      },
    })
    expect(agentsAtKept()).toBeNull()
    expect(agentsAtKeep(placeOf(agent.slice(1)), null)).toBe(agent)
  })
})
