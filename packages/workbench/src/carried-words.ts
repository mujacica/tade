import { AsyncLocalStorage } from 'node:async_hooks'

// The person's words an act from another machine of theirs carries, while it
// runs here (`@tade/app`'s `wire/acts.ts`).
//
// **Here, under everything that checks a line of theirs**, rather than in the
// window: `theirLine` is the workbench's, `saidLately` the window's, and an
// act whose words only one of them read was refused by the other ("nothing the
// person has said lately is …") though they had typed it minutes before on the
// machine the act came from. Both ask `quotedWords`.
//
// Held per act (`AsyncLocalStorage`), never in a field: this machine's own
// orchestrator may be asking for something at the same moment, and its words
// are only its own. Nothing but an act at this machine's own door puts words
// here — never one taken from a hub's outbox, and never anything a model wrote.

interface Acting {
  /** The person's own lines on the machine the act came from. */
  quoted: readonly string[]
  /** That machine, as this one names it. */
  via: string
}

const acting = new AsyncLocalStorage<Acting>()

/** Run `act` with the words it carried from `via`. */
export function actingFor<T>(
  quoted: readonly string[],
  via: string,
  act: () => Promise<T>,
): Promise<T> {
  return acting.run({ quoted, via }, act)
}

/** The person's lines an act from another machine carried; none outside one. */
export function quotedWords(): readonly string[] {
  return acting.getStore()?.quoted ?? []
}

/** Who a change is written down as: `orchestrator via vps` for an act that came from there. */
export function byActing(by: string): string {
  const via = acting.getStore()?.via
  return via ? `${by} via ${via}` : by
}
