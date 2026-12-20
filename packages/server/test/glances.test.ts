import type { Glance, GlanceProject, GlanceQueued, GlanceTask } from '@tade/protocol/glance'
import { describe, expect, it } from 'vitest'
import { Glances, NOBODY_GLANCING } from '../src/glances.ts'
import { mayRead, setGrant } from '../src/grants.ts'
import type { People } from '../src/home.ts'

const project = (name: string): GlanceProject => ({
  name,
  open: true,
  tasks: 1,
  wantsYou: 0,
  working: 1,
  queued: 1,
  limit: null,
  paused: null,
})

const task = (name: string, project: string): GlanceTask => ({
  task: name,
  project,
  title: null,
  mark: 'working',
  reason: 'its agent is working',
  wantsYou: false,
  question: false,
  stalled: false,
  parked: false,
  checks: 'unknown',
  approval: null,
  asked: null,
  movedAt: null,
  rev: 'r1',
})

const queued = (name: string, project: string): GlanceQueued => ({
  task: name,
  project,
  state: { kind: 'ready' },
  order: null,
  place: 1,
  waitsOn: [],
})

const everything: Glance = {
  projects: [project('app'), project('payments')],
  projectsMore: 0,
  tasks: [task('app/fix', 'app'), task('payments/fix', 'payments')],
  tasksMore: 0,
  queue: [queued('app/next', 'app'), queued('payments/next', 'payments')],
  queueMore: 0,
}

describe('a glance is held to its person grants', () => {
  // The owner restricts payments to `u_2`; `u_3`'s Tade, like every user's, reads it all.
  const team: People = {
    users: [
      { id: 'u_1', role: 'owner' },
      { id: 'u_2', role: 'member' },
      { id: 'u_3', role: 'member' },
    ],
  }
  const people = setGrant(team, 'team', 'u_1', 'payments', 'u_2', 'read').people
  const glances = new Glances({
    mayRead: (user, name) => mayRead(people, 'team', user, name),
  })
  glances.hold('u_2', async () => everything)
  glances.hold('u_3', async () => everything)

  it('names, counts and queues no project restricted to others', async () => {
    const said = (await glances.glance('u_3')) as Glance
    expect(said.projects.map((one) => one.name)).toEqual(['app'])
    expect(said.tasks.map((one) => one.task)).toEqual(['app/fix'])
    expect(said.queue.map((one) => one.task)).toEqual(['app/next'])
  })

  it('says everything a granted user may read', async () => {
    const said = (await glances.glance('u_2')) as Glance
    expect(said.projects.map((one) => one.name)).toEqual(['app', 'payments'])
    expect(said.tasks).toHaveLength(2)
    expect(said.queue).toHaveLength(2)
  })

  it('still says why in words when nobody holds the glance', async () => {
    expect(await glances.glance('u_4')).toBe(NOBODY_GLANCING)
  })
})
