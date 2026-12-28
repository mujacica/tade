import type { WatchDoorbell } from '@tade/core'
import type { JsonSchema } from './port.ts'
import type { WatchWokenBy } from './watch.ts'

// A watch as the host offers it to whoever turns one on — the window, the
// watch tool, `tade_schedule` — read off what the watch declares and never
// worked out from what it does. Its own file because it is what everybody
// outside the host reads, and the host is a thousand lines of loading and
// running that none of them needs to read to find it.

/** A watch an extension offers, as a schedule is turned on with it. */
export interface WatchOffer {
  /** `<extension>.<id>`, which is what a schedule names it by. */
  id: string
  extension: string
  title: string
  means: string
  /** How often it looks unless told otherwise. */
  every: string
  /** What it can be turned on with; null when nothing. */
  input: JsonSchema | null
  /** What it is for when nobody says: work started on each finding, or somebody told. */
  offers: 'ask' | 'agent'
  /** Whether it is on without anybody turning it on, once its extension can look. */
  standing: boolean
  /** Whether a standing watch is written only in a project whose `origin` remote exists. */
  needsRemote?: boolean
  /** Whether its look reaches off this machine, so an offline machine may hold it. */
  network: boolean
  /** How many of one look's findings to act on, where the watch says two is wrong for it. */
  most: number | null
  /**
   * The input keys it requires, read off `input`. Empty for a watch that can be turned on with
   * nothing — most of them. Here as well as in the schema because whoever reads it is deciding
   * whether it may offer the watch *at all*, and digging a list out of a schema is not their job.
   */
  needs: readonly string[]
  /**
   * Which intake source this is, where it is one; null for an ordinary watch. Offered rather
   * than discovered, so whoever is about to turn one on — the window, the watch tool,
   * `tade_schedule` — can read what it would start reading before it has read anything.
   */
  intake: string | null
  /** Whether it can say, at the moment work would start, that a finding still stands. */
  rechecks: boolean
  /** Whether it has a path back to its source at all. Absent is no reply path, not a disabled one. */
  replies: boolean
  /** Why it cannot look now — its extension needs setting up, is off, is broken — or null. */
  problem: string | null
  /** What delivery wakes it now (`WatchDoorbell`), where it says; nothing rings one that does not. */
  doorbell?: WatchDoorbell
  /** What on this machine wakes it now (`WatchWokenBy`), where it says. */
  wokenBy?: WatchWokenBy
  /** It is a gate on finished work: a task in its project waits for its word (`ExtensionWatch.gates`). */
  gates?: boolean
  /** What it tells is posted in its thread and told to nobody (`ExtensionWatch.quiet`). */
  quiet?: boolean
}

/** Something that happened on this machine that a watch may be woken by. */
export type WakeCause = { tool: string; extension: string } | { watch: string } | { event: string }

/**
 * Which watches, by `<extension>.<id>`, `cause` wakes (`WatchOffer.wokenBy`):
 * a tool or a watch only its own extension's, a journal line anybody's. A watch
 * is never woken by its own look finding something, which would be a look
 * waking itself for ever.
 */
export function wokenBy(offers: readonly WatchOffer[], cause: WakeCause): string[] {
  return offers
    .filter((offer) => {
      const by = offer.wokenBy
      if (!by) return false
      if ('event' in cause) return (by.events ?? []).includes(cause.event)
      if ('tool' in cause) {
        return offer.extension === cause.extension && (by.tools ?? []).includes(cause.tool)
      }
      if (offer.id === cause.watch) return false
      const [extension, ...rest] = cause.watch.split('.')
      return offer.extension === extension && (by.watches ?? []).includes(rest.join('.'))
    })
    .map((offer) => offer.id)
}

/**
 * Which gate holds a project's finished tasks (`@tade/core`'s `Gated`): the
 * extension of a watch that declares `gates`, can look, and has a schedule on
 * in that project. Read off what is declared and what is on, never a name.
 */
export function gatedOf(
  offers: readonly WatchOffer[],
  schedules: readonly {
    project: string
    paused: boolean
    does: { kind: string; watch?: string }
  }[],
): (project: string) => string | null {
  const gates = new Map(
    offers.filter((one) => one.gates === true && one.problem === null).map((one) => [one.id, one]),
  )
  if (gates.size === 0) return () => null
  const on = new Map<string, string>()
  for (const one of schedules) {
    if (one.paused || one.does.kind !== 'watch') continue
    const offer = gates.get(one.does.watch ?? '')
    if (offer && !on.has(one.project)) on.set(one.project, offer.extension)
  }
  return (project) => on.get(project) ?? null
}
