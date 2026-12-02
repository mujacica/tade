import { LinkError, type RemoteLink } from '@tade/remotes-core'
import type { WebWorkThere } from '@tade/web'

// The window's half of reading an agent's work on another machine
// (`@tade/web`'s `work-there.ts`): one request over the link this window
// already holds there as its owner, with a deadline. A machine that links here
// is not held, so it is never asked. Nothing is sent twice and nothing waits
// for a link to come back: the page asks again by itself.

/** How long that machine may take. */
const WITHIN_MS = 15_000

export interface WorkThereDeps {
  /** The link to a machine now, or null where this machine holds none. */
  reach(machine: string): { link: RemoteLink; live: boolean } | null
}

export function workThereFor(deps: WorkThereDeps): WebWorkThere {
  return {
    async read(machine, path, signal) {
      const held = deps.reach(machine)
      if (held === null) return 'not linked'
      if (!held.live || signal.aborted) return 'down'
      try {
        return await held.link.request(machine, path, undefined, { within: WITHIN_MS })
      } catch (err) {
        // Not there, or gone on the way: what it is for is a page that asks again.
        if (err instanceof LinkError) return 'down'
        throw err
      }
    },
  }
}
