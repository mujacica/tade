import { statSync } from 'node:fs'
import { type TadeEvent, type Watched, watchedFrom } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'
import { readJournalSince } from '@tade/workbench/events'
import { readSchedules } from '@tade/workbench/schedules'
import type { Found, Look, ReviewRecord } from './report.ts'
import { type Review, readReviews, reviewsPath } from './reviews.ts'
import { whoseInTime } from './whose.ts'

// What Jev knows about itself, folded out of the journal and the review log.
//
// Derived, like everything else: the looks a watch took, what each found and
// what became of it are the journal's, and the readings are the one thing that
// cannot be asked again. Nothing here asks anybody anything, costs money or
// needs a key — which is what lets the status bar, the view, the brief and
// jev_findings all be the same read.

/** The events this read is folded from, and how far into the journal they got. */
const WATCHED = ['watch_checked', 'watch_found', 'task_done'] as const

/**
 * The last record read, when, and where in the journal it got to.
 *
 * The status bar asks every few seconds whether anybody is looking or not, so
 * this is asked far oftener than it changes. A moment's cache answers the
 * repeat asks; the offset answers the rest, because the journal only grows and
 * the hundred events this folds were all read the first time. Reading the whole
 * file on that beat is exactly what makes a window heavy — 204 ms and 313 MB of
 * garbage to find 101 events among 232,000 — and it got worse every hour the
 * window stayed open, which is what a periodic spike nobody could place was.
 */
let lastRead: {
  home: string
  at: number
  record: ReviewRecord
  readTo: number
  /** The events read, by the schedule they name: a watch's fold reads its own and no other's. */
  bySchedule: Map<string, TadeEvent[]>
  /** Each watch's fold, and how many of its events it was folded from. */
  watched: Map<string, { of: number; watched: Watched }>
  finished: Set<string>
} | null = null

/**
 * The review log as last read, and the size and time of the file it was read
 * from. It is 35 MB on a machine that has reviewed for a month, read and parsed
 * on the window's thread: ~130 ms of every beat this record is asked on, for a
 * file that is written a few times an hour. A file of the same size and time is
 * the same file, and hands back the same list.
 */
let reviewsRead: { home: string; size: number; mtimeMs: number; reviews: Review[] } | null = null

function reviewsOf(home: string): Review[] {
  // No log yet is -1: read as `readReviews` reads it, which is an empty list.
  // Anything else a stat throws is thrown, as `readFileSync` would.
  const stat = statSync(reviewsPath(home), { throwIfNoEntry: false })
  const size = stat?.size ?? -1
  const mtimeMs = stat?.mtimeMs ?? -1
  const was = reviewsRead
  if (was && was.home === home && was.size === size && was.mtimeMs === mtimeMs) return was.reviews
  const reviews = readReviews(home)
  reviewsRead = { home, size, mtimeMs, reviews }
  return reviews
}

/**
 * What was read a moment ago is no longer what happened: read it again.
 *
 * The moment's cache goes and the offset stays. This is called just after
 * something was written to the journal, and what was written was appended —
 * so the bytes already folded are still those bytes, and reading the file
 * again from the start would only find them a second time.
 */
export function forgetRead(): void {
  if (lastRead) lastRead = { ...lastRead, at: Number.NEGATIVE_INFINITY }
}

/**
 * An event as this keeps it, for as long as the window is open: without where
 * a look's next one starts (`since`), which nothing folded here reads. For a
 * watch over every branch that is every branch's commit, written again at each
 * look — on 26 Nov the Mac's `watch_checked` lines came to 421 MB of a 762 MB
 * journal, nearly all of it that, and all of it held here from the first read.
 */
export function held(event: TadeEvent): TadeEvent {
  if (event.type !== 'watch_checked' || !('since' in event.detail)) return event
  const { since: _since, ...detail } = event.detail
  return { ...event, detail }
}

/** What the record says, read from the journal and the review log. Asks nobody anything. */
export async function recordOf(ctx: ExtensionContext, keepMs = 0): Promise<ReviewRecord> {
  const fresh = lastRead
  if (keepMs > 0 && fresh && fresh.home === ctx.home && ctx.now() - fresh.at <= keepMs) {
    return { ...fresh.record, now: ctx.now() }
  }
  // From where the last read got to: the journal is append-only, so the events
  // already folded cannot have changed, and a beat with nothing new reads
  // nothing at all. A shorter file was rotated rather than appended to, which
  // `readJournalSince` says by starting over, and what it hands back is then
  // the whole journal rather than a delta.
  const had = fresh?.home === ctx.home ? fresh : null
  const since = await readJournalSince(ctx.home, { types: WATCHED }, had?.readTo ?? 0)
  const read = since.events.map(held)
  // Appended to what was kept, never copied: on the window's beat this is
  // ~290,000 events, and copying them was the least of it — every watch's fold
  // walked all of them for its own few (`watchedFrom` keeps one schedule's), 90
  // watches over, which was most of a 650 ms freeze every ten seconds.
  const appended = since.readFrom === (had?.readTo ?? 0) && had !== null
  const bySchedule = appended ? had.bySchedule : new Map<string, TadeEvent[]>()
  const kept = appended ? had.watched : new Map<string, { of: number; watched: Watched }>()
  // It started over, so what it hands back is the whole journal rather than a
  // delta — and what was held of a file that is no longer that file goes with it.
  const finished = appended ? had.finished : new Set<string>()
  for (const event of read) {
    if (event.type === 'task_done' && event.task) finished.add(event.task)
    const schedule = event.detail.schedule
    if (typeof schedule !== 'string') continue
    const into = bySchedule.get(schedule)
    if (into) into.push(event)
    else bySchedule.set(schedule, [event])
  }
  const looks: Look[] = []
  const findings: Found[] = []
  let schedules: ReturnType<typeof readSchedules> = []
  try {
    schedules = readSchedules(ctx.home)
  } catch {
    // No schedules file is the normal case, not an error.
  }
  for (const schedule of schedules) {
    if (schedule.does.kind !== 'watch' || !schedule.does.watch.startsWith(`${ctx.extension}.`)) {
      continue
    }
    // Folded again only when the watch has a line it was not folded from.
    const own = bySchedule.get(schedule.id) ?? []
    const was = kept.get(schedule.id)
    const watched = was && was.of === own.length ? was.watched : watchedFrom(own, schedule.id)
    kept.set(schedule.id, { of: own.length, watched })
    looks.push(...watched.looks)
    findings.push(...watched.findings)
  }
  // Each watch hands its looks over newest first, but jev.review, jev.verdicts
  // and jev.mistakes are three watches, and three newest-first lists laid end
  // to end are not one: `looks[0]` is what the strip and the brief read as the
  // last look, so it has to be the newest of all of them, not the first
  // watch's newest.
  looks.sort((a, b) => b.at - a.at)
  const record: ReviewRecord = {
    reviews: reviewsOf(ctx.home),
    looks,
    findings,
    finished: new Set(finished),
    now: ctx.now(),
  }
  lastRead = {
    home: ctx.home,
    at: ctx.now(),
    record,
    readTo: since.readTo,
    bySchedule,
    watched: kept,
    finished,
  }
  return record
}

/**
 * The record as the window reads it on its beat — the Jev page, the brief and
 * the `findings` hook — with whose each reading is read back out of its
 * commits as far as the deadline allows (`whoseInTime`).
 */
export async function whoseRecordOf(ctx: ExtensionContext, keepMs = 0): Promise<ReviewRecord> {
  const record = await recordOf(ctx, keepMs)
  return { ...record, reviews: await whoseInTime(ctx, record.reviews) }
}
