import { randomUUID } from 'node:crypto'
import {
  type AgentWaits,
  type AgentWake,
  heldQuestion,
  noAgentWaits,
  pastUnattended,
  type TadeEvent,
  WAIT_READS,
  waitStep,
  wakesDue,
  wokenSays,
} from '@tade/core'
import { type Wiring, why } from './context.ts'
import { inSlices } from './in-slices.ts'

// Agents that wait instead of polling, woken (core's `waits.ts` has the why).
//
// The heart hands every journal line in (`heard`) and beats it on the look.
// The first beat reads the journal for every line the fold needs, once, so a
// wait written before this window opened is still woken; after that it lives
// on the lines as they arrive. A wake that is due is written first
// (`agent_woken`), then said: to the agent, opened again where it left off
// if its lane is gone, or — past `agents.unattended_turns` wakes in a row with
// nobody in between — put to the person as a question in the Inbox, which
// their answer settles and starts the count again.
//
// One wake at a time per task, and one beat at a time.

/** Who the held question is asked by: Tade, on the agent's behalf. */
const ASKED_BY = 'agent'

export class AgentWaitsWire {
  private readonly wire: Wiring
  private readonly waits: AgentWaits
  /** Lines heard before the journal was read, folded after it. */
  private early: TadeEvent[] | null = []
  private reading: Promise<void> | null = null
  /**
   * Waits this window woke, by id: never woken twice, however many beats come
   * before its own `agent_woken` comes back through the journal.
   */
  private readonly woke = new Set<string>()
  /** Wakes being said. */
  private readonly waking = new Set<Promise<void>>()

  constructor(wire: Wiring, gated?: (project: string) => string | null) {
    this.wire = wire
    // A wait on a task its gate holds is not woken until the gate is settled.
    this.waits = noAgentWaits(gated)
  }

  heard(event: TadeEvent): void {
    if (!(WAIT_READS as readonly string[]).includes(event.type)) return
    if (this.early) this.early.push(event)
    else waitStep(this.waits, event)
  }

  /** Each wait that is due, woken once. Returns at once. */
  beat(now: number): void {
    if (this.early) {
      this.reading ??= this.read()
      return
    }
    for (const wake of wakesDue(this.waits, now)) {
      if (this.woke.has(wake.wait.id)) continue
      this.woke.add(wake.wait.id)
      const one: Promise<void> = this.wake(wake)
        .catch((err: unknown) => this.wire.note(err))
        .finally(() => this.waking.delete(one))
      this.waking.add(one)
    }
  }

  /** Every wake under way, finished: for tests. */
  async settled(): Promise<void> {
    await this.reading
    await Promise.all(this.waking)
  }

  private async read(): Promise<void> {
    const lines = await this.wire.opts.client
      .events({ types: [...WAIT_READS] })
      .catch((err: unknown) => {
        this.wire.note(`Could not read which agents are waiting: ${why(err)}`)
        return [] as TadeEvent[]
      })
    const seen = new Set(lines.map((one) => one.seq))
    await inSlices(lines, (line) => waitStep(this.waits, line))
    for (const line of this.early ?? []) if (!seen.has(line.seq)) waitStep(this.waits, line)
    this.early = null
  }

  private async wake(wake: AgentWake): Promise<void> {
    const client = this.wire.opts.client
    const { task, id } = wake.wait
    const cap = this.wire.opts.config.agents.unattended_turns
    const held = cap > 0 && pastUnattended(this.waits, task, cap)
    // Written first, so the fold stops calling it due whatever happens next.
    await client.log.append({
      type: 'agent_woken',
      task,
      detail: { id, by: wake.by, says: wake.says, ...(held ? { held: true } : {}) },
    })
    if (held) {
      await client.log.append({
        type: 'question_asked',
        task,
        detail: {
          id: randomUUID().slice(0, 8),
          question: heldQuestion(wake, cap),
          options: ['Carry on', 'Stop and wait for me'],
          recommended: 0,
          to: 'person',
          by: ASKED_BY,
        },
      })
      return
    }
    // A watch that handed it a finding told it already: written down, nothing more.
    if (wake.told) return
    if (!client.runs().some((run) => run.task === task)) {
      const cwd = this.wire.live?.worktreeOf(task)
      if (!cwd) throw new Error(`${task} was woken, but where it works is not known`)
      // Where it left off: its conversation is the work so far.
      await client.reopenAgent({ task: task as never, cwd, pastLimit: false })
    }
    await client.steerAgent(task, wokenSays(wake))
  }
}
