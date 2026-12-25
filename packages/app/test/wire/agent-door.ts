import type { TadeEvent } from '@tade/core'
import { toldAnything } from '@tade/workbench'
import { type AbleFacts, anotherActs } from '../../src/away.ts'
import type { AgentDoors } from '../../src/wire/web-lifecycle.ts'

// A stand-in for `Agents.tellReopening` that is never kinder than it: it
// decides by the real door's own rules, in its order, over a journal and lanes
// the test writes — a running agent is told; a stopped one is opened again
// only where the journal says it was told something before (`toldAnything`,
// the workbench's rule, over its `run_started` and `turn_started` lines);
// nowhere to work is `nowhere`, and one being opened already is `busy`.
// Nothing here answers "yes" because a test wanted one: write the journal.

/** What the door reads, as the test sets it. */
export interface DoorWorld {
  /** The journal: what `toldAnything` is asked of, a task's own lines only. */
  heard: TadeEvent[]
  /** Tasks with a run now, which are told rather than opened. */
  running: Set<string>
  /** Tasks the window knows where they work. */
  worktrees: Set<string>
  /** Tasks being opened already. */
  opening: Set<string>
}

/** One message the door took, and what it did with it. */
export interface DoorSaid {
  task: string
  message: string
  by: string | null
  came: 'told' | 'reopened'
}

export function doorWorld(over: Partial<DoorWorld> = {}): DoorWorld {
  return { heard: [], running: new Set(), worktrees: new Set(), opening: new Set(), ...over }
}

/** A journal line, as the workbench writes one. */
export function heardLine(type: string, task: string, detail: Record<string, unknown> = {}) {
  return { seq: 0, ts: '2026-12-24T10:00:00Z', type, task, detail } as unknown as TadeEvent
}

/** The door over `world`, writing down what it took in `said`. */
export function agentDoor(world: DoorWorld, said: DoorSaid[]): Pick<AgentDoors, 'tellReopening'> {
  return {
    async tellReopening(task, message, by) {
      if (world.running.has(task)) {
        said.push({ task, message, by, came: 'told' })
        return 'told'
      }
      const heard = world.heard.filter(
        (one) => one.task === task && (one.type === 'run_started' || one.type === 'turn_started'),
      )
      if (!toldAnything(heard)) return 'untold'
      if (!world.worktrees.has(task)) return 'nowhere'
      if (world.opening.has(task)) return 'busy'
      world.running.add(task)
      said.push({ task, message, by, came: 'reopened' })
      return 'reopened'
    },
  }
}

/**
 * Whether sending to `task` would open it again, by the same rules: what the
 * page's `reopen` says before the press (`ableOn`'s `reopens`) — stopped, told
 * before, and somewhere to work.
 */
export function wouldReopen(world: DoorWorld, task: string): boolean {
  const heard = world.heard.filter(
    (one) => one.task === task && (one.type === 'run_started' || one.type === 'turn_started'),
  )
  return !world.running.has(task) && toldAnything(heard) && world.worktrees.has(task)
}

/**
 * What the window's Send asks before the door (`sendRefused`), over `world`:
 * nothing of one running, which is told and not opened; of one stopped, the
 * real rule (`anotherActs`, the half of `reopens` the door does not ask) over
 * what the test says of its task beside the journal.
 */
export function refusedOver(
  world: DoorWorld,
  over: Partial<Pick<AbleFacts, 'queue' | 'origin' | 'parked' | 'finished'>> = {},
) {
  return (task: string): string | null =>
    world.running.has(task)
      ? null
      : anotherActs({ queue: '', origin: 'you', parked: false, finished: false, ...over })
}
