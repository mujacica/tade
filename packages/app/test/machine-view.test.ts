import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { type Machine, NO_DETAIL, type RemoteAgent } from '../src/machines.ts'
import {
  type AppState,
  initialState,
  ORCHESTRATOR_TAB,
  type TaskSnapshot,
  withProjectOrder,
  withProjects,
  withTasks,
} from '../src/model.ts'
import { talkTab, talkTabsOf } from '../src/talk-tab.ts'
import { machineViews, standingsOf } from '../src/view/machine-view.ts'
import { projectStandings, remoteStanding } from '../src/view/standing.ts'

// This machine is a machine too: one shape for every machine the window draws,
// this one out of the window's state and a server out of what it said, so the
// top row and the strip read the two the same way.

const frame = (over: Partial<Frame> = {}): Frame => ({ now: 0, ...over }) as Frame

const world = (tasks: TaskSnapshot[], projects = ['checkout', 'search']): AppState =>
  withTasks(withProjects(initialState(), projects), tasks)

const working: TaskSnapshot = {
  task: 'checkout/refunds',
  state: 'working',
  lane: 'checkout/refunds/agent',
}
const wantsYou: TaskSnapshot = {
  task: 'checkout/stripe-v15',
  state: 'blocked',
  lane: 'checkout/stripe-v15/agent',
  waiting: true,
  approval: { tool: 'bash', summary: 'npm i stripe@15' },
}

const agent = (name: string, mark: RemoteAgent['mark']): RemoteAgent => ({
  id: `tade/${name}`,
  name,
  title: null,
  mark,
  counts: mark,
  queued: false,
  reason: '',
  movedAt: 0,
  rev: 'r1',
  parked: false,
  can: [],
  cannot: [],
})

const vps = (over: Partial<Machine> = {}): Machine => ({
  name: 'vps',
  link: 'live',
  rev: 1,
  said: null,
  asOf: 0,
  heard: true,
  projects: [
    {
      name: 'tade',
      title: 'Tade itself',
      more: 0,
      rev: 'p1',
      can: [],
      cannot: [],
      agents: [agent('door', 'working'), agent('asking', 'needs-you')],
    },
    { name: 'web', title: null, more: 0, rev: 'p2', can: [], cannot: [], agents: [] },
  ],
  talk: null,
  detail: NO_DETAIL,
  ...over,
})

describe('every machine, as one shape', () => {
  it('is only this machine where nothing is linked', () => {
    const views = machineViews(world([working]), frame())
    expect(views).toHaveLength(1)
    expect(views[0]).toMatchObject({
      here: true,
      link: 'live',
      mark: '',
      remote: null,
      name: 'this machine',
    })
  })

  it('puts this machine first, named as the window names it, and each server after in order', () => {
    const lab = vps({ name: 'lab', projects: [] })
    const views = machineViews(
      world([]),
      frame({ machines: { here: 'this Mac', remotes: [vps(), lab] } }),
    )
    expect(views.map((view) => [view.name, view.here])).toEqual([
      ['this Mac', true],
      ['vps', false],
      ['lab', false],
    ])
  })

  it('lists this machine’s projects in its tabs’ order, counted as its tabs count them', () => {
    const state = withProjectOrder(world([working, wantsYou]), ['search', 'checkout'])
    const [here] = machineViews(state, frame())
    expect(here?.projects.map((project) => project.name)).toEqual(['search', 'checkout'])
    const standings = projectStandings(state)
    expect(here?.projects.find((one) => one.name === 'checkout')?.standing).toEqual(
      standings.get('checkout'),
    )
    // Nothing has been asked of it, so it has no standing — not a standing of nought.
    expect(here?.projects.find((one) => one.name === 'search')?.standing).toBeUndefined()
    expect([...(here ? standingsOf(here).keys() : [])]).toEqual(['checkout'])
  })

  it('lists a server’s projects by their title there, counted as that machine drew them', () => {
    const machine = vps()
    const [, there] = machineViews(world([]), frame({ machines: { here: '', remotes: [machine] } }))
    expect(there?.remote).toBe(machine)
    expect(there?.projects.map((project) => [project.name, project.shown])).toEqual([
      ['tade', 'Tade itself'],
      ['web', 'web'],
    ])
    expect(there?.projects[0]?.standing).toEqual(remoteStanding(machine.projects[0] as never))
    expect(there?.projects[1]?.standing).toBeUndefined()
  })

  it('wears the link’s mark while a server is down', () => {
    const [, there] = machineViews(
      world([]),
      frame({ machines: { here: '', remotes: [vps({ link: 'down' })] } }),
    )
    expect(there).toMatchObject({ link: 'down', mark: '○' })
  })
})

describe('each machine’s orchestrator', () => {
  it('is this machine’s own tab, marked while it is on a turn or has something unread', () => {
    const quiet = machineViews(world([]), frame())[0]
    expect(quiet?.talk).toEqual({ tab: ORCHESTRATOR_TAB, label: 'orchestrator' })
    expect(machineViews(world([]), frame({ unread: true }))[0]?.talk?.label).toBe('orchestrator •')
  })

  it('is the tab the server’s subject folded for it, and none where it folded none', () => {
    const machines = { here: 'this Mac', remotes: [vps({ name: 'vps' }), vps({ name: 'lab' })] }
    const talkTabs = talkTabsOf({ ...machines, remotes: machines.remotes.slice(0, 1) }, ['vps'], 0)
    const [, one, other] = machineViews(world([]), frame({ machines, talkTabs }))
    expect(one?.talk).toEqual({ tab: talkTab('vps'), label: 'vps •' })
    expect(other?.talk).toBeNull()
  })

  it('reads nothing of a machine’s projects to draw its tab', () => {
    let read = 0
    const state = world([working])
    const counting = new Proxy(state, {
      get: (target, key) => {
        if (key === 'panes' || key === 'known') read += 1
        return Reflect.get(target, key)
      },
    })
    const views = machineViews(counting, frame())
    expect(views[0]?.talk?.label).toBe('orchestrator')
    expect(read).toBe(0)
    // And once asked, worked out once.
    const projects = views[0]?.projects
    expect(views[0]?.projects).toBe(projects)
    expect(read).toBeGreaterThan(0)
  })
})
