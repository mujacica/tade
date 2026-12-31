import type { TadeEvent } from './events.ts'
import { clipped } from './overrun.ts'
import { endedOnLimit } from './rate-limited.ts'
import { LIMITED_REASON } from './state.ts'

// Why each agent's last turn ended other than by itself: it failed, and the error, or it was
// paused at its time limit. "Turn ended with 3 uncommitted files" was said of an agent a 429 had
// cut off mid-edit, which reads as work somebody has to look at.

export const TURN_WHY_READS = [
  'turn_started',
  'turn_done',
  'agent_paused',
  'run_started',
  'task_removed',
] as const

/** By task, what its state says in place of "turn ended". */
export type TurnWhys = Map<string, string>

export const PAUSED_REASON = 'paused at its time limit'

/** How much of an error a state's reason carries: it is drawn on one line. */
const WHY_MOST = 160

/** One line taken into why each task's last turn ended. */
export function turnWhyStep(whys: TurnWhys, event: TadeEvent): void {
  const { task, detail } = event
  if (!task) return
  switch (event.type) {
    case 'agent_paused':
      whys.set(task, PAUSED_REASON)
      return
    case 'turn_done': {
      if (detail.status !== 'error') return
      const why = typeof detail.why === 'string' ? clipped(detail.why, WHY_MOST) : ''
      const failed = endedOnLimit(event) ? LIMITED_REASON : 'turn failed'
      whys.set(task, why ? `${failed}: ${why}` : failed)
      return
    }
    case 'turn_started':
    case 'run_started':
    case 'task_removed':
      whys.delete(task)
  }
}

export function turnWhysFrom(events: readonly TadeEvent[]): TurnWhys {
  const whys: TurnWhys = new Map()
  for (const event of events) turnWhyStep(whys, event)
  return whys
}
