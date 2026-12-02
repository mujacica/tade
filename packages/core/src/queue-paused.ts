import type { TadeEvent } from './events.ts'
import { linesTyped, ownOf } from './lines-index.ts'

// Who paused a project's whole queue, and when: the line `queue.ts` reads a
// pause off, read again for what a person is told about it. Out of `queue.ts`,
// which says only whether one holds and is at the size a file is allowed to be.

/** A project's whole queue as the journal's pauses and resumes say. */
export interface WholeQueue {
  /** The pause that holds it now: who, when, and whether it was every project's; null where none does. */
  paused: { by: string; at: string; everywhere: boolean } | null
  /**
   * How many times it was paused or resumed, whoever by: its generation, which
   * tells a replayed pause from a fresh one. A fold, never a tally.
   */
  changes: number
}

/** A project's whole queue, out of this machine's own lines (`queuePaused`'s rule). */
export function wholeQueue(events: readonly TadeEvent[], project: string): WholeQueue {
  let paused: WholeQueue['paused'] = null
  let changes = 0
  for (const event of linesTyped(ownOf(events), 'queue_changed')) {
    if (event.detail.all !== true) continue
    const scope = event.detail.project
    if (typeof scope === 'string' && scope !== project) continue
    const change = event.detail.change
    if (change !== 'pause' && change !== 'resume') continue
    changes += 1
    paused =
      change === 'resume'
        ? null
        : {
            by: typeof event.detail.by === 'string' ? event.detail.by : '',
            at: event.ts,
            everywhere: typeof scope !== 'string',
          }
  }
  return { paused, changes }
}
