import { MAX_FRAME } from '@tade/protocol/frames'
import { fitPeek, type PeekAsk, PeekNow } from '@tade/protocol/peek'
import { fitStanding, type ProjectStanding } from '@tade/protocol/standing'

// Where a user's project stands past its tasks — its queued work, schedules
// and checks — as that user's own Tade on the server says it (`look` over
// `tade/1`). The server holds none of it: a queued piece's words are in its
// task file, a schedule is its Tade's, a check's rollup is read from its runs.
// So a Tade holds a reader here while it runs (`hold`), and a look while none
// does is said in words rather than answered with nothing, which would read
// as "nothing is queued".
//
// **And what a project's checkout and notes hold** — CHANGES, FILES, GIT and
// NOTES for the agent in front (`peek`) — held beside it by the same Tade,
// since it is that Tade's checkouts, nodes and notes that answer.

/** Why nothing is said of a project while the user's Tade does not hold the server. */
export const NOBODY_LOOKING =
  'your Tade on the server is not running, so nothing can be said of a project’s queued work, schedules or checks'

/** Why nothing is said of a project's checkout while the user's Tade does not hold the server. */
export const NOBODY_PEEKING =
  'your Tade on the server is not running, so nothing can be said of a project’s checkout or notes'

/** What a frame may carry of one standing: room left for the frame's own words. */
const ROOM = MAX_FRAME - 1024

/** A user's Tade's reader: the standing of one of its projects, or why not in words. */
export type Look = (project: string) => Promise<ProjectStanding | string>

/** A user's Tade's reader of a project's checkout and notes, or why not in words. */
export type Peek = (ask: PeekAsk) => Promise<PeekNow | string>

/** Why a look or a peek at a project the user has no grant on is not answered. */
export const notYours = (project: string): string =>
  `you have no grant on ${project}, so nothing is said of it: an admin grants one`

export interface LooksOptions {
  /**
   * Whether `user` may see `project` now (`grants.ts`'s `mayRead`), read at
   * every ask. Their Tade reads the server's projects, every one of them, so
   * the grant is enforced here, before it is asked, never left to it.
   */
  mayRead?: (user: string, project: string) => boolean
}

export class Looks {
  private readonly by = new Map<string, Look>()
  private readonly peeks = new Map<string, Peek>()
  private readonly mayRead: (user: string, project: string) => boolean

  constructor(opts: LooksOptions = {}) {
    this.mayRead = opts.mayRead ?? (() => true)
  }

  /** A Tade holds its user's looks while it runs; the function given back lets go. */
  hold(user: string, look: Look): () => void {
    this.by.set(user, look)
    return () => {
      if (this.by.get(user) === look) this.by.delete(user)
    }
  }

  /** A Tade holds its user's peeks while it runs; the function given back lets go. */
  holdPeek(user: string, peek: Peek): () => void {
    this.peeks.set(user, peek)
    return () => {
      if (this.peeks.get(user) === peek) this.peeks.delete(user)
    }
  }

  async peek(user: string, ask: PeekAsk): Promise<PeekNow | string> {
    const peek = this.peeks.get(user)
    if (peek === undefined) return NOBODY_PEEKING
    if (!this.mayRead(user, ask.project)) return notYours(ask.project)
    try {
      const peeked = await peek(ask)
      if (typeof peeked === 'string') return peeked
      // Answered for exactly the project and the agent asked, and cut to fit whatever it read.
      if (peeked.project !== ask.project || peeked.task !== ask.task) {
        return `${ask.task ?? ask.project} was not what it answered about`
      }
      // Read against the schema before it is sent: a frame a client cannot
      // parse ends its socket, which is worse than a peek said in words.
      const fitted = PeekNow.safeParse(fitPeek(peeked, ROOM))
      if (!fitted.success) {
        const issue = fitted.error.issues[0]
        return `it could not say what ${ask.project}’s checkout holds: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`.slice(
          0,
          300,
        )
      }
      return fitted.data
    } catch (err) {
      return `it could not say what ${ask.project}’s checkout holds: ${(err as Error).message}`.slice(
        0,
        300,
      )
    }
  }

  async look(user: string, project: string): Promise<ProjectStanding | string> {
    const look = this.by.get(user)
    if (look === undefined) return NOBODY_LOOKING
    if (!this.mayRead(user, project)) return notYours(project)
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
