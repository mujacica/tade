import {
  type Config,
  INTAKE_SOURCES,
  type InboxRow,
  type IntakeSource,
  type Schedule,
  type SourceStanding,
  type SourceWatch,
  sourcesStanding,
  type Watched,
} from '@tade/core'
import type { WatchOffer } from '@tade/extensions-core'
import type { IntakeIn, SourceIn, WouldIn } from '@tade/web'
import { intakeGrant, intakeWouldRun, materialOf, type TemplateDeps } from '@tade/workbench'
import { type IntakeBody, intakeIn, intakeTitles, sourcesIn } from '../away-factory.ts'
import type { FactoryHeld, RunFrom } from './web-beat.ts'

// The factory floor, folded once and handed to the away view.
//
// **A fold the window keeps, not work a request starts.** The rule the away
// view is held to is that no handler does any work and nothing is built for
// nobody: every read answers from what the window already has. The inbox is
// already that — a fold of the journal and the task files, refolded when a line
// that could change it is written — and this adds the three things a factory
// floor needs that the inbox fold did not have:
//
// 1. **The bodies.** `materialOf` reads the context file Tade wrote, once per
//    request, kept by the request *and its hash* — so a request somebody
//    edited is read again and one that has not moved is not. Tade keeps no
//    second copy of a stranger's words, so this is the only place they are.
// 2. **The doors.** A grant out of the config, the watch that looks with it out
//    of the extension host, and that watch's own looks out of the journal.
//    Together they are the difference between *nothing has been handed over*
//    and *this connector has been answering 429 since Tuesday*.
// 3. **What approving would start.** `intakeWouldRun`, which **describes the
//    work that exists** rather than simulating work that does not.
//
// The stored workflows are not among them: nothing a device or another machine
// draws reads one, so they are not read off disk for away at all
// (`COLLECTIONS` in `@tade/web`'s `protocol.ts`).

/**
 * The doors, folded out of the config, the watches and the journal.
 *
 * **Pure once it is handed those three**, which is what lets the nine states be
 * tested exhaustively: `sourceStandingOf` decides and this is only the
 * gathering. A source with no watch is `unwatched` rather than missing from the
 * list — a door nobody looks through is still a door, and its absence from a
 * list is exactly the silence this collection exists to break.
 *
 * What a watch has done is asked of whoever holds it whole (`Live.watchedOf`),
 * never folded here out of a window of lines: a watch whose last look was
 * before the window's last 500 would be a door that never looked.
 */
export function doorsOf(parts: {
  config: Config
  watched: (schedule: string) => Watched
  schedules: readonly (Schedule & { paused?: boolean })[]
  watches: readonly WatchOffer[] | null
}): SourceStanding[] {
  const asked = new Map<string, Watched>()
  return sourcesStanding(INTAKE_SOURCES, (source) => ({
    grant: intakeGrant(parts.config, source as IntakeSource),
    watch: watchFor(source, parts, asked),
  }))
}

/** The watch that looks with one source, and what it has done. */
function watchFor(
  source: string,
  parts: {
    watched: (schedule: string) => Watched
    schedules: readonly (Schedule & { paused?: boolean })[]
    watches: readonly WatchOffer[] | null
  },
  asked: Map<string, Watched>,
): SourceWatch | null {
  // **The watch declares which source it is** (`WatchOffer.intake`), rather
  // than a name being matched: the thing that reads a source is what knows
  // which one, and guessing from an id would break the first time somebody
  // named one differently.
  const offer = (parts.watches ?? []).find((one) => one.intake === source) ?? null
  if (offer === null) return null
  const schedule =
    parts.schedules.find((one) => one.does.kind === 'watch' && one.does.watch === offer.id) ?? null
  if (schedule === null) {
    return { id: offer.id, schedule: '', every: offer.every, paused: false, watched: null }
  }
  const held = asked.get(schedule.id) ?? parts.watched(schedule.id)
  asked.set(schedule.id, held)
  return {
    id: offer.id,
    schedule: schedule.id,
    every: schedule.when.every ?? offer.every,
    paused: schedule.paused === true,
    watched: held,
  }
}

/** Every title a watch found, by the request it is about. */
export function titlesOf(
  events: readonly { type: string; detail: Record<string, unknown> }[],
): Map<string, string> {
  const found: { key: string; title: string }[] = []
  for (const event of events) {
    if (event.type !== 'watch_found') continue
    const key = event.detail.key
    const title = event.detail.title
    if (typeof key !== 'string' || typeof title !== 'string') continue
    found.push({ key, title })
  }
  return intakeTitles(found)
}

/**
 * The bodies, read once each and kept by the request and its hash.
 *
 * Keyed by both because the hash is the whole point of keeping one: a request
 * somebody edited after Tade made work for it has a new hash, so it is read
 * again, and one that has not moved is never read twice. A read that failed is
 * kept too — as its own sentence — because retrying a missing file on every
 * fold is a file read per request per journal line.
 */
export class Bodies {
  private readonly held = new Map<string, IntakeBody>()

  /** Read whatever is not held yet. Awaited off the drawing thread. */
  async fill(home: string, rows: readonly InboxRow[]): Promise<void> {
    for (const row of rows) {
      const key = `${row.item}@${row.hash}`
      if (this.held.has(key)) continue
      // The whole sentence, never cut: the away view scrubs its paths
      // (`withoutPaths`, in `@tade/web`'s factory) and shortens nothing.
      const read = await materialOf(home, row).catch((err: unknown) => ({
        body: null,
        problem: `the request could not be read: ${String(err)}`,
      }))
      this.held.set(key, { body: read.body, problem: read.problem })
    }
    // Anything whose request is gone or has moved on: dropped, so the map does
    // not grow with every edit anybody ever makes to a ticket.
    const wanted = new Set(rows.map((row) => `${row.item}@${row.hash}`))
    for (const key of [...this.held.keys()]) if (!wanted.has(key)) this.held.delete(key)
  }

  /** What is held, by the request's own item key. */
  byItem(rows: readonly InboxRow[]): Map<string, IntakeBody> {
    const out = new Map<string, IntakeBody>()
    for (const row of rows) {
      const held = this.held.get(`${row.item}@${row.hash}`)
      if (held !== undefined) out.set(row.item, held)
    }
    return out
  }
}

/** Which requests are worth working out an answer for: the ones waiting on somebody. */
export const DECIDABLE: readonly InboxRow['state'][] = ['proposed', 'held']

/**
 * What approving each waiting request would start.
 *
 * **Only the ones somebody is being asked to decide about.** Working one out
 * reads a task file per task and folds the journal for what is busy, so doing
 * it for every answered request on every refold is work nobody asked for — and
 * for a request nobody can approve the answer is already on the row
 * (`because`, out of `whyNotAct`).
 *
 * `plans: null` is the honest answer and not a gap: only the process
 * supervising the agents can read a plan window, and this runs in it — but the
 * away view's own money is the `spend` grant's, and `limits` is where the
 * figures are, so the window's plan standing is left for the Spend screen
 * rather than folded into a sentence a device may not be allowed to read.
 */
export async function wouldOf(
  deps: TemplateDeps,
  rows: readonly InboxRow[],
): Promise<Map<string, WouldIn>> {
  const out = new Map<string, WouldIn>()
  for (const row of rows) {
    if (!DECIDABLE.includes(row.state)) continue
    const would = await intakeWouldRun(deps, row, null).catch((err: unknown) => ({
      starts: [],
      grant: [],
      limits: [],
      // Not swallowed: a preview that could not be worked out is a preview
      // nobody should read as *nothing would happen*.
      problems: [`what approving it would start could not be worked out: ${String(err)}`],
      warnings: [],
    }))
    out.set(row.item, {
      starts: would.starts.map((start) => ({
        task: start.task,
        project: start.project,
        workspace: start.workspace,
        done: start.done,
        produces: start.produces,
        touches: [...start.touches],
        after: start.after.map((wait) => ({ task: wait.task, why: wait.why ?? '' })),
        parked: start.parked,
      })),
      grant: [...would.grant],
      limits: [...would.limits],
      problems: [...would.problems],
      warnings: [...would.warnings],
    })
  }
  return out
}

/**
 * Which request each run came from, and what it was stamped from.
 *
 * Out of the inbox rather than out of the task files, because the task files do
 * not say: an effort is a name several tasks share, and which *request* made
 * them is the journal's answer. A run nobody asked for from outside has no
 * entry, which is the honest shape — most runs are the owner's own.
 */
export function runsFromOf(
  rows: readonly InboxRow[],
  efforts: ReadonlyMap<string, string>,
): Map<string, RunFrom> {
  const out = new Map<string, RunFrom>()
  for (const row of rows) {
    const effort = row.tasks.map((task) => efforts.get(task) ?? '').find((name) => name !== '')
    if (effort === undefined || out.has(effort)) continue
    out.set(effort, {
      item: row.item,
      source: row.source,
      stamp: row.template === null ? null : { ...row.template },
      retries: row.attempts,
    })
  }
  return out
}

/** The whole fold, as the away view takes it. */
export function factoryHeld(parts: {
  rows: readonly InboxRow[]
  bodies: ReadonlyMap<string, IntakeBody>
  titles: ReadonlyMap<string, string>
  efforts: ReadonlyMap<string, string>
  would: ReadonlyMap<string, WouldIn>
  doors: readonly SourceStanding[]
}): FactoryHeld {
  const intake: readonly IntakeIn[] = intakeIn(parts.rows, {
    bodies: parts.bodies,
    titles: parts.titles,
    efforts: parts.efforts,
    would: parts.would,
  })
  const sources: readonly SourceIn[] = sourcesIn(parts.doors)
  return { intake, sources, runFrom: runsFromOf(parts.rows, parts.efforts) }
}
