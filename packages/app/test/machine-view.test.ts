import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { describe, expect, it } from 'vitest'
import type { Frame } from '../src/frame.ts'
import { type Machine, NO_DETAIL, type RemoteAgent } from '../src/machines.ts'
import {
  type AppState,
  initialState,
  ORCHESTRATOR_TAB,
  onMachine,
  type TaskSnapshot,
  withProjectOrder,
  withProjects,
  withTasks,
} from '../src/model.ts'
import { PLAIN } from '../src/skin.ts'
import { showTalk, talkTab, talkTabsOf } from '../src/talk-tab.ts'
import { NO_POINTER } from '../src/ui.ts'
import { bottomTabs } from '../src/view/foot.ts'
import { chosenView, machineViews, standingsOf } from '../src/view/machine-view.ts'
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
    expect(quiet?.talk).toEqual({
      tab: ORCHESTRATOR_TAB,
      label: 'orchestrator',
      named: 'this machine',
      mark: '',
    })
    expect(machineViews(world([]), frame({ unread: true }))[0]?.talk?.label).toBe('orchestrator •')
  })

  it('is the tab the server’s subject folded for it, or one made from what it said', () => {
    const machines = { here: 'this Mac', remotes: [vps({ name: 'vps' }), vps({ name: 'lab' })] }
    const talkTabs = talkTabsOf({ ...machines, remotes: machines.remotes.slice(0, 1) }, ['vps'], 0)
    const [, one, other] = machineViews(world([]), frame({ machines, talkTabs }))
    expect(one?.talk).toEqual({
      tab: talkTab('vps'),
      label: 'orchestrator •',
      named: 'vps •',
      mark: '•',
    })
    // Nothing folded for lab yet, so nothing unread is said of it.
    expect(other?.talk).toEqual({
      tab: talkTab('lab'),
      label: 'orchestrator',
      named: 'lab',
      mark: '',
    })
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

describe('the orchestrator below, one machine at a time', () => {
  const machines = { here: 'this Mac', remotes: [vps({ name: 'vps' }), vps({ name: 'lab' })] }
  const talkTabs = talkTabsOf(machines, [], 0)
  const tabs = (state: AppState): string =>
    stripTerminalSequences(
      bottomTabs(state, 120, PLAIN, NO_POINTER, machineViews(state, frame({ machines, talkTabs })))
        .text,
    )

  it('is this machine’s, and no other machine’s, standing here', () => {
    const row = tabs(world([]))
    expect(row).toContain('orchestrator')
    expect(row).not.toContain('vps')
    expect(row).not.toContain('lab')
  })

  it('is that machine’s, called the orchestrator, standing on another', () => {
    const state = onMachine(world([]), 'vps')
    expect(state.bottom).toBe(talkTab('vps'))
    const drawn = bottomTabs(
      state,
      120,
      PLAIN,
      NO_POINTER,
      machineViews(state, frame({ machines, talkTabs })),
    )
    expect(stripTerminalSequences(drawn.text)).not.toContain('this Mac')
    expect(stripTerminalSequences(drawn.text)).not.toContain('vps')
    expect(drawn.hits.map((hit) => hit.target)).toContainEqual({
      kind: 'bottom-tab',
      tab: talkTab('vps'),
    })
    expect(drawn.hits.map((hit) => hit.target)).not.toContainEqual({
      kind: 'bottom-tab',
      tab: ORCHESTRATOR_TAB,
    })
  })

  it('names another machine’s by that machine while it is the one in front', () => {
    const row = tabs(showTalk(world([]), talkTab('lab')))
    expect(row).toContain('orchestrator')
    expect(row).toContain('lab')
    expect(row).not.toContain('vps')
  })

  it('stands on this machine where the one it names is linked no longer', () => {
    const views = machineViews(world([]), frame({ machines, talkTabs }))
    expect(chosenView(views, 'gone')?.here).toBe(true)
    expect(chosenView(views, 'lab')?.name).toBe('lab')
  })
})
