import { STOPPED_READS, type Stops, stoppedIn, stopStep } from '@tade/core'
import type { EventStore } from './events.ts'

// Which agents were stopped on purpose, folded from the journal (`stopStep`): what status reads so
// that one stopped before it changed anything is not a failure. Read back once, then kept by a
// subscription, never a timer.

export class StoppedAgents {
  private readonly stops: Stops = new Map()
  private stop: (() => void) | null = null

  /** Read the journal's lines back, and take each written from now on. */
  async open(log: EventStore): Promise<void> {
    if (this.stop) return
    // Lines written while the journal is read are taken after it, in order.
    let since: Parameters<typeof stopStep>[1][] | null = []
    this.stop = log.subscribe(
      (event) => {
        if (since) since.push(event)
        else stopStep(this.stops, event)
      },
      { types: [...STOPPED_READS] },
    )
    try {
      for (const event of await log.read({ types: [...STOPPED_READS] })) stopStep(this.stops, event)
    } finally {
      for (const event of since) stopStep(this.stops, event)
      since = null
    }
  }

  close(): void {
    this.stop?.()
    this.stop = null
  }

  /** Every task whose agent was stopped and has not been started since. */
  tasks(): ReadonlySet<string> {
    return stoppedIn(this.stops)
  }
}
