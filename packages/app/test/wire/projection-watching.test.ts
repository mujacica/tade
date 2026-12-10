import type { Workspace } from '@tade/core'
import { projector, reachOf, SnapshotSchema } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { awayCollections } from '../../src/away.ts'
import { type Beatable, beatParts } from '../../src/wire/web-beat.ts'

// What this machine's projection says it watches: each project's outside
// watches on its row, to every device that reads the project.

describe('what this machine’s projection says it watches', () => {
  const NOW = Date.parse('2026-10-17T10:00:00.000Z')
  const world = {
    generatedAt: new Date(NOW).toISOString(),
    projects: [
      { name: 'app', root: '/nowhere', brief: null, untracked: [], tasks: [] },
      { name: 'web', root: '/elsewhere', brief: null, untracked: [], tasks: [] },
    ],
    elsewhere: [],
    toolServers: { looked: true, alive: 0 },
    warnings: [],
  } as unknown as Workspace
  const live: Beatable = {
    rootLines: [],
    overrideLines: [],
    pending: [],
    seenActions: () => null,
    spendToday: () => ({ byTask: {} }),
    queued: [],
    queueFacts: () => ({ tasks: new Map(), finished: new Map(), events: [], now: NOW }),
    notes: () => [],
    plans: [],
    titles: {},
    tasks: [],
    machineUpSince: null,
    spendSince: null,
    checks: null,
    watching: new Map([['app', ['review.branch-checks', 'sentry.new-errors']]]),
  }

  it('carries each project’s outside watches on its row, to every device that reads the project', () => {
    const made = awayCollections(beatParts(live, world, () => ({ how: null, why: 'none' })))
    const reach = reachOf({ id: 'aaaaaaaaaaaaaaaa' })
    const snapshot = projector(
      { ...made, talk: null, reach, lifetime: { epoch: 'e', rev: 0, openedAt: NOW } },
      NOW,
    ).snapshot()
    // The strict schema is the allow-list: a field it does not name is a failure.
    expect(SnapshotSchema.parse(snapshot).projects.map((one) => [one.name, one.watching])).toEqual([
      ['app', ['review.branch-checks', 'sentry.new-errors']],
      ['web', []],
    ])
  })
})
