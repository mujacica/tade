import { type EventType, type TadeEvent, typeNow } from './events.ts'
import { usageKeyOf, usageMerged } from './spend-fold.ts'

// What the journal keeps, and what it is allowed to forget.
//
// `events.jsonl` is the truth and everything folds over all of it — spend,
// runtime, the statistics, the briefing — so what it keeps is what every one
// of those costs to read. On the machine this was written for it was 54 MB and
// 270,784 lines after eleven days, and 232,324 of those lines were a byte
// count per lane per second that nothing anywhere reads back.
//
// So the rule is one sentence: the journal keeps what only it remembers, and
// forgets the samples when there is no room for them. A laptop's `said_back`
// pointers are the one exception: they compact with their reply file
// (`workbench/laptop-replies.ts`). The rules here are pure — what may go, and
// how much of it fits — and the file work is the workbench's.

/**
 * The only events the ordinary sample compaction may ever drop.
 *
 * `output` and `input` are samples of bytes still in the lane's scrollback:
 * the journal holds `{bytes: N}` so a chatty agent cannot bloat it, and nothing
 * reads those old byte counts back. `panel_opened` is the other sample: a
 * trace of a UI open, read by `tade usage` as a lower bound once old samples
 * have gone. It is deliberately not a record status or a task state needs.
 *
 * Named by *type*, though all happen to be `trace`. Urgency says what is
 * dropped first when a subscriber falls behind, which is a different question
 * from what may be dropped from the file, and reading the first as the second
 * is silently destructive: `reflected` is `trace` too, and it is the only
 * record that a finished task was looked back over — dropped, Tade would look
 * again and spend a turn per task doing it. Everything else is worse still:
 * `commit_seen` and `check_ran` are written once precisely because `git log`
 * and a worktree's `checks.jsonl` cannot answer again later. So the list is
 * the list, and adding to it is a line somebody argues for.
 */
export const SAMPLED_TYPES: readonly EventType[] = ['output', 'input', 'panel_opened']

/** Whether a line is a sample compaction may drop, rather than a record. */
export function isSample(e: TadeEvent): boolean {
  return SAMPLED_TYPES.includes(typeNow(e.type))
}

/** How big the journal may get before Tade compacts it. */
export interface JournalPolicy {
  maxBytes: number
}

/**
 * The kinds of line compaction folds into a total.
 *
 * Neither is ever dropped: lines alike in everything but their counts become
 * one line with the counts added, so every fold that reads them gives the same
 * answer.
 *
 * - **`usage`**, one per message an agent was answered with: 612,561 lines and
 *   237 MB of a laptop's 484 MB journal, about twenty to a turn. Folded exactly
 *   as a window already folds them (`UsageFold`): a quarter hour, one run, every
 *   fact the same — which `core/test/spend-fold.test.ts` holds to `spendFrom`
 *   over the lines themselves. 237 MB of them folded is 12.
 * - **`schedule_fired` with nothing to show for it** — no task made, nothing
 *   proposed — which a watch writes every time it looks: 179,955 lines, 41 MB.
 *   A schedule's lines on one day are one line saying how many (`times`, read
 *   by `firedTimes`) and how many runs were missed, with the newest's `due`,
 *   which is all anything reads of them: how many times it ran, when it last
 *   came due, and the newest few to draw.
 *
 * **Nothing written on the newest day in the file is folded** (`newestDay`,
 * over the lines that travel), and no group of lines spans two days. That is
 * what lets another machine's copy follow a fold rather than be fetched again
 * (`@tade/workbench`'s `feeds.ts`): a copy is the lines as they were served,
 * and one whose newest line is on the same day as the origin's holds every
 * line the origin folds, so folding it by this same rule makes the same lines
 * the origin's chain is over. It is also why what a schedule's page draws of
 * today is what happened today.
 *
 * A `schedule_fired` that made a task is the record of that task's making, and
 * is never folded.
 */
export const FOLDED_TYPES: readonly EventType[] = ['usage', 'schedule_fired']

/**
 * What a line folds with — lines with the same key are one line — or null for
 * a line that is kept as it is.
 *
 * `newestDay` is the newest UTC day (`YYYY-MM-DD`) a line that travels was
 * written on in the file, and nothing written on it or after is folded. A key
 * names the day a line was written on, so a group never spans two.
 */
export function foldKeyOf(event: TadeEvent, newestDay: string): string | null {
  if (typeof event.seq !== 'number' || !Number.isFinite(event.seq)) return null
  const at = typeof event.ts === 'string' ? Date.parse(event.ts) : Number.NaN
  if (Number.isNaN(at)) return null
  const written = new Date(at).toISOString().slice(0, 10)
  if (written >= newestDay) return null
  const type = typeNow(event.type)
  // Nothing is opened inside a journal being compacted: every line is before
  // the window about to open, so none is split on it. A quarter hour is inside
  // one day, so a usage key already names the day.
  if (type === 'usage') return `u${usageKeyOf(event, Number.POSITIVE_INFINITY)}`
  if (type !== 'schedule_fired') return null
  const { schedule, due, ran, proposed, missed } = event.detail
  if (event.task !== null || proposed === true || typeof schedule !== 'string') return null
  if (typeof due !== 'string' || Number.isNaN(Date.parse(due))) return null
  if (missed !== undefined && (typeof missed !== 'number' || !Number.isFinite(missed))) return null
  const day = new Date(Date.parse(due)).toISOString().slice(0, 10)
  if (day >= newestDay) return null
  // Every other fact on the line, so a line written with something this does
  // not know about is never merged into one without it.
  const others = Object.keys(event.detail)
    .filter((name) => !['schedule', 'due', 'ran', 'missed', 'times'].includes(name))
    .sort()
    .map((name) => [name, event.detail[name]])
  return `s${JSON.stringify([schedule, day, written, ran !== false, event.urgency, event.lane, event.run, others])}`
}

/** Two lines with the same `foldKeyOf`, as one: the newer's, carrying what both counted. */
export function foldedTogether(a: TadeEvent, b: TadeEvent): TadeEvent {
  if (typeNow(a.type) === 'usage') return usageMerged(a, b)
  const [older, newer] = a.seq <= b.seq ? [a, b] : [b, a]
  const missed = (line: TadeEvent) =>
    typeof line.detail.missed === 'number' ? line.detail.missed : 0
  return {
    ...newer,
    detail: {
      ...newer.detail,
      missed: missed(older) + missed(newer),
      times: firedTimes(older) + firedTimes(newer),
    },
  }
}

/**
 * How many times a schedule came due on one `schedule_fired` line: one, or
 * what compaction folded into it (`FOLDED_TYPES`). Everything that counts a
 * schedule's runs counts this, never the lines.
 */
export function firedTimes(event: TadeEvent): number {
  const times = event.detail.times
  return typeof times === 'number' && Number.isInteger(times) && times > 0 ? times : 1
}

/**
 * How many of the sampled byte counts fit, newest first.
 *
 * The bound, and the whole of it: what cannot be dropped is taken off the
 * ceiling, and what is left is how much sampling there is room for. Newest
 * first because the newest is the only one anybody would ever look at, and
 * because it makes the answer stable — a quiet week does not evict the
 * morning's trace to make room for last month's.
 *
 * `recordBytes` alone over the ceiling gives 0, which is the honest answer:
 * every sample goes and the journal is still too big, and saying so is the
 * caller's job. It is never negative and never more than there are.
 */
export function sampledThatFit(
  recordBytes: number,
  sampled: readonly number[],
  maxBytes: number,
): number {
  let room = maxBytes - recordBytes
  let fit = 0
  for (let i = sampled.length - 1; i >= 0; i--) {
    const bytes = sampled[i] ?? 0
    if (bytes > room) break
    room -= bytes
    fit++
  }
  return fit
}
