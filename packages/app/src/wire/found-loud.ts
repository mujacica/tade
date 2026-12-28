import type { Schedule, Watched } from '@tade/core'
import { findingLanding } from '@tade/core/pure'
import type { FoundNow } from '@tade/web'
import { Kept } from './kept.ts'

// What the automations have found, as the push beat and the window's desktop
// notice read it (`findingLoud`, `@tade/web`'s `noticed.ts`): one row per
// finding, keyed by its schedule and its own key, with the two facts that
// decide whether anybody past its thread hears of it — its automation is loud,
// or it proposes work. Everything else about a finding is its thread's.

/** One finding's key across every watch: its schedule, and its own key. */
export const foundKey = (schedule: string, key: string): string => `${schedule}\n${key}`

/**
 * Every finding of every watch schedule, as `FoundNow`.
 *
 * Proposes work where it made some: parked for the orchestrator (`proposed`),
 * or started by a schedule that decides itself (a task, told nobody). A
 * finding told to the orchestrator, handed to an agent already on it, or one
 * that could not start proposes nothing.
 */
export function foundNowOf(
  schedules: readonly Schedule[],
  watchedOf: (schedule: string) => Watched,
): FoundNow[] {
  const out: FoundNow[] = []
  for (const schedule of schedules) {
    const does = schedule.does
    if (does.kind !== 'watch') continue
    const loud = does.loud === true
    for (const finding of watchedOf(schedule.id).findings) {
      const landed = findingLanding(schedule, finding.key)
      out.push({
        key: foundKey(schedule.id, finding.key),
        project: schedule.project,
        title: finding.title,
        proposed:
          finding.proposed === true ||
          (finding.task !== null && finding.told === null && finding.problem === null),
        loud,
        ...(landed === null ? {} : { thread: landed.thread }),
      })
    }
  }
  return out
}

/** What `FoundKept` reads of the window: its journal's fold and its schedules. */
export interface FoundSource {
  live: { readonly revision: number; watchedOf(schedule: string): Watched } | null
  schedules(): readonly Schedule[]
}

/**
 * `foundNowOf`, kept until the journal moves (`Live.revision`): read on the
 * push beat and the window's look, and a finding is only ever a journal line.
 */
export class FoundKept {
  private readonly kept = new Kept<readonly FoundNow[]>()

  of(source: FoundSource): readonly FoundNow[] {
    const live = source.live
    if (live === null) return []
    return this.kept.of([live, live.revision], () =>
      foundNowOf(source.schedules(), (id) => live.watchedOf(id)),
    )
  }
}
