import {
  type Conflict,
  conflictKey,
  conflictsToTell,
  type Queued,
  sameOrInside,
  type Task,
  whoYields,
} from '@tade/core'
import {
  type ConflictTold,
  conflictGoneSays,
  conflictLine,
  conflictsNews,
  conflictsSay,
} from '../queue.ts'
import type { Wiring } from './context.ts'

// The conflict forecast, told: what status found would collide (core's
// `conflicts.ts`, looked at in `status/src/conflicts.ts`), said to the
// orchestrator once per collision, with the call that answers it, and every
// collision one look found in a project in one message (`conflictsSay`).
//
// On the queue's pass, because it is the same kind of thing as a hold — a
// reason somebody has to decide something about work — and the same person
// decides it (`queue.holds`). Work its base has moved under, and two agents
// with hunks in one file, are told now (`tell`), after the orchestrator's turn:
// they asked for it to be resolved without them, and news waits for somebody to
// speak.
//
// **Two branches that would collide are news.** Nothing is wrong until one of
// them lands, and then the other is told as `base`. Every `tell` is a turn that
// reads the whole conversation again: over two days 175 were for a pair, and
// 165 of those ended with nothing done. News goes with the next `tell` too, so
// an agent that finishes brings it along.
//
// Written down as a
// `conflict_forecast` line before it is told, so a window opened again does not
// tell it again; a collision that has gone is written down too, so the next
// time it appears it is news. Evidence may only ever tell or hold: nothing here
// starts, stops or changes any work.

/** What telling needs from the rest of the window. */
export interface ForecastDeps {
  /** Tell the orchestrator now rather than with the next thing said to it: a turn of its own. */
  tell(text: string, project: string): Promise<void>
  /** Something it has not heard yet: it goes with the next thing said. */
  news(said: string, project: string): void
  /** A line in the conversation, where you would look for it. */
  said(text: string, project?: string): void
}

export class Forecast {
  private readonly wire: Wiring
  private readonly deps: ForecastDeps
  /**
   * What this window has written down, by collision: its files. The journal
   * says the same once the line comes back from it, and this is what stops the
   * pass in between telling it twice.
   */
  private readonly written = new Map<string, string | null>()
  /** Why the last forecast could not be written down or told, once said; null while it can. */
  private trouble: string | null = null

  constructor(wire: Wiring, deps: ForecastDeps) {
    this.wire = wire
    this.deps = deps
  }

  /**
   * Tell what is new in the last look's forecast, and write down what has gone.
   * Never throws: what stops it is said once, in the conversation. What it could
   * not write down the next pass tries again, and what it wrote down and could
   * not tell goes as news — nothing it could not tell is counted as told.
   */
  async look(): Promise<void> {
    try {
      await this.tellNew()
    } catch (err) {
      this.troubled(err)
    }
  }

  private async tellNew(): Promise<void> {
    const live = this.wire.live
    const world = live?.world
    if (!live || !world) return
    const { events, finished } = live.queueFacts()
    for (const project of world.projects) {
      // Finished, and not started again since: its agent at work makes it live.
      const over = new Set(
        project.tasks
          .filter((task) => finished.has(task.id) && task.state !== 'working')
          .map((task) => task.id),
      )
      const { tell, gone } = conflictsToTell(project.name, project.conflicts, events, over)
      for (const conflict of gone) {
        if (!(await this.write(project.name, conflict, true))) continue
        this.deps.news(conflictGoneSays(conflict), project.name)
      }
      const all: { conflict: Conflict; told: ConflictTold }[] = []
      for (const conflict of tell) {
        if (!(await this.write(project.name, conflict, false))) continue
        this.deps.said(conflictLine(conflict), project.name)
        all.push({ conflict, told: this.told(conflict, project.tasks, live.queued) })
      }
      const pairs = all.filter(({ conflict }) => conflict.kind === 'branches')
      if (pairs.length > 0) this.deps.news(conflictsNews(pairs), project.name)
      const now = all.filter(({ conflict }) => conflict.kind !== 'branches')
      if (now.length > 0) {
        const says = conflictsSay(now)
        void this.deps.tell(says, project.name).catch((err) => {
          // Written down above, so no later pass tells it again: kept, or lost.
          this.deps.news(says, project.name)
          this.troubled(err, ', so it goes with the next thing you say')
        })
      }
    }
  }

  /** What only the window knows of a collision: who it is to, their branches, the queue. */
  private told(
    conflict: Conflict,
    tasks: readonly Task[],
    queued: readonly Queued[],
  ): ConflictTold {
    const byId = new Map(tasks.map((task) => [task.id, task]))
    const { yields, keeps } = whoYields(conflict, byId)
    const touches = (item: Queued) =>
      item.start.touches.some((path) => conflict.files.some((file) => sameOrInside(file, path)))
    return {
      holds: this.wire.opts.config.queue.holds,
      yields,
      keeps,
      branches: new Map(tasks.flatMap((task) => (task.branch ? [[task.id, task.branch]] : []))),
      queued: queued
        .filter(
          (item) =>
            !conflict.tasks.includes(item.task) &&
            touches(item) &&
            !item.start.after.some((dep) => dep.task === keeps),
        )
        .map((item) => item.task)
        .sort(),
    }
  }

  /** Write the line once; false where this window already has, or it would not write. */
  private async write(project: string, conflict: Conflict, gone: boolean): Promise<boolean> {
    const key = `${project}\0${conflictKey(conflict)}`
    const files = gone ? null : conflict.files.join('\0')
    if (this.written.has(key) && this.written.get(key) === files) return false
    const line = {
      type: 'conflict_forecast' as const,
      task: conflict.tasks[0] ?? null,
      detail: {
        project,
        kind: conflict.kind,
        tasks: conflict.tasks,
        ...(conflict.base ? { base: conflict.base } : {}),
        files: conflict.files,
        ...(gone ? { gone: true } : {}),
      },
    }
    try {
      await this.wire.opts.client.log.append(line)
    } catch (err) {
      this.troubled(err)
      return false
    }
    this.written.set(key, files)
    this.trouble = null
    return true
  }

  /** Say what went wrong, once for as long as it keeps going wrong the same way. */
  private troubled(err: unknown, after = ''): void {
    const why = err instanceof Error ? err.message : String(err)
    if (why === this.trouble) return
    this.trouble = why
    this.deps.said(`could not tell the orchestrator about work that would collide: ${why}${after}`)
  }
}
