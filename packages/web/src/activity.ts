import { AGENT, CURSOR, type MomentsIn } from './agent.ts'
import type { ActivityOut } from './protocol.ts'
import type { Reach } from './reach.ts'
import { inTime } from './request.ts'
import type { ServerOptions } from './serving.ts'

// One agent's moments alone, on its own route's query (`GET
// /api/agent/:project/:task?only=activity`, `&before=<cursor>`): what its
// Timeline reads. **Everything that happened to a task can be read on the
// phone**, so a Timeline scrolled to the oldest moment it holds asks for the
// ones before, and those are read out of the whole journal by the window's half
// (`WebActivity`) — the window itself holds only its newest lines.
//
// Neither its screen nor its conversation is in the answer, so asking for it
// makes the window read neither: the conversation is up to forty cleaned turns
// a Timeline never draws.

/**
 * How long reading the journal further back may take before the page is told
 * it could not be read now. An indexed page is milliseconds; this is for a
 * disk that has stopped answering.
 */
export const ACTIVITY_MS = 5_000

/** The window's half: one task's moments, read out of the whole journal. */
export interface WebActivity {
  /**
   * At most `most` of `task`'s moments from before the cursor `before`,
   * newest first, and where the ones before those are — null where they reach
   * its first. Null is a journal that could not be read.
   */
  before(task: string, before: string, most: number): Promise<MomentsIn | null>
}

/** What a query asks of the agent route about its moments. */
export type ActivityWanted =
  /** The whole answer: moments, screen and conversation. */
  | { kind: 'agent' }
  /** Its moments alone: the newest, or the stretch before a cursor. */
  | { kind: 'activity'; before: string | null }
  /** A cursor that does not look like one, which is never carried to the window. */
  | { kind: 'malformed' }

/**
 * Whether a query asks for the moments alone. `before` is a stretch further
 * back, which carries nothing of now, so it is the moments alone whatever
 * `only` says.
 */
export function activityWanted(query: URLSearchParams): ActivityWanted {
  const before = query.get('before')
  if (before !== null) {
    return CURSOR.test(before) ? { kind: 'activity', before } : { kind: 'malformed' }
  }
  return query.get('only') === 'activity' ? { kind: 'activity', before: null } : { kind: 'agent' }
}

/**
 * One agent's moments for one device: the newest the window holds, or — with
 * `before` — the stretch before it, read out of the journal.
 */
export async function activityHere(
  task: string,
  before: string | null,
  reach: Reach,
  opts: Pick<ServerOptions, 'readingFor' | 'activity'>,
): Promise<ActivityOut> {
  const reading = opts.readingFor(reach)
  if (before === null) return reading.activity(task)
  // A task this device does not read is answered without asking the journal.
  const none = reading.activity(task, { activity: [], earlier: null })
  // Absent, what the window holds is all there is: nothing before it.
  if (!none.here || opts.activity === undefined) return none
  // The window's half says a journal it could not read where it happened, and answers null.
  const read = await inTime(opts.activity.before(task, before, AGENT.activity), ACTIVITY_MS, null)
  // The cursor asked goes back as it came, so the page asks again rather than
  // taking a journal that did not answer for the first moment.
  if (read === null) return { ...none, earlier: before, unread: 'could not read' }
  return reading.activity(task, read)
}
