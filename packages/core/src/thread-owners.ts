import { companiesOf } from './companies.ts'
import type { Config } from './config.ts'
import type { TadeEvent } from './events.ts'
import { groupTitle } from './groups.ts'
import {
  type Orchestrated,
  orchestratorName,
  orchestratorsOf,
  ownerId,
  perCompany,
} from './orchestrators.ts'
import type { ChannelOwner } from './owner-named.ts'
import { DEFAULT_PLACE, ownerSaid, type PlaceKey, placeKey, projectOfPlace } from './places.ts'
import { TADE } from './tade-id.ts'

// Whose a channel is, and so whose each thread in it is.
//
// **A channel belongs to one orchestrator**: Tade's own, or a company's, told when it is
// made (`place_made`) and changed later (`place_owned`). `#general` is always Tade's, and so
// is a channel nobody said an owner of. A topic is its channel's owner's; every other thread
// is its subject's (`threadIs`), and a channel only shows it.
//
// **Whose it was is asked of a moment, never of now alone.** A channel given to a company,
// or a thread moved into one of its channels, is the company's from that line on: what was
// said before stays with whom it was said to. So every change is kept, by the journal's own
// numbers, and a line is judged by who owned its thread as it was written.
//
// **A group that is gone owns nothing for anybody** (`ownerGone`): its channels are not
// Tade's instead, because what was said in them was said to a company. Its id is kept, no
// orchestrator has it, and nobody answers until the person says whose the channel is now.
//
// Pure: a fold over the lines, no I/O and no clock.

/** Whose a place is as it was told: a group's id, `project:<name>` for a section from before channels, or null for Tade's. */
export type OwnerTold = string | null

/** Whose a topic or a place is, or was as of a journal line. Undefined where that cannot be told. */
export interface Whose {
  topic(topic: string, seq?: number): OwnerTold | undefined
  place(place: string, seq?: number): OwnerTold | undefined
}

/** The lines an owner is folded from. */
export const OWNER_LINES = ['place_made', 'place_owned', 'thread_started', 'thread_moved'] as const

type OwnerLine = Pick<TadeEvent, 'type' | 'detail' | 'seq'>

/** Whose each channel and topic is and was, kept by adding each line as it is written. */
export class Owners implements Whose {
  private readonly homes = new Map<string, PlaceKey>()
  /** Every change of an owner, oldest first: a channel's and a topic's, by its key. */
  private readonly changes = new Map<string, { seq: number; owner: OwnerTold }[]>()

  add({ type, detail, seq }: OwnerLine): void {
    const thread = typeof detail.thread === 'string' ? detail.thread.trim() : ''
    switch (type) {
      case 'place_made':
      case 'place_owned': {
        const place = placeKey(detail.place)
        if (place === null || !place.startsWith('channel:') || place === DEFAULT_PLACE) return
        // Made once, and only what was made is given on.
        if (this.changes.has(place) === (type === 'place_made')) return
        this.is(place, seq, ownerSaid(detail.owner))
        for (const [topic, home] of this.homes) if (home === place) this.moved(topic, seq)
        return
      }
      case 'thread_started': {
        const home = placeKey(detail.home)
        if (home === null || !thread.startsWith('topic:') || this.homes.has(thread)) return
        this.homes.set(thread, home)
        this.moved(thread, seq)
        return
      }
      case 'thread_moved': {
        const into = placeKey(detail.into)
        if (into === null || !this.homes.has(thread)) return
        this.homes.set(thread, into)
        this.moved(thread, seq)
        return
      }
      default:
        return
    }
  }

  private moved(topic: string, seq: number): void {
    const home = this.homes.get(topic)
    this.is(topic, seq, home === undefined ? null : (this.place(home) ?? null))
  }

  private is(key: string, seq: number, owner: OwnerTold): void {
    const all = this.changes.get(key)
    if (all === undefined) this.changes.set(key, [{ seq, owner }])
    else if (all.at(-1)?.owner !== owner) all.push({ seq, owner })
  }

  private at(key: string, seq: number): OwnerTold | undefined {
    const all = this.changes.get(key)
    // One nobody made or started here is nobody's to answer about.
    if (all === undefined) return undefined
    return (all.findLast((one) => one.seq <= seq) ?? all[0])?.owner ?? null
  }

  /** Whose a place is. A section from before channels is its project's (`ownerId`). */
  place(place: string, seq = Number.POSITIVE_INFINITY): OwnerTold | undefined {
    const key = placeKey(place)
    if (key === null) return undefined
    if (key === DEFAULT_PLACE) return null
    return projectOfPlace(key) === null ? this.at(key, seq) : key
  }

  topic(topic: string, seq = Number.POSITIVE_INFINITY): OwnerTold | undefined {
    return this.at(topic, seq)
  }

  /** The line from which a topic has been whose it is now; null where it always was. */
  since(topic: string): number | null {
    const all = this.changes.get(topic) ?? []
    return all.length > 1 ? (all.at(-1)?.seq ?? null) : null
  }

  /** The topics homed in a channel now. */
  homedIn(place: PlaceKey): string[] {
    return [...this.homes].flatMap(([topic, home]) => (home === place ? [topic] : []))
  }
}

export function ownersFrom(events: Iterable<OwnerLine>): Owners {
  const owners = new Owners()
  for (const event of events) owners.add(event)
  return owners
}

/** The company a thread's agent may only run for, as the account rule takes it (`Sender.of`); undefined for Tade's. */
export function ownerCompany(config: Orchestrated, owner: OwnerTold): string | undefined {
  const id = ownerId(config, owner)
  return id === TADE ? undefined : id
}

/** Whether an owner is nobody there is: a group that was removed, or is no company any more. */
export function ownerGone(config: Orchestrated, owner: OwnerTold): boolean {
  const id = ownerId(config, owner)
  return id !== TADE && !companiesOf(config).includes(id)
}

/** What is said where a channel's owner is gone: Tade never answers in its place. */
export function ownerGoneSays(config: Pick<Config, 'groups'>, owner: string): string {
  return `This channel belongs to ${groupTitle(config, owner)}, which is not a company here any more, so nobody answers in it. Say whose it is now, at the top of the channel or with /owner.`
}

/**
 * Whom a channel may belong to: Tade first, each company, then any a channel still names
 * that is gone. Null where there is one orchestrator, and so nothing to say or to choose.
 */
export function channelOwners(
  config: Config,
  told: Iterable<OwnerTold> = [],
): ChannelOwner[] | null {
  if (!perCompany(config)) return null
  const there = orchestratorsOf(config)
  const gone = [...new Set([...told].map((one) => ownerId(config, one)))].filter(
    (id) => !there.includes(id),
  )
  return [
    ...there.map((id) => ({ id, name: orchestratorName(config, id) })),
    ...gone.map((id) => ({ id, name: groupTitle(config, id), gone: true as const })),
  ]
}
