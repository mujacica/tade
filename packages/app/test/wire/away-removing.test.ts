import type { Task, Workspace } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { awayCollections } from '../../src/away.ts'
import { type Beatable, beatParts, shownWorld } from '../../src/wire/web-beat.ts'

// A status look taken during a removal still contains the task. The away
// projection must use the window's shown list instead, or the row comes back
// on every paired device until the removal finishes.

const task = (id: string): Task =>
  ({
    id,
    project: 'app',
    branch: 'main',
    worktree: '/nowhere',
    created: '2026-12-22T08:00:00.000Z',
    state: 'review',
    reason: 'finished',
    stalled: false,
    git: null,
    agents: [],
    lanes: [],
  }) as unknown as Task

const world: Workspace = {
  generatedAt: '2026-12-22T09:00:00.000Z',
  projects: [
    {
      name: 'app',
      root: '/nowhere',
      brief: null,
      untracked: [],
      tasks: [task('app/removing'), task('app/kept')],
    },
  ],
  elsewhere: [],
  warnings: [],
} as unknown as Workspace

const live: Beatable = {
  rootLines: [],
  overrideLines: [],
  pending: [],
  seenActions: () => null,
  spendToday: () => null,
  queued: [],
  queueFacts: () => ({ tasks: new Map(), finished: new Map(), events: [], now: 0 }),
  notes: () => [],
  tasks: [],
  titles: {},
  plans: [],
  machineUpSince: null,
  spendSince: null,
  checks: null,
}

describe('a removal in the away projection', () => {
  it('leaves a task out while Live hides it, without changing the status look', () => {
    const shown = shownWorld(world, new Set(['app/removing']))
    const rows = awayCollections(beatParts(live, shown, () => ({ how: null, why: 'none' })))
    expect(rows.tasks.map((one) => one.id)).toEqual(['app/kept'])
    expect(world.projects[0]?.tasks.map((one) => one.id)).toEqual(['app/removing', 'app/kept'])
  })

  it('keeps the same world when nothing is hidden', () => {
    expect(shownWorld(world, new Set())).toBe(world)
    expect(shownWorld(world, new Set(['app/elsewhere']))).toBe(world)
  })

  it('keeps a task the window has no snapshot of yet, since only a removal hides one', () => {
    const rows = awayCollections(
      beatParts(live, shownWorld(world, new Set()), () => ({ how: null, why: 'none' })),
    )
    expect(rows.tasks.map((one) => one.id)).toEqual(['app/removing', 'app/kept'])
  })

  it('reads a hidden row’s waiting bit from the whole look for its removal re-check', () => {
    const rows = awayCollections(
      beatParts(
        {
          ...live,
          tasks: [],
          pending: [
            { requestId: 'req_1', task: 'app/removing', tool: 'Bash', summary: 'npm test', at: 0 },
          ],
        },
        world,
        () => ({ how: null, why: 'none' }),
      ),
    )
    expect(rows.tasks.find((one) => one.id === 'app/removing')?.question).toBe(true)
  })
})
