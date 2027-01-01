import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  agentsAtHeld,
  agentsAtIn,
  agentsAtKeep,
  agentsAtKept,
  agentsAtOf,
  backToList,
  goneTo,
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

  it('is not replaced by the machine’s whole terminals list opened from a project', () => {
    const list = placeOf('?v=terminals&list=1&j=parcel-api')
    expect(agentsAtOf(list)).toBeNull()
    expect(agentsAtKeep(list, agent)).toBe(agent)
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

// Amir, 24 Dec, on a phone: the agent Agents remembered had been closed, its
// pane said it was not here with a Back that went to the Inbox, and Agents
// opened the same dead pane again. A gone agent is its tab's list, kept as
// where the agents were left; Back from an agent is its tab's list; Agents
// pressed from an agent is the list.
describe('an agent that is not here any more', () => {
  const at = placeOf(agent.slice(1))

  it('is the list of its tab at once, and that list is what is kept from then', () => {
    kept.set('tade.next.agentsAt', agent)
    const held = agentsAtHeld()
    const to = goneTo(at, null, true)
    expect(to).toEqual({ ...at, task: null, item: null })
    expect(to.view).toBe('agents')
    expect(to.project).toBe('parcel-api')
    // The page goes there and paints it: the gone agent is no longer where Agents goes back to.
    held.seen(to)
    expect(held.at()).toBe('/?v=agents&j=parcel-api')
    expect(kept.get('tade.next.agentsAt')).toBe('/?v=agents&j=parcel-api')
    expect(held.back({ ...HOME, view: 'agents' }, { ...HOME, view: 'you' }).task).toBeNull()
  })

  it('is waited for while the machine has not answered, and left alone where it is here', () => {
    expect(goneTo(at, null, false)).toBeNull()
    expect(goneTo(at, { kind: 'task', id: at.task }, true)).toBeNull()
    // A document is read by its name, never a row: not gone for not being one.
    expect(goneTo({ ...HOME, task: 'doc:parcel-api/x:plan.md' }, null, true)).toBeNull()
    // A request that went is its list too.
    expect(goneTo({ ...HOME, task: 'ask:gh-12' }, null, true)?.task).toBeNull()
  })
})

describe('Back and Agents from an agent', () => {
  it('Back from an agent reached from the Inbox is its own project’s Agents list', () => {
    const from = placeOf('t=parcel-api/refill-limiter')
    expect(backToList(from)).toBe(true)
    expect(pathOf(goneTo(from, null, true))).toBe('/?v=agents&j=parcel-api')
    expect(backToList(placeOf('v=agents&j=parcel-api'))).toBe(false)
  })

  it('Back from another project is the agent’s own project on the same machine', () => {
    const from = placeOf('m=build-box&v=agents&j=harbor-web&t=parcel-api/refill-limiter')
    expect(backToList(from)).toBe(true)
    expect(pathOf(goneTo(from, null, true))).toBe('/?m=build-box&v=agents&j=parcel-api')
  })

  it('Agents pressed on an agent is the list; from elsewhere, where they were left', () => {
    kept.set('tade.next.agentsAt', agent)
    const held = agentsAtHeld()
    const next = { ...HOME, view: 'agents' }
    expect(held.back(next, at())).toEqual(next)
    expect(held.back(next, { ...HOME, task: 'parcel-api/refill-limiter' })).toEqual(next)
    expect(pathOf(held.back(next, { ...HOME, view: 'tade' }))).toBe(agent)
  })

  const at = () => placeOf(agent.slice(1))
})

// Choosing another project's tab follows the same rule at every size: from an
// agent, open that project's last agent still here, else its list; from a list,
// open its list. The current agent is never carried into another project's tab.
describe('the last agent open in each project', () => {
  const alpha = placeOf('?v=agents&j=alpha&t=alpha/one')
  const beta = placeOf('?v=agents&j=beta&t=beta/two')
  const rows = [
    { kind: 'task', id: 'alpha/one', project: 'alpha', group: 'work', queued: null },
    { kind: 'task', id: 'alpha/other', project: 'alpha', group: 'work', queued: null },
    { kind: 'task', id: 'beta/two', project: 'beta', group: 'work', queued: null },
  ]
  const list = (project: string) => pathOf({ ...HOME, view: 'agents', project })

  it('switches back and forth between two projects, and still does after a reload', () => {
    const held = agentsAtHeld()
    held.seen(alpha)
    held.seen(beta)
    expect(pathOf(held.project(beta, 'alpha', rows))).toBe(pathOf(alpha))
    held.seen(held.project(beta, 'alpha', rows))
    expect(pathOf(held.project(alpha, 'beta', rows))).toBe(pathOf(beta))

    const reloaded = agentsAtHeld()
    expect(pathOf(reloaded.project(alpha, 'beta', rows))).toBe(pathOf(beta))
    expect(pathOf(reloaded.project(beta, 'alpha', rows))).toBe(pathOf(alpha))
    expect(pathOf(reloaded.back({ ...HOME, view: 'agents' }))).toBe(pathOf(alpha))
  })

  it('remembers the latest agent in one project without replacing another project’s', () => {
    const held = agentsAtHeld()
    held.seen(alpha)
    held.seen(beta)
    const latest = { ...alpha, task: 'alpha/other' }
    held.seen(latest)
    expect(pathOf(held.project(beta, 'alpha', rows))).toBe(pathOf(latest))
    expect(pathOf(held.project(latest, 'beta', rows))).toBe(pathOf(beta))
  })

  it('opens the list on a first visit and when the remembered agent was removed', () => {
    const held = agentsAtHeld()
    held.seen(alpha)
    expect(pathOf(held.project(alpha, 'beta', rows))).toBe(list('beta'))

    held.seen(beta)
    const fewer = rows.filter((row) => row.id !== 'alpha/one')
    expect(pathOf(held.project(beta, 'alpha', fewer))).toBe(list('alpha'))
  })

  it('opens the project’s list when the press came from a list, even with an agent remembered', () => {
    const held = agentsAtHeld()
    held.seen(alpha)
    held.seen(beta)
    const from = { ...HOME, view: 'agents', project: 'alpha' }
    expect(pathOf(held.project(from, 'beta', rows))).toBe(list('beta'))
  })

  it('keeps another machine’s agents out of this machine’s memory', () => {
    const held = agentsAtHeld()
    held.seen({ ...beta, machine: 'build-box' }, false)
    expect(pathOf(held.project(alpha, 'beta', rows))).toBe(list('beta'))

    held.seen(beta)
    expect(held.project({ ...alpha, machine: 'build-box' }, 'beta', rows, false)).toMatchObject({
      machine: 'build-box',
      project: 'beta',
      task: null,
    })
  })

  it('reads only this page’s own agent addresses for the project named', () => {
    kept.set(
      'tade.next.agentsAt',
      JSON.stringify({
        at: pathOf(beta),
        projects: {
          alpha: 'https://elsewhere.example/?v=agents&j=alpha&t=alpha/one',
          beta: '/?m=build-box&v=agents&j=beta&t=beta/two',
        },
      }),
    )
    const held = agentsAtHeld()
    expect(pathOf(held.project(beta, 'alpha', rows))).toBe(list('alpha'))
    expect(pathOf(held.project(alpha, 'beta', rows))).toBe(list('beta'))
  })
})
