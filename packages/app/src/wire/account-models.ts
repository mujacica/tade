import type { Wiring } from './context.ts'

// Each account asked again for its models, once a day, on the heart's beat: a
// window's and a `tade serve`'s alike (`Workbench.refreshDueModels`, which
// knows who is due). A look is a small file read an account, and the beat
// never waits on what it starts.

/** How often the lists' ages are looked at. */
export const MODELS_LOOK_MS = 10_000

export class ModelLists {
  private readonly wire: Wiring
  /** After accounts were asked: the lists on screen read again. */
  private readonly asked: () => void
  private lookedAt = Number.NEGATIVE_INFINITY
  private looking: Promise<void> | null = null
  /** Why the last look failed, once said; null while it works. */
  private trouble: string | null = null

  constructor(wire: Wiring, asked: () => void) {
    this.wire = wire
    this.asked = asked
  }

  beat(now: number): void {
    if (this.looking || now - this.lookedAt < MODELS_LOOK_MS) return
    this.lookedAt = now
    this.looking = Promise.resolve()
      .then(() => this.wire.opts.client.refreshDueModels(now))
      .then((any) => {
        this.trouble = null
        if (any) this.asked()
      })
      .catch((err: unknown) => {
        const why = err instanceof Error ? err.message : String(err)
        if (why !== this.trouble) this.wire.note(new Error(`could not ask for the models: ${why}`))
        this.trouble = why
      })
      .finally(() => {
        this.looking = null
      })
  }

  /** The look under way, if any, finished. */
  async settled(): Promise<void> {
    await this.looking
  }
}
