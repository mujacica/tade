import { TURN_WHY_READS, type TurnWhys, turnWhyStep } from '@tade/core'
import type { EventStore } from './events.ts'

// Why each agent's last turn ended other than by itself, folded from the journal (`turnWhyStep`):
// what status says in place of "turn ended". Read back once, then kept by a subscription.

export class TurnWhyFacts {
  private readonly whys: TurnWhys = new Map()
  private stop: (() => void) | null = null

  /** Read the journal's lines back, and take each written from now on. */
  async open(log: EventStore): Promise<void> {
    if (this.stop) return
    // Lines written while the journal is read are taken after it, in order.
    let since: Parameters<typeof turnWhyStep>[1][] | null = []
    this.stop = log.subscribe(
      (event) => {
        if (since) since.push(event)
        else turnWhyStep(this.whys, event)
      },
      { types: [...TURN_WHY_READS] },
    )
    try {
      for (const event of await log.read({ types: [...TURN_WHY_READS] }))
        turnWhyStep(this.whys, event)
    } finally {
      for (const event of since) turnWhyStep(this.whys, event)
      since = null
    }
  }

  close(): void {
    this.stop?.()
    this.stop = null
  }

  of(task: string): string | undefined {
    return this.whys.get(task)
  }
}
