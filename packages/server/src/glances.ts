import { MAX_FRAME } from '@tade/protocol/frames'
import { fitGlance, type Glance } from '@tade/protocol/glance'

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

  constructor(opts: GlancesOptions) {
    this.mayRead = opts.mayRead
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
      return fitGlance(
        readableBy(glanced, (project) => this.mayRead(user, project)),
        ROOM,
      )
    } catch (err) {
      return `it could not say what waits on you: ${(err as Error).message}`.slice(0, 300)
    }
  }
}
