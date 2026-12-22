import {
  type AgentSignal,
  type AgentWaits,
  type EventFilter,
  noAgentWaits,
  type TadeEvent,
  type Unsubscribe,
  WAIT_READS,
  waitingSignal,
  waitOpen,
  waitStep,
} from '@tade/core'

// Which agents are in a `tade_wait`, for the look at status (core's `waits.ts`
// has the why).
//
// An agent that waits ends its turn, and an agent between turns with nothing
// up reads "waiting for you" — so one that asked to be woken at 17:12 was
// drawn as waiting on the person until 17:12 (2026-12-22). Its state reads the
// wait instead (`AgentSignal.waiting`), through the same liveness the window,
// Away and the orchestrator's status all take, so they say the same thing.
//
// Subscribed before the read, so a line written during it is not missed, and
// folded in journal order: a line heard twice changes nothing a fold of the
// same lines would not.

/** What a journal must offer: a read and a subscription to its lines. */
export interface WaitLines {
  read(filter: EventFilter): Promise<TadeEvent[]>
  subscribe(handler: (event: TadeEvent) => void, filter: EventFilter): Unsubscribe
}

export class OpenWaits {
  private readonly waits: AgentWaits = noAgentWaits()
  private stop: Unsubscribe | null = null
  /** Lines heard while the journal was being read, folded after it. */
  private early: TadeEvent[] | null = []

  /** Read the journal's waits once and keep each line written from now on. */
  async open(log: WaitLines): Promise<void> {
    if (this.stop) return
    this.stop = log.subscribe(
      (event) => {
        if (this.early) this.early.push(event)
        else waitStep(this.waits, event)
      },
      { types: [...WAIT_READS] },
    )
    const lines = await log.read({ types: [...WAIT_READS] })
    const seen = new Set(lines.map((one) => one.seq))
    for (const line of lines) waitStep(this.waits, line)
    for (const line of this.early ?? []) if (!seen.has(line.seq)) waitStep(this.waits, line)
    this.early = null
  }

  close(): void {
    this.stop?.()
    this.stop = null
  }

  /** The wait a task's agent is in at `now`, as its signal carries it; undefined for none. */
  of(task: string, now: number): AgentSignal['waiting'] | undefined {
    const wait = waitOpen(this.waits, task, now)
    return wait ? waitingSignal(wait) : undefined
  }
}
