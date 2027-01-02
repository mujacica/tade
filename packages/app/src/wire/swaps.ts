import type { Wiring } from './context.ts'

// `workers.swap` on the heart's beat (`workbench/src/swaps.ts` does the
// work): so a Tade Server's held Tade, which nobody sits at, moves work off a
// plan running out as a window does. What it moves is a journal line each,
// and the line is what tells the orchestrator (`eventNews`).
//
// **Cheap, and not often.** A pass reads the plans the harnesses already hold
// — no network — and is due every `SWAPS_EVERY_MS`; a window's turn boundary
// is seconds, a plan window hours. The beat never waits on it.

/** How often the plans are looked at for a swap, and running agents for a move between turns. */
export const SWAPS_EVERY_MS = 15_000

export class AccountSwaps {
  private readonly wire: Wiring
  private lookedAt = Number.NEGATIVE_INFINITY
  private looking: Promise<void> | null = null
  /** Why the last pass failed, once said; null while it works. */
  private trouble: string | null = null
  /** After each pass: an orchestrator whose plan is full, or has room again, moved between its turns (`followSwap`). */
  private readonly passed: () => void

  constructor(wire: Wiring, passed: () => void = () => {}) {
    this.wire = wire
    this.passed = passed
  }

  /** The beat: a pass, where one is due, something may move and none is under way. Returns at once. */
  beat(now: number): void {
    if (!this.wire.opts.config.workers.swap?.enabled && !this.orchestratorMoves()) return
    if (this.looking || now - this.lookedAt < SWAPS_EVERY_MS) return
    this.lookedAt = now
    // Inside the promise, so nothing it does can throw into the beat.
    this.looking = Promise.resolve()
      .then(() => this.wire.opts.client.balanceAccounts(now))
      .then(() => {
        this.trouble = null
        this.passed()
      })
      .catch((err: unknown) => this.troubled(err))
      .finally(() => {
        this.looking = null
      })
  }

  /** Whether an orchestrator was told where to go on while its plan is full (`when_full`). */
  private orchestratorMoves(): boolean {
    const { orchestrator, groups } = this.wire.opts.config
    return (
      orchestrator?.when_full !== undefined ||
      Object.values(groups ?? {}).some((one) => one.orchestrator?.when_full !== undefined)
    )
  }

  /** The pass under way, if any, finished. */
  async settled(): Promise<void> {
    await this.looking
  }

  /** Said once for as long as it keeps going wrong the same way: going quiet would look like nothing ran low. */
  private troubled(err: unknown): void {
    const why = err instanceof Error ? err.message : String(err)
    if (why === this.trouble) return
    this.trouble = why
    this.wire.note(new Error(`could not move work off a plan running low: ${why}`))
  }
}
