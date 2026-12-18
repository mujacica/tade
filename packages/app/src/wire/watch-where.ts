import { nothingToWatch, type Schedule } from '@tade/core'
import type { Wiring } from './context.ts'

// A watch whose project is not open here (`nothingToWatch`) does not look, and
// is not a look: nothing is fired, nothing is written and nothing is said. It
// was written down as a quiet `watch_checked` and said "once, when it starts
// being true" — which is every time somebody closes a project, one line per
// watch it had (four standing watches each), in the transcript and in the
// orchestrator's "Since you last heard". Closing a project is a decision
// somebody just made; telling them back about it, once for every watch, is
// noise. And a look written while it was closed stood between the last real
// look and the next one, so the first look after opening it again said what
// it found as though it were new, even when nothing had changed.
//
// Skipped, never removed: closing the project paused it (`PAUSED_BY_CLOSING`,
// `wire/projects.ts`), and this is for one closing did not pause. The fold
// keeps everything it found, and opening the project again resumes it and is
// the next look — one, however many it missed (`missed: 'once'`) — compared
// with the last look that really happened.

/** Whether a watch has nothing to watch here because its project is not open, and the words for it. */
export function notLooking(wire: Wiring, one: Pick<Schedule, 'name' | 'project'>): string | null {
  const nothing = nothingToWatch(one.project, Object.keys(wire.opts.config.projects))
  return nothing === null ? null : `${one.name}: ${nothing}`
}
