import type { TadeEvent } from '@tade/core/events'
import {
  globMatches,
  type PlaceChannel,
  type PlaceKey,
  type Places,
  placeKey,
  placesFrom,
} from '@tade/core/places'
import { homeOfKey, threadKind, threadName } from '@tade/core/threads'

// A Tade channel bound to a channel on a platform (THREADS.md §3.6 point 3,
// §8 row 3.4): which threads a binding carries, out of what the person told
// (`placesFrom`). Pure: no I/O, no clock, no async.
//
// **A thread is carried where it is shown**: its home channel (a topic's,
// as started or moved; a run's or a finding's, as its line landed it), the
// channels it was linked into by hand, and those whose follow rules hold it.
// A thread in no bound channel is carried nowhere — nothing is mirrored by
// default, and an unbound place never reaches a platform.

/**
 * The lines a person's channels, their bindings and the homes of their threads
 * are folded from: what was told (`PLACE_LINES`) but for looks, pins, mutes and
 * summaries, which carry nothing anywhere, and where a run or a finding landed.
 */
export const BOUND_LINES = [
  'place_made',
  'place_renamed',
  'place_archived',
  'place_restored',
  'place_follows',
  'place_unfollows',
  'place_bound',
  'place_unbound',
  'thread_started',
  'thread_renamed',
  'thread_moved',
  'thread_linked',
  'thread_unlinked',
  'schedule_fired',
  'watch_found',
] as const satisfies readonly TadeEvent['type'][]

/** The lines of `BOUND_LINES` that say where a run or a finding landed, and nothing told. */
export const LANDING_LINES: readonly TadeEvent['type'][] = ['schedule_fired', 'watch_found']

/** One place on a platform a thread's words go to: the integration and its id for the channel. */
export interface BoundTo {
  place: PlaceKey
  integration: string
  external: string
}

/**
 * The channels a thread is shown in, as the person's places say: its home
 * where that is a channel, what it was linked into, and every channel whose
 * follow rules hold it. `landed` is the home a run's or a finding's line
 * gave it, which its key cannot say.
 */
export function channelsOf(key: string, places: Places, landed: PlaceKey | null): PlaceKey[] {
  const kind = threadKind(key)
  if (kind === null) return []
  const told = places.threads.get(key)
  const homed = homeOfKey(key, places)
  const home = told?.movedTo ?? (kind === 'run' || kind === 'finding' ? landed : null) ?? homed.home
  const out: PlaceKey[] = []
  const add = (place: PlaceKey) => {
    if (place.startsWith('channel:') && !out.includes(place)) out.push(place)
  }
  add(home)
  for (const into of told?.linked ?? []) add(into)
  const name = threadName(key)
  const names = kind === 'task' ? [name, name.slice(name.indexOf('/') + 1)] : [name]
  for (const channel of places.channels)
    for (const rule of channel.follows)
      if (
        rule.kind === kind &&
        (rule.projects.length === 0 ||
          (homed.project !== null && rule.projects.includes(homed.project))) &&
        (rule.match === null || names.some((one) => globMatches(rule.match ?? '', one)))
      )
        add(channel.key)
  return out
}

/** Where a thread's words go on platforms: every binding of every live channel it is shown in. */
export function boundOf(key: string, places: Places, landed: PlaceKey | null): BoundTo[] {
  const shown = channelsOf(key, places, landed)
  const out: BoundTo[] = []
  for (const channel of places.channels) {
    if (channel.archived || !shown.includes(channel.key)) continue
    for (const one of channel.bound) out.push({ place: channel.key, ...one })
  }
  return out
}

/** The channel of these places bound to a platform's place, or undefined for none. */
export function boundHere(
  places: Places,
  integration: string,
  external: string,
): PlaceChannel | undefined {
  return places.channels.find((one) =>
    one.bound.some((each) => each.integration === integration && each.external === external),
  )
}

/** A channel as somebody typed it on a platform — `#releases`, `releases`, its name — or undefined. */
export function channelNamed(places: Places, typed: string): PlaceChannel | undefined {
  const named = typed.trim().replace(/^#/, '').toLowerCase()
  if (named === '') return undefined
  const key = placeKey(named.startsWith('channel:') ? named : `channel:${named}`)
  return (
    places.channels.find((one) => one.key === key) ??
    places.channels.find((one) => one.name.toLowerCase() === named)
  )
}

/** Whether a line's actor is a person: only a person's own act binds (`BoundBook`). */
const PERSON = /^u_[a-z0-9]{1,32}$/

/**
 * Every person's places and where their runs and findings landed, kept as
 * lines arrive, folded only when asked. A `place_bound` counts only where a
 * person wrote it — the platform's command, as them — so nothing a model or
 * an agent writes binds anything; an unbinding counts from anybody, since it
 * only makes things quieter.
 */
export class BoundBook {
  private readonly lines = new Map<string, TadeEvent[]>()
  private readonly landedBy = new Map<string, Map<string, PlaceKey>>()
  private readonly folded = new Map<string, Places>()

  /** One line, as `user`'s (its `for`, or the owner's where it names nobody). */
  heard(event: TadeEvent, user: string): void {
    if (event.type === 'schedule_fired' || event.type === 'watch_found') {
      const thread = event.detail.thread
      const home = placeKey(event.detail.home)
      if (typeof thread !== 'string' || threadKind(thread) === null || home === null) return
      const landed = this.landedBy.get(user) ?? new Map<string, PlaceKey>()
      landed.set(thread, home)
      this.landedBy.set(user, landed)
      return
    }
    if (!(BOUND_LINES as readonly string[]).includes(event.type)) return
    if (event.type === 'place_bound' && !PERSON.test(event.actor ?? '')) return
    const list = this.lines.get(user) ?? []
    list.push(event)
    this.lines.set(user, list)
    this.folded.delete(user)
  }

  /** A person's places, as told. */
  placesOf(user: string): Places {
    const was = this.folded.get(user)
    if (was) return was
    const places = placesFrom(this.lines.get(user) ?? [])
    this.folded.set(user, places)
    return places
  }

  /** Where a person's thread goes on platforms (`boundOf`). */
  boundOf(user: string, thread: string): BoundTo[] {
    return boundOf(thread, this.placesOf(user), this.landedBy.get(user)?.get(thread) ?? null)
  }

  /** Whose channel a platform's place is bound to, and which, or null for nobody's. */
  whose(integration: string, external: string): { user: string; channel: PlaceChannel } | null {
    for (const user of this.lines.keys()) {
      const channel = boundHere(this.placesOf(user), integration, external)
      if (channel) return { user, channel }
    }
    return null
  }
}
