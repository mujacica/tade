import { capSays, STUCK_READS, type Stuck, stuckFrom, stuckSays, type TadeEvent } from '@tade/core'
import type { EventStore } from './events.ts'

// Every task's turns and Tade's refusals, as the journal has them, folded into where each stands
// (`stuckFrom`): what status reads as a task's reason (`stucks`), and the window's healing acts on
// (`app/src/wire/stuck.ts`). Read back once and kept by a subscription, never a timer.

/** How many of each task's lines are kept: the answer reads its newest turns and refusals. */
const KEPT = 200

export class Stucks {
  private readonly lines = new Map<string, TadeEvent[]>()
  private stop: (() => void) | null = null

  /** Read the journal's lines back, and keep each written from now on. */
  async open(log: EventStore): Promise<void> {
    this.stop ??= log.subscribe((event) => this.take(event), { types: [...STUCK_READS] })
    for (const event of await log.read({ types: [...STUCK_READS], limit: 20_000 })) this.take(event)
  }

  close(): void {
    this.stop?.()
    this.stop = null
  }

  take(event: TadeEvent): void {
    if (!event.task) return
    const lines = this.lines.get(event.task) ?? []
    if (lines.some((one) => one.seq === event.seq)) return
    lines.push(event)
    lines.sort((a, b) => a.seq - b.seq)
    if (lines.length > KEPT * 2) lines.splice(0, lines.length - KEPT)
    this.lines.set(event.task, lines)
  }

  of(task: string): Stuck {
    return stuckFrom(this.lines.get(task) ?? [])
  }

  /** Every task that cannot get on, and its state's reason. */
  reasons(): Map<string, string> {
    const out = new Map<string, string>()
    for (const task of this.lines.keys()) {
      const stuck = this.of(task)
      if (stuck.kind === 'capped') out.set(task, capSays(stuck.cap))
      else if (stuck.kind === 'unresumable') out.set(task, stuckSays(stuck))
    }
    return out
  }
}
