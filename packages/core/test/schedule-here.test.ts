import { describe, expect, it } from 'vitest'
import { HERE } from '../src/chat.ts'
import { hereProblem, nothingStarted, Schedule } from '../src/schedule.ts'
import { runLanding } from '../src/threads.ts'

// A schedule that is nobody's project (THREADS-FLOW.md §4.6, §8 row B.1):
// `project: 'here'` runs where thread agents run — an ask with no project, an
// agent as a thread agent in a thread of its own each run — and a watch, which
// looks at a repository, never.

const DUE = Date.parse('2026-12-28T08:00:00.000Z')
const disk = {
  id: 'disk',
  name: 'Disk check',
  project: HERE,
  said: 'check my disk every morning',
  when: { every: 'day', times: ['08:00'] },
  does: { kind: 'ask' as const, prompt: 'How much disk is free?' },
  created: '2026-12-01T08:00:00.000Z',
}

describe('a schedule with no project', () => {
  it('may ask, or start an agent with no done rule or size, but never watch', () => {
    expect(Schedule.safeParse(disk).success).toBe(true)
    expect(Schedule.safeParse({ ...disk, does: { kind: 'agent', prompt: 'df -h' } }).success).toBe(
      true,
    )
    const refused = (does: unknown, posts?: unknown) =>
      Schedule.safeParse({ ...disk, does, ...(posts ? { posts } : {}) }).error?.issues[0]?.message
    expect(refused({ kind: 'watch', watch: 'sentry.new-errors' })).toMatch(
      /a watch looks at a project/,
    )
    expect(refused({ kind: 'agent', prompt: 'df -h', done: 'said' })).toMatch(/no done rule/)
    expect(refused({ kind: 'agent', prompt: 'df -h', size: 'small' })).toMatch(/no size/)
    expect(refused({ kind: 'agent', prompt: 'df -h' }, { thread: 'topic:k7f2' })).toMatch(
      /a thread of its own/,
    )
    expect(refused({ kind: 'agent', prompt: 'df -h' }, { thread: 'new' })).toBeUndefined()
  })

  it('asks nothing of a schedule in a project', () => {
    expect(
      hereProblem({ project: 'tade', does: { kind: 'agent', prompt: 'x', done: 'said' } }),
    ).toBeNull()
  })

  it('is never closed, since it is nobody’s', () => {
    expect(nothingStarted(HERE, [])).toBeNull()
    expect(nothingStarted('tade', [])).toBe('tade is not open, so nothing was started')
  })

  it('posts in #tade-here where it says nowhere, and where it says otherwise', () => {
    expect(runLanding(disk, DUE)).toEqual({ thread: 'run:disk', home: 'channel:tade-here' })
    expect(runLanding({ ...disk, posts: { thread: 'new' } }, DUE)).toEqual({
      thread: 'run:disk:2026-12-28T08:00:00Z',
      home: 'channel:tade-here',
    })
    expect(runLanding({ ...disk, posts: { place: 'channel:disk' } }, DUE)).toEqual({
      thread: 'run:disk',
      home: 'channel:disk',
    })
  })
})
