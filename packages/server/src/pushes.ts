import type { Outcome } from '@tade/protocol/frames'
import type { PushAsk } from '@tade/protocol/push-tokens'

// Where a person's phone asks to be pushed (`push` over `tade/1`), as that
// person's own Tade on the server keeps it: the server holds none of it. A
// push is what their Tade decides on its own beat, out of the transitions it
// sees, with the APNs key in its own config — so their Tade holds a keeper
// here while it runs (`hold`), and an ask while none does is said in words
// rather than answered as if kept.
//
// **Bound to the device whose session asked**, and nothing here takes a device
// from anywhere else. Their Tade reads the server's own device list at every
// beat (`server-tade.ts`), so a phone revoked on the server is pushed nothing
// and its tokens are written off there.

/** Why nothing is kept while the person's Tade does not hold the server. */
export const NOBODY_PUSHING =
  'your Tade on the server is not running, so nothing can say where your phone is pushed'

/** A user's Tade's keeper: what one of their devices asked, kept under that device, or why not. */
export type Pushing = (device: string, ask: PushAsk) => Promise<Outcome | string>

export class Pushes {
  private readonly by = new Map<string, Pushing>()

  /** A Tade holds its user's pushes while it runs; the function given back lets go. */
  hold(user: string, pushing: Pushing): () => void {
    this.by.set(user, pushing)
    return () => {
      if (this.by.get(user) === pushing) this.by.delete(user)
    }
  }

  async ask(user: string, device: string, ask: PushAsk): Promise<Outcome | string> {
    const pushing = this.by.get(user)
    if (pushing === undefined) return NOBODY_PUSHING
    try {
      return await pushing(device, ask)
    } catch (err) {
      return `it could not keep where your phone is pushed: ${(err as Error).message}`.slice(0, 300)
    }
  }
}
