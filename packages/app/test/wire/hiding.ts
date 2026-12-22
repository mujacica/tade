import type { TaskSnapshot } from '../../src/model.ts'

/**
 * What a stubbed `Live` needs for removing agents (`Agents.removeAll`): the
 * last look's tasks, and the ones taken off it while they are removed —
 * `hide`, `removed` and `unhide` as `Live` has them, its rule kept: one that
 * went stays off until a look no longer lists it.
 */
export function hiding(looked: () => TaskSnapshot[]) {
  const hidden = new Map<string, boolean>()
  return {
    get tasks(): TaskSnapshot[] {
      const listed = looked()
      const there = new Set(listed.map((one) => one.task))
      for (const [task, went] of hidden) if (went && !there.has(task)) hidden.delete(task)
      return listed.filter((one) => !hidden.has(one.task))
    },
    hide: (tasks: readonly string[]) => {
      for (const task of tasks) hidden.set(task, false)
    },
    removed: (tasks: readonly string[]) => {
      for (const task of tasks) if (hidden.has(task)) hidden.set(task, true)
    },
    unhide: (tasks: readonly string[]) => {
      for (const task of tasks) hidden.delete(task)
    },
  }
}
