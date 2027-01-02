import {
  CONTINUE_AFTER_LIMIT,
  LIMITED_APART_MS,
  LIMITED_READS,
  type Limited,
  limitedDue,
  limitedStep,
  type TadeEvent,
} from '@tade/core'
import { type Wiring, why } from './context.ts'
import { inSlices } from './in-slices.ts'

// Agents a rate limit cut off, told to carry on: the half of core's
// `rate-limited.ts` with a clock and agents to tell.
//
// The first beat reads the journal once, so one cut off just before this window
// opened is taken up too. Only an agent whose lane is still there is told: one
// somebody closed stays closed.

export class LimitedWire {
  private readonly wire: Wiring
  private readonly limited = new Map<string, Limited>()
  /** Lines heard before the journal was read, folded after it. */
  private early: TadeEvent[] | null = []
  private reading: Promise<void> | null = null
  private telling: Promise<void> | null = null
  private lastTold = Number.NEGATIVE_INFINITY

  constructor(wire: Wiring) {
    this.wire = wire
  }

  heard(event: TadeEvent): void {
    if (!(LIMITED_READS as readonly string[]).includes(event.type)) return
    if (this.early) this.early.push(event)
    else limitedStep(this.limited, event)
  }

  /** The one agent that is due, told. Returns at once. */
  beat(now: number): void {
    if (this.early) {
      this.reading ??= this.read()
      return
    }
    if (this.telling || now - this.lastTold < LIMITED_APART_MS) return
    const due = limitedDue(this.limited, now)
    if (due.length === 0) return
    const runs = this.wire.opts.client.runs()
    const task = due.find((one) => runs.some((run) => run.task === one && run.lane !== null))
    if (!task) return
    this.lastTold = now
    // Off the list before it is told: one that cannot be told is said once, not on every beat.
    const one = this.limited.get(task) as Limited
    one.since = null
    this.telling = this.tell(task, one.times)
      .catch((err: unknown) =>
        this.wire.note(
          `${task} was cut off by a rate limit and could not be told to carry on: ${why(err)}`,
        ),
      )
      .finally(() => {
        this.telling = null
      })
  }

  /** Whatever is under way, finished: for tests. */
  async settled(): Promise<void> {
    await this.reading
    await this.telling
  }

  private async read(): Promise<void> {
    const lines = await this.wire.opts.client
      .events({ types: [...LIMITED_READS] })
      .catch((err: unknown) => {
        this.wire.note(`Could not read which agents a rate limit cut off: ${why(err)}`)
        return [] as TadeEvent[]
      })
    const seen = new Set(lines.map((one) => one.seq))
    await inSlices(lines, (line) => limitedStep(this.limited, line))
    for (const line of this.early ?? []) if (!seen.has(line.seq)) limitedStep(this.limited, line)
    this.early = null
  }

  private async tell(task: string, times: number): Promise<void> {
    const { client } = this.wire.opts
    await client.steerAgent(task, CONTINUE_AFTER_LIMIT)
    await client.log.append({
      type: 'agent_continued',
      task,
      run: `${task}/agent`,
      detail: { limited: true, times },
    })
  }
}
