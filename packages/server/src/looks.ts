import { MAX_FRAME } from '@tade/protocol/frames'
import { fitStanding, type ProjectStanding } from '@tade/protocol/standing'

// Where a user's project stands past its tasks — its queued work, schedules
// and checks — as that user's own Tade on the server says it (`look` over
// `tade/1`). The server holds none of it: a queued piece's words are in its
// task file, a schedule is its Tade's, a check's rollup is read from its runs.
// So a Tade holds a reader here while it runs (`hold`), and a look while none
// does is said in words rather than answered with nothing, which would read
// as "nothing is queued".

/** Why nothing is said of a project while the user's Tade does not hold the server. */
export const NOBODY_LOOKING =
  'your Tade on the server is not running, so nothing can be said of a project’s queued work, schedules or checks'

/** What a frame may carry of one standing: room left for the frame's own words. */
const ROOM = MAX_FRAME - 1024

/** A user's Tade's reader: the standing of one of its projects, or why not in words. */
export type Look = (project: string) => Promise<ProjectStanding | string>

export class Looks {
  private readonly by = new Map<string, Look>()

  /** A Tade holds its user's looks while it runs; the function given back lets go. */
  hold(user: string, look: Look): () => void {
    this.by.set(user, look)
    return () => {
      if (this.by.get(user) === look) this.by.delete(user)
    }
  }

  async look(user: string, project: string): Promise<ProjectStanding | string> {
    const look = this.by.get(user)
    if (look === undefined) return NOBODY_LOOKING
    try {
      const looked = await look(project)
      if (typeof looked === 'string') return looked
      // Answered for exactly the project asked, and cut to fit whatever it read.
      if (looked.project !== project) return `${project} was not what it answered about`
      return fitStanding(looked, ROOM)
    } catch (err) {
      return `it could not say where ${project} stands: ${(err as Error).message}`.slice(0, 300)
    }
  }
}
