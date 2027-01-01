import { everyRow } from '../src/assets/next/folds.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import type { SnapshotInput } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { desk, NOW, project, queued, reach, task } from './fixtures.ts'

// One made-up project, `app`, with a queue and agents that wait on each other, put through the
// projection a phone gets: what the tests of a plan and its pictures draw.

type Item = Parameters<typeof queued>[0]

/** One project, `app`, with this queue and these agents, and nothing else. */
export function only(items: Item[], agents: Parameters<typeof task>[0][] = []) {
  const store = emptyStore()
  const input: Partial<SnapshotInput> = {
    projects: [
      project({
        name: 'app',
        title: '',
        desk: desk({ queue: { paused: null, changes: 0 }, limit: 2, running: agents.length }),
      }),
    ],
    tasks: [
      ...items.map((one) =>
        task({
          id: one?.task ?? '',
          // Named by its id: a title would be drawn in its place.
          title: '',
          project: one?.project ?? 'app',
          state: 'queued',
          lane: 'none',
          agents: 0,
          queue: 'ready',
          parked: false,
          can: [],
          cannot: [],
        }),
      ),
      ...agents.map((one) => task({ project: 'app', title: '', ...one })),
    ],
    queue: items.map((one, place) =>
      queued({ project: 'app', place, order: null, waitsOn: [], ...one }),
    ),
  }
  applySnapshot(store, projector(deskInput({ reach: reach(), ...input }), NOW).snapshot())
  const rows = everyRow(store)
  return { store, rows, input }
}

export const ready = (name: string, over: Partial<NonNullable<Item>> = {}) => ({
  task: `app/${name}`,
  state: { kind: 'ready' as const },
  ...over,
})
export const waits = (name: string, on: string[], why: Record<string, string> = {}) => ({
  task: `app/${name}`,
  state: { kind: 'waiting' as const, on: on.map((one) => `app/${one}`) },
  waitsOn: on.map((one) => ({ task: `app/${one}`, why: why[one] ?? '' })),
})

/** A started agent, with what it had waited on. */
export const agent = (
  name: string,
  on: string[] = [],
  over: Parameters<typeof task>[0] = {},
): NonNullable<Parameters<typeof task>[0]> => ({
  id: `app/${name}`,
  state: 'working',
  mark: 'working',
  lane: 'running',
  question: false,
  waitsOn: on.map((one) => ({ task: `app/${one}`, why: `after ${one}` })),
  ...over,
})
