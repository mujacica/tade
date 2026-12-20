import type { KeyReading } from '@tade/core'

// A provider's own key figures, asked on a slow clock and held between asks.
// Nothing here is awaited by a frame or by Live's status look: the answer
// replaces the last good reading when it arrives and asks for one repaint.

export const KEY_READING_MS = 5 * 60_000

export class KeyReadings {
  private readonly read: () => Promise<readonly KeyReading[]>
  private readonly changed: () => void
  private readonly warned: (message: string) => void
  private readonly everyMs: number
  private held: readonly KeyReading[] = []
  private at = Number.NEGATIVE_INFINITY
  private pending: Promise<void> | null = null

  constructor(
    read: () => Promise<readonly KeyReading[]>,
    opts: { changed?: () => void; warned?: (message: string) => void; everyMs?: number } = {},
  ) {
    this.read = read
    this.changed = opts.changed ?? (() => {})
    this.warned = opts.warned ?? (() => {})
    this.everyMs = opts.everyMs ?? KEY_READING_MS
  }

  /** The last good answer. Empty before the first, and still the last good one after a failure. */
  get readings(): readonly KeyReading[] {
    return this.held
  }

  /** Ask when due, never wait for the answer and never have two asks in flight. */
  beat(now: number): void {
    if (this.pending !== null || now - this.at < this.everyMs) return
    this.at = now
    // The executor calls the reader now, and turns a synchronous throw into
    // the same warned rejection as an asynchronous one.
    this.pending = new Promise<readonly KeyReading[]>((resolve) => {
      resolve(this.read())
    })
      .then((rows) => {
        this.held = rows
        this.changed()
      })
      .catch((err: unknown) => {
        this.warned(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        this.pending = null
      })
  }
}
