import type { TadeEvent } from '@tade/core/events'
import { afterGates, gateHolds, gatesFrom } from '@tade/core/gate'
import { todosFrom } from '@tade/core/todos'
import type { TodosAway, TodosJob } from './journal-away.ts'

// The to-dos as the reading thread folds them (`journal-thread.ts`): past their
// gates, as of the time it was asked.

export function todosOf(events: readonly TadeEvent[], job: TodosJob): TodosAway {
  const gates = new Map(job.gated)
  const gated = (project: string) => gates.get(project) ?? null
  const lapses = [...gatesFrom(events, gated).values()].flatMap((one) =>
    one.until !== null && gateHolds(one, job.now) ? [one.until] : [],
  )
  return {
    items: todosFrom(afterGates(events, job.now, gated).events),
    until: lapses.length === 0 ? null : Math.min(...lapses),
  }
}
