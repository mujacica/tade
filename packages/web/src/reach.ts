// Whose a reading is: one paired device, by the id the machine gave it.
//
// **Every paired device is the person's own** (decided 26 Nov), so a reading
// reaches every project and everything in it, and there is nothing here to
// withhold by. What a device may not read is what no device may: an agent's
// screen and its conversation are cleaned at the boundary (`screen.ts`,
// `cleanAway`) and a key is never on the wire under any reading
// (`configuring.ts`). Those hold for every device whoever paired it.
//
// The device is still carried, because some answers are about one device:
// its own row in the list, what it said to Tade, which of its notifications
// were sent, and what it already holds of another machine's copy.

/** One device's reading. */
export interface Reach {
  /**
   * The device, by the id the machine gave it when it was paired. Never its
   * label, never its address: a label is a person's own words about their own
   * phone, and an address is a fact about a network that goes stale in a
   * minute.
   */
  device: string
  /**
   * The place on the rail it reads (`places.ts`): this machine where absent,
   * else another place's own projection, made here from what it said. One
   * device reading two places reads two projections, each with its revisions.
   */
  place?: string
  /**
   * The orchestrator whose conversation it reads (`talks.ts`), by its id: its lines and
   * nothing else. Absent, it is the whole machine with Tade's own conversation in it.
   */
  talk?: string
}

/** The reading of one device, by its id: of this machine, or of the place named. */
export function reachFor(device: string, place?: string): Reach {
  return place === undefined || place === HERE_PLACE ? { device } : { device, place }
}

/** This machine's place on the rail (`places.ts`' `HERE`), said again here to import nothing. */
const HERE_PLACE = 'here'

/**
 * What one projection is kept under: the device alone for this machine, as it
 * always was, and the device with the place for another's — so its revisions,
 * its ring of deltas and the pages following it are that place's alone.
 */
export function projectionKey(reach: Reach): string {
  if (reach.talk !== undefined) return `${reach.device}@${TALK_KEY}${reach.talk}`
  return reach.place === undefined ? reach.device : `${reach.device}@${reach.place}`
}

/** What begins the key of one orchestrator's conversation: no place's id begins with it. */
const TALK_KEY = '~'

/** Whether a key is one orchestrator's conversation. */
export const isTalkKey = (key: string): boolean => key.includes(`@${TALK_KEY}`)

/** The reach a key is of, for a device that is still one (`projectionKey`). */
export function reachOfKey(device: string, key: string): Reach {
  const at = key.indexOf('@')
  if (at === -1) return { device }
  const named = key.slice(at + 1)
  return named.startsWith(TALK_KEY)
    ? { device, talk: named.slice(TALK_KEY.length) }
    : reachFor(device, named)
}
