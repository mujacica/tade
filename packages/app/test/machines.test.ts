import { describe, expect, it } from 'vitest'
import { whereYouAre } from '../src/inbox.ts'
import {
  ageThere,
  elsewhereOf,
  forgetThere,
  goElsewhere,
  hiddenProjectsThere,
  hiddenThere,
  hideProjectThere,
  hideThere,
  listedThere,
  type Machine,
  NO_DETAIL,
  type RemoteAgent,
  type RemoteProject,
  selectAgent,
  shownThere,
  toggleClosedThere,
  unhideProjectsThere,
  unhideThere,
  withoutHidden,
} from '../src/machines.ts'
import { focusTask, initialState, selectProject, withProjects, withTasks } from '../src/model.ts'
import { remoteStanding } from '../src/view/standing.ts'
import { NOW } from './screens/scenarios/fixtures.ts'

// A linked server's projects as the window draws them (`machines.ts`): how old
// a row there is, and standing in one of its projects. What a server sent is
// read into these shapes in `servers.ts`, held in `servers.test.ts`.

const here = () =>
  focusTask(
    withTasks(withProjects(initialState(), ['checkout']), [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ]),
    'checkout/refunds',
  )

function agent(movedAt: number | null): RemoteAgent {
  return {
    id: 't1',
    name: 'remote-link',
    title: null,
    mark: 'working',
    counts: 'working',
    queued: false,
    reason: 'agent running',
    movedAt,
    rev: 'r1',
    parked: false,
    can: [],
    cannot: [],
  }
}

function server(over: Partial<Machine> = {}): Machine {
  return {
    name: 'vps',
    link: 'live',
    rev: 4,
    said: null,
    asOf: NOW,
    heard: true,
    projects: [],
    talk: null,
    detail: NO_DETAIL,
    ...over,
  }
}

describe('how old a row on a server is', () => {
  it('counts from when it moved to now while the server is linked', () => {
    expect(ageThere(agent(NOW - 4 * 60_000), server(), NOW)).toBe(4 * 60_000)
  })

  it('stops counting while the link is down, at when it was last heard', () => {
    const down = server({ link: 'down', said: 'not answering', asOf: NOW - 60_000 })
    expect(ageThere(agent(NOW - 4 * 60_000), down, NOW)).toBe(3 * 60_000)
  })

  it('says nothing of a row whose move the server did not say', () => {
    expect(ageThere(agent(null), server(), NOW)).toBeNull()
  })
})

describe('standing in a project on another machine', () => {
  it('opens an agent by moving machine, project and agent together', () => {
    const local = withTasks(withProjects(initialState(), ['checkout', 'tade']), [
      { task: 'checkout/refunds', state: 'working' },
      { task: 'tade/answering', state: 'blocked' },
    ])
    const here = selectAgent(local, 'tade/answering')
    expect(here.machine).toBeNull()
    expect(here.project).toBe('tade')
    expect(here.focused).toBe('tade/answering')

    const there = selectAgent(here, 'tade/answering', 'vps')
    expect(there.machine).toBe('vps')
    expect(there.focused).toBeNull()
    expect(elsewhereOf(there)).toEqual({
      machine: 'vps',
      project: 'tade',
      agent: 'tade/answering',
    })
  })

  it('puts nothing of this machine in front, and keeps where you were here', () => {
    const away = goElsewhere(here(), { machine: 'vps', project: 'tade' })
    expect(elsewhereOf(away)).toEqual({ machine: 'vps', project: 'tade' })
    expect(away.focused).toBeNull()
    expect(away.spots.checkout?.focused).toBe('checkout/refunds')
    // Coming back is the project's tab, and lands where you were.
    const back = selectProject(away, 'checkout')
    expect(elsewhereOf(back)).toBeNull()
    expect(back.elsewhere).toBeNull()
    expect(back.focused).toBe('checkout/refunds')
  })

  it('gives way to an agent here put in front, and lets go of the place', () => {
    const away = goElsewhere(here(), { machine: 'vps', project: 'tade' })
    const raised = { ...away, focused: 'checkout/refunds' }
    expect(elsewhereOf(raised)).toBeNull()
    expect(focusTask(away, 'checkout/refunds').elsewhere).toBeNull()
    // However it came in front, the next beat lets go of the place, so closing
    // that agent later is not a way back to another machine nobody asked for.
    const beat = withTasks(raised, [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    expect(beat.elsewhere).toBeNull()
  })

  it('a status beat does not write the spot here over while you stand there', () => {
    const away = goElsewhere(here(), { machine: 'vps', project: 'tade' })
    const beat = withTasks(away, [
      { task: 'checkout/refunds', state: 'working', lane: 'checkout/refunds/agent' },
    ])
    expect(beat.spots.checkout?.focused).toBe('checkout/refunds')
    expect(elsewhereOf(beat)).toEqual({ machine: 'vps', project: 'tade' })
  })

  it('tells the orchestrator it is another machine’s, so a project here with the name is not taken for it', () => {
    expect(
      whereYouAre({
        project: 'checkout',
        agent: null,
        projects: ['checkout', 'tade'],
        elsewhere: { machine: 'vps', project: 'tade' },
      }),
    ).toBe("You are looking at tade on vps, another machine's Tade — not a project here.")
  })
})

describe('what of a server this window lists', () => {
  const marked = (id: string, mark: RemoteAgent['mark'], over: Partial<RemoteAgent> = {}) => ({
    ...agent(null),
    id,
    name: id,
    mark,
    counts: mark,
    ...over,
  })
  const project = (agents: RemoteAgent[]): RemoteProject => ({
    name: 'tade',
    title: null,
    agents,
    more: 0,
    rev: null,
    can: [],
    cannot: [],
  })

  it('lists what is running, waiting on a person, queued or parked, and never a stopped or finished task', () => {
    expect(listedThere(marked('a', 'working'))).toBe(true)
    expect(listedThere(marked('b', 'idle'))).toBe(true)
    expect(listedThere(marked('c', 'needs-you'))).toBe(true)
    expect(listedThere(marked('d', 'failed'))).toBe(true)
    expect(listedThere(marked('e', 'parked'))).toBe(true)
    expect(listedThere(marked('f', 'stopped', { queued: true, counts: 'queued' }))).toBe(true)
    expect(listedThere(marked('g', 'stopped', { parked: true }))).toBe(true)
    expect(listedThere(marked('h', 'stopped'))).toBe(false)
    expect(listedThere(marked('i', 'done'))).toBe(false)
  })

  it('hands back the same list for the same project and view, so the side is kept between frames', () => {
    const one = project([marked('a', 'working'), marked('b', 'stopped')])
    const view = { hidden: ['x'] }
    expect(shownThere(one, view)).toBe(shownThere(one, view))
    expect(shownThere(one, undefined).map((agent) => agent.id)).toEqual(['a'])
  })

  it('counts on a server’s tab only what it lists, and the finished as done', () => {
    const history = Array.from({ length: 849 }, (_, at) => marked(`old-${at}`, 'stopped'))
    const standing = remoteStanding(
      project([...history, marked('a', 'working'), marked('z', 'done')]),
    )
    expect(standing?.counts.stopped).toBe(0)
    expect(standing?.counts.working).toBe(1)
    expect(standing?.counts.done).toBe(1)
    expect(standing?.outstanding).toBe(1)
  })

  it('remembers what was hidden and closed per machine, and forgets a machine nothing differs on', () => {
    const state = withProjects(initialState(), ['checkout'])
    const hidden = hideThere(hideThere(state, 'tade', 't1'), 'tade', 't1')
    expect(hidden.there).toEqual({ tade: { hidden: ['t1'] } })
    expect(hiddenThere(hidden, 'tade')).toBe(1)
    expect(hiddenThere(hidden, 'lab')).toBe(0)
    const closed = toggleClosedThere(hidden, 'lab')
    expect(closed.there).toEqual({ tade: { hidden: ['t1'] }, lab: { closed: true } })
    expect(toggleClosedThere(closed, 'lab').there).toEqual({ tade: { hidden: ['t1'] } })
    expect(unhideThere(closed, 'tade').there).toEqual({ lab: { closed: true } })
  })
})

describe('a server’s project hidden here, and a server forgotten here', () => {
  const project = (name: string): RemoteProject => ({
    name,
    title: null,
    agents: [],
    more: 0,
    rev: null,
    can: [],
    cannot: [],
  })
  const machines = {
    here: 'this Mac',
    remotes: [
      server({ name: 'tade', projects: [project('tade'), project('hello')] }),
      server({ name: 'lab', projects: [project('hello')] }),
    ],
  }

  it('leaves a hidden project out of what is drawn, and only on its own server', () => {
    const state = hideProjectThere(withProjects(initialState(), ['checkout']), 'tade', 'hello')
    expect(state.there).toEqual({ tade: { projects: ['hello'] } })
    expect(hiddenProjectsThere(state, 'tade')).toBe(1)
    const left = withoutHidden(machines, state.there)
    expect(left.remotes.map((one) => one.projects.map((p) => p.name))).toEqual([
      ['tade'],
      ['hello'],
    ])
    // The same object for the same inputs, and the machines themselves where nothing is hidden.
    expect(withoutHidden(machines, state.there)).toBe(left)
    expect(withoutHidden(machines, {})).toBe(machines)
    expect(unhideProjectsThere(state, 'tade').there).toEqual({})
  })

  it('takes you back here when the project you stand in is hidden, or its server forgotten', () => {
    const standing = goElsewhere(withProjects(initialState(), ['checkout']), {
      machine: 'tade',
      project: 'hello',
    })
    const hidden = hideProjectThere(standing, 'tade', 'hello')
    expect(hidden.elsewhere).toBeNull()
    expect(hidden.project).toBe('checkout')
    const viewed = toggleClosedThere(standing, 'tade')
    const forgotten = forgetThere(viewed, 'tade')
    expect(forgotten.elsewhere).toBeNull()
    expect(forgotten.there).toEqual({})
    // Another server's project is left where it was.
    expect(forgetThere(standing, 'lab').elsewhere).toEqual(standing.elsewhere)
  })
})
