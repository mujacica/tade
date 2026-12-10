import { describe, expect, it } from 'vitest'
import { whereYouAre } from '../src/inbox.ts'
import {
  ageThere,
  elsewhereOf,
  goElsewhere,
  type Machine,
  NO_DETAIL,
  type RemoteAgent,
} from '../src/machines.ts'
import { focusTask, initialState, selectProject, withProjects, withTasks } from '../src/model.ts'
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
