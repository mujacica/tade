import { STOPPED_READS, type Stops, stoppedIn, stopStep, type TadeEvent } from '@tade/core'
import type { EventStore } from './events.ts'

// Which agents were stopped on purpose, folded from the journal (`stopStep`): what status reads so
// that one stopped before it changed anything is not a failure. Read back once, then kept by a
// subscription, never a timer.

export class StoppedAgents {
  private readonly stops: Stops = new Map()
  /** The answer, kept until a line changes it: every lane asks at every look. */
  private stopped: ReadonlySet<string> | null = null
  private stop: (() => void) | null = null

  /** Read the journal's lines back, and take each written from now on. */
  async open(log: EventStore): Promise<void> {
    if (this.stop) return
    // Lines written while the journal is read are taken after it, in order.
    let since: TadeEvent[] | null = []
    this.stop = log.subscribe(
      (event) => {
        if (since) since.push(event)
        else this.step(event)
      },
      { types: [...STOPPED_READS] },
    )
    try {
      for (const event of await log.read({ types: [...STOPPED_READS] })) this.step(event)
    } finally {
      for (const event of since) this.step(event)
      since = null
    }
  }

  private step(event: TadeEvent): void {
    const task = event.task ?? ''
    const was = this.stops.get(task)
    stopStep(this.stops, event)
    if (this.stops.get(task) !== was) this.stopped = null
  }

  close(): void {
    this.stop?.()
    this.stop = null
  }

  /** Every task whose agent was stopped and has not been started since. */
  tasks(): ReadonlySet<string> {
    this.stopped ??= stoppedIn(this.stops)
    return this.stopped
  }
}
