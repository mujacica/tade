import { type CallWaiting, callsAway } from '@tade/web'

// The large calls in the conversation with Tade, cleaned off the window's thread.
//
// The projection hands over the ones it left off their rows (`TalkIn.later`),
// once each, and finds them made on a beat after. What could not be cleaned is
// said to the person once and stays off its row: cleaning it here instead would
// be the window frozen for as long as it takes.

/** The calls being cleaned elsewhere, for the one window that holds them. */
export class Calls {
  private readonly cleaning = new Set<Promise<void>>()
  private readonly trouble: (err: Error) => void

  constructor(trouble: (err: Error) => void) {
    this.trouble = trouble
  }

  /** Clean these, and return at once. */
  take(calls: readonly CallWaiting[]): void {
    const one = callsAway(calls)
      .catch((err: unknown) => {
        const why = err instanceof Error ? err.message : String(err)
        this.trouble(new Error(`the away view could not show a tool call: ${why}`))
      })
      .finally(() => {
        this.cleaning.delete(one)
      })
    this.cleaning.add(one)
  }

  /** When every one being cleaned now is done; null where none is. */
  ready(): Promise<void> | null {
    if (this.cleaning.size === 0) return null
    return Promise.all(this.cleaning).then(() => {})
  }
}
