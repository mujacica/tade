import { MAX_FRAME } from '@tade/protocol/frames'
import {
  elsewhereOfReport,
  elsewhereOrder,
  fitGlance,
  GLANCE_ELSEWHERE_MOST,
  type Glance,
  type GlanceElsewhere,
  type GlancePlace,
} from '@tade/protocol/glance'
import { placeRows, placesGlanced } from '@tade/web/place-rows'
import type { PlaceSource } from '@tade/web/places'

// What waits on a user and how each of their projects' queues stands, as that
// user's own Tade on the server says it (`glance` over `tade/1`). The server
// holds none of it: a task's state is what that Tade derived, its approval is
// its harness's, a queued piece's wait is the queue's rule. So a Tade holds a
// reader here while it runs (`hold`), and a glance while none does is said in
// words rather than answered with nothing, which would read as "nothing needs
// you".

/** Why nothing is said of what waits on the person while their Tade does not hold the server. */
export const NOBODY_GLANCING =
  'your Tade on the server is not running, so nothing can be said of what waits on you or how its queues stand'

/** What a frame may carry of one glance: room left for the frame's own words. */
const ROOM = MAX_FRAME - 1024

/** A user's Tade's reader: what waits on them, or why not in words. */
export type Glancing = () => Promise<Glance | string>

export interface GlancesOptions {
  /**
   * Whether `user` may see `project` now (`grants.ts`'s `mayRead`), read at
   * every glance. Their Tade reads the server's projects, every one of them, so
   * a project restricted to others — its name, counts and queue — is left out
   * here, before the glance leaves the server, never left to that Tade.
   */
  mayRead: (user: string, project: string) => boolean
  /**
   * One person's rail (`Server.placesFor`, the `hub` source): this server,
   * then their own linked laptops, as the desk's rail draws it. A glance's
   * places are this, never the held Tade's own — which knows nothing of the
   * laptops linked to the server it runs in. Absent, or null before devices
   * are listened for, and the glance keeps whatever that Tade said.
   */
  places?: (user: string) => PlaceSource | null
}

/**
 * The rail a glance carries: the hub's tiles, this server's counted off the
 * held Tade's own tile — unless a project was left out for this person, when
 * its count would say something of a project they may not read, and is null.
 */
function railOf(source: PlaceSource, glance: Glance, whole: boolean): GlancePlace[] {
  const own = glance.places?.find((one) => one.kind === 'this')
  return placesGlanced(placeRows(source.places()), {
    working: whole
      ? (own?.working ?? glance.tasks.filter((one) => one.mark === 'working').length)
      : glance.tasks.filter((one) => one.mark === 'working').length,
    wantsYou: whole ? (own?.wantsYou ?? null) : null,
  })
}

/**
 * The tasks of one person's own linked laptops, as each last reported them
 * (`placeOfReport`'s projects): `partial` rows — a report says no question,
 * no stall and no checks, so those are left out, never said false — what asks
 * them first, bounded and counted. Queued work there is its queue's, not a task's.
 */
function elsewhereOf(source: PlaceSource): { rows: GlanceElsewhere[]; more: number } {
  const rows: GlanceElsewhere[] = []
  for (const place of source.places()) {
    if (place.kind === 'this') continue
    for (const project of place.projects) {
      for (const agent of project.agents) {
        if (agent.queued || agent.mark === 'done') continue
        rows.push(
          elsewhereOfReport(place.id, project.name.slice(0, 100), {
            task: agent.task,
            title: agent.title,
            mark: agent.mark,
            reason: agent.reason,
            movedAt: agent.movedAt === null ? null : new Date(agent.movedAt).toISOString(),
            rev: agent.rev,
            parked: agent.parked,
            ...(agent.approval === undefined ? {} : { approval: agent.approval }),
          }),
        )
      }
    }
  }
  const ordered = elsewhereOrder(
    rows.filter((one) => /^[a-z0-9][a-z0-9._-]{0,99}$/.test(one.project)),
  )
  const kept = ordered.slice(0, GLANCE_ELSEWHERE_MOST)
  return { rows: kept, more: ordered.length - kept.length }
}

/** A glance with only what `user` may read: the projects, tasks and queued work of the projects they may see. */
function readableBy(glance: Glance, may: (project: string) => boolean): Glance {
  return {
    ...glance,
    projects: glance.projects.filter((one) => may(one.name)),
    tasks: glance.tasks.filter((one) => may(one.project)),
    queue: glance.queue.filter((one) => may(one.project)),
    ...(glance.documents === undefined
      ? {}
      : { documents: glance.documents.filter((one) => may(one.project)) }),
  }
}

export class Glances {
  private readonly by = new Map<string, Glancing>()
  private readonly mayRead: (user: string, project: string) => boolean
  private readonly places: ((user: string) => PlaceSource | null) | undefined

  constructor(opts: GlancesOptions) {
    this.mayRead = opts.mayRead
    this.places = opts.places
  }

  /** A Tade holds its user's glances while it runs; the function given back lets go. */
  hold(user: string, glancing: Glancing): () => void {
    this.by.set(user, glancing)
    return () => {
      if (this.by.get(user) === glancing) this.by.delete(user)
    }
  }

  async glance(user: string): Promise<Glance | string> {
    const glancing = this.by.get(user)
    if (glancing === undefined) return NOBODY_GLANCING
    try {
      const glanced = await glancing()
      if (typeof glanced === 'string') return glanced
      const readable = readableBy(glanced, (project) => this.mayRead(user, project))
      // Every project that Tade said is one this person may read: its machine-wide figures are theirs too.
      const whole = readable.projects.length === glanced.projects.length
      const source = this.places?.(user) ?? null
      const places =
        source === null ? {} : { places: railOf(source, readable, whole), placesMore: 0 }
      // Its laptops' tasks are the person's own machines': theirs whatever this server grants.
      // What the held Tade said of a rail is its own Away's, which knows nothing of them.
      const { elsewhere: _theirs, elsewhereMore: _more, ...own } = readable
      const there =
        source === null
          ? {}
          : (() => {
              const { rows, more } = elsewhereOf(source)
              return { elsewhere: rows, elsewhereMore: more }
            })()
      // Today's spend is the whole server's, so it is said only where nothing was left out.
      const { spend, foot, ...rest } = own
      const spent = spend === undefined ? {} : { spend: whole ? spend : null }
      // And so are the strip's day at list and Jev's counts, which are every project's.
      const footed =
        foot === undefined ? {} : { foot: whole ? foot : { ...foot, atList: null, jev: null } }
      return fitGlance({ ...rest, ...places, ...there, ...spent, ...footed }, ROOM)
    } catch (err) {
      return `it could not say what waits on you: ${(err as Error).message}`.slice(0, 300)
    }
  }
}
