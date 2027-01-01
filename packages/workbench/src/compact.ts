import { createReadStream, type Stats } from 'node:fs'
import { open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import type { TadeEvent } from '@tade/core/events'
import { travels } from '@tade/core/feeds'
import {
  foldedTogether,
  foldKeyOf,
  isSample,
  type JournalPolicy,
  sampledThatFit,
} from '@tade/core/journal'
import { rename } from '@tade/core/rename'
import { JOURNAL_OVER_SAID } from '@tade/core/standing'
import {
  Cursors,
  carrying,
  type QuietCarried,
  QuietLooks,
  type QuietSaid,
} from '@tade/core/watch-looks'
import type { IndexedRow } from './event-index.ts'

// Compacting the journal: dropping the lines that were only samples, and
// keeping every line that is the only record there is of itself. Lane bytes
// stay in scrollback; panel opens are trace samples, and `tade usage` says
// when their remaining counts are lower bounds rather than pretending the
// dropped opens never happened.
//
// Why this and not a roll. Rolling bounds the file and not the fold, and every
// statistic here is a fold over all of history — `spendFrom`, `runtimeFrom`,
// `statsFrom`, `commit_seen`, `check_ran`. So a roll leaves two choices and
// both are worse: readers that do not follow it, and every total silently gets
// smaller on the day it happens, which is the one failure this codebase names
// as worse than no statistic at all; or readers that do, and the fold is
// exactly as long as it was, the roll having bought a second file to forget.
// Dropping the samples buys a smaller file, and leaves one replayable
// sequence behind rather than a sequence split across
// files that `seq`, `scanTail` and the index rebuild would all have to learn.
//
// What this ordinary pass does not bound is the part nobody may delete. After the samples
// are gone the journal is commits, checks, turns, what they cost and what you
// said, and it grows with the work — about a megabyte a day on the machine
// this was measured on. That is said out loud when the file is still over its
// ceiling with nothing droppable left in it, rather than met by deleting a
// record to hit a number.
//
// And what it does not do is compact for a crumb. A journal whose record alone
// is over the ceiling can never get under it, so before this every open that
// found any new sample at all dropped it: 14 of 26 window opens on the machine
// this was measured on, the last taking 54.4 MB to 53.9 MB, each a rewrite of
// the whole file and — until the index learned to forget rows — a rebuild of
// the index, seven seconds before the window drew anything. So a compaction
// has to be worth `LEAST_GAIN` of the file, and the look that decides it is
// remembered (`events.jsonl.survey`), so that deciding not to costs a `stat`
// and not a read of every line.
//
// One thing it writes rather than drops: a watch's look from before
// `sinceSaid`, whose cursor is the one the look before it left, is written as
// a look is written now — `sinceSame` in its place (`Cursors`). Nothing is
// lost, because every reader takes `sinceSame` as the cursor before, and it
// was 323 MB of the Mac's 785 MB journal on 28 Nov, which no amount of
// dropping samples could ever have touched.
//
// And one thing it folds rather than drops: `usage` and `schedule_fired` lines
// with nothing to show for them, alike in everything but their counts, written
// as one line with the counts added (`FOLDED_TYPES`). On a laptop's 484 MB
// journal on 7 Dec they were 278 MB of it, and folded would be 13 — and every
// total read out of them the same. Both travel to the person's other machines,
// so a journal that folded begins a new epoch (`workbench.ts`), and a copy
// elsewhere folds itself by the same rule (`foldCopy`) and goes on from where
// the origin's chain says the two agree, rather than being fetched again.
//
// And one more it folds: a watch's look from before `quietLook` that said what
// the look before it said goes, and the next look of that watch that stays
// carries it in its `quiet` (`QuietLooks`), as a look is written now. Every
// count of looks reads the same; it was 58 MB of the Mac's 397 MB journal on
// 28 Dec. A look does not travel, so this is not a fold a copy follows, and it
// is counted apart from `folded` (`quieted`), which begins a new epoch.

/** What a compaction did, for the line that says it happened. */
export interface Compaction {
  /**
   * Lines the file had — when nothing was dropped, as of the last time it was
   * read through, which a compaction that declined may not have done.
   */
  read: number
  /** Journal lines dropped: old samples, and reply pointers compacted with their file. */
  dropped: number
  /** Reply words dropped beside those pointers, when the laptop's copy was compacted. */
  laptopReplies?: number
  /** A sidecar the journal was compacted without, said rather than left silent. */
  warning?: string
  /**
   * Watch looks written again with `sinceSame` in place of a cursor that had
   * not moved (`Cursors`), as they now are: what the index writes again.
   */
  restated: TadeEvent[]
  /** Lines folded into another (`FOLDED_TYPES`): each is in `gone`, and what it went into in `merged`. */
  folded: number
  /** The lines that carry what was folded into them, written again under their own numbers. */
  merged: TadeEvent[]
  /** Quiet watch looks folded into a later look of their watch (`QuietLooks`): each is in `gone`, what carries it in `merged`. */
  quieted: number
  /**
   * The lines dropped, by number and by the word each was written as: what
   * the index takes out, rather than being thrown away and built again.
   */
  gone: IndexedRow[]
  bytesBefore: number
  bytesAfter: number
  /**
   * Why the file is still over its ceiling, when it is — in a sentence, for
   * the warning. Null when it fits, which is the ordinary outcome.
   */
  stillOver: string | null
  /**
   * The highest `seq` the file held **before** anything was dropped.
   *
   * Compaction keeps the newest samples first, so the file ordinarily still
   * ends where it did and the tail recovers the same number. Where the record
   * alone is over the ceiling there is room for no sample at all and every
   * one goes, the last line included — and then the tail reaches lower than
   * the file once did, and the next window hands numbers that have been used
   * to different events. So the mark is measured here, where every line is
   * read anyway, and the caller carries the numbering on from it instead of
   * from whatever happened to survive. Nothing is kept to hold a number and
   * no line is rewritten: the number is a reading of what was there.
   */
  seqHigh: number
}

/**
 * The least a compaction must take out, as a share of the file, to be done.
 *
 * Rewriting the file is a read and a write of all of it — half a second on a
 * 54 MB journal, on a window open somebody is waiting through — and what a
 * crumb buys is nothing anybody can see: the file is the size it was, give or
 * take, and every fold over it costs what it did. So the ceiling is met to
 * within this much, and a journal whose record alone is over the ceiling
 * keeps its samples until they are this much of it, then loses them all at
 * once. Three percent of a 16 MB journal is half a megabyte.
 */
export const LEAST_GAIN = 0.03

/**
 * Compact `path` in place, if it is over the ceiling and has enough to drop.
 *
 * Returns null when nothing was done and there is nothing to say, which is the
 * common case and costs a `stat` — two, over the ceiling, and a small read of
 * what the last look found. The caller must hold the home lock: this rewrites
 * the file that is the truth, and two writers would interleave.
 *
 * Nothing is destroyed until a whole, fsync'd copy exists beside it: the kept
 * lines are written to a temp file, flushed to the disk and only then renamed
 * over the journal. A crash anywhere before the rename leaves the journal
 * exactly as it was, plus a temp file the next compaction overwrites.
 */
export async function compactJournal(
  path: string,
  policy: JournalPolicy,
): Promise<Compaction | null> {
  const before = await stat(path).catch(() => null)
  if (!before?.isFile() || before.size <= policy.maxBytes) return null
  const least = before.size * LEAST_GAIN

  // What the last look found, if it was a look at this file. Every byte since
  // could be a sample, and fitting never takes out more than the file is over
  // by and one line more, so the most this could drop is the smaller of the
  // two — and under `least`, the file need not be read to know the answer.
  const known = await recall(path, before)
  if (known && mostDroppable(known, before.size, policy) < least) {
    return declined(known, before.size, policy)
  }

  // First pass: what is in there, and how many of the samples there is room
  // for. A journal whose weight is all record has nothing for this to do, and
  // finding that out must not cost a rewrite of it — so the write only
  // happens once there is a reason for one.
  const survey = await weigh(path)
  // The record as it will be written, which is what the samples must fit beside.
  const record =
    survey.recordBytes - survey.restatedBytes - survey.foldedBytes - survey.quietedBytes
  const fit = sampledThatFit(record, survey.sampled, policy.maxBytes)
  const dropped = survey.sampled.length - fit
  const gain =
    survey.sampled.slice(0, dropped).reduce((a, b) => a + b, 0) +
    survey.restatedBytes +
    survey.foldedBytes +
    survey.quietedBytes
  const nothing =
    dropped === 0 && survey.restated === 0 && survey.folded === 0 && survey.quieted === 0
  if (nothing || gain < least) {
    const looked = weighed(survey, before.size)
    await remember(path, before, looked)
    return declined(looked, before.size, policy)
  }

  const tmp = `${path}.compacting`
  let wrote: Rewritten
  try {
    wrote = await rewrite(path, tmp, dropped, survey.plan)
    await rename(tmp, path)
  } catch (cause) {
    await rm(tmp, { force: true }).catch(() => {})
    throw cause
  }
  // What is in the file now is known without reading it: the same record,
  // and the samples that fitted.
  const after = await stat(path).catch(() => null)
  if (after) {
    await remember(
      path,
      after,
      weighed(
        {
          ...survey,
          records: survey.records - survey.folded - survey.quieted,
          recordBytes: record,
          sampled: survey.sampled.slice(dropped),
          restated: 0,
          restatedBytes: 0,
          folded: 0,
          foldedBytes: 0,
          quieted: 0,
          quietedBytes: 0,
        },
        after.size,
      ),
    )
  }
  return {
    read: survey.records + survey.sampled.length,
    dropped,
    restated: wrote.restated,
    folded: wrote.folded,
    merged: wrote.merged,
    quieted: wrote.quieted,
    gone: wrote.gone,
    bytesBefore: before.size,
    bytesAfter: wrote.bytes,
    stillOver:
      wrote.bytes > policy.maxBytes
        ? tooBig(wrote.bytes, policy, survey.records - survey.folded - survey.quieted)
        : null,
    seqHigh: survey.seqHigh,
  }
}

/**
 * Nothing dropped, and whether that needs saying.
 *
 * Over the ceiling with the record alone over it too, it does: that is the
 * person's to act on, every open, as it always was. Otherwise the file is
 * over by less than `LEAST_GAIN` and that is the tolerance, not news.
 */
function declined(known: Weighed, bytes: number, policy: JournalPolicy): Compaction | null {
  if (known.recordBytes - known.foldedBytes - known.quietedBytes <= policy.maxBytes) return null
  // The count is said only where it is this file's own: a look with no
  // samples in it, at the file as it is now.
  const exact =
    known.samples === 0 && known.folded === 0 && known.quieted === 0 && known.bytes === bytes
  return {
    read: known.records + known.samples,
    dropped: 0,
    restated: [],
    folded: 0,
    merged: [],
    quieted: 0,
    gone: [],
    bytesBefore: bytes,
    bytesAfter: bytes,
    stillOver: tooBig(bytes, policy, exact ? known.records : null),
    seqHigh: known.seqHigh,
  }
}

/**
 * The most a compaction of a file `bytes` long could drop, from an older look
 * at it.
 *
 * Every byte appended since could be a sample. And fitting never takes out
 * more than the file is over by and one line more — `sampledThatFit` stops at
 * the first sample with no room — where the line is the longest the look saw,
 * so a longer one since makes this low by the difference: a decline of a
 * compaction a few hundred bytes past `LEAST_GAIN`, which the next open does.
 */
function mostDroppable(known: Weighed, bytes: number, policy: JournalPolicy): number {
  const grown = bytes - known.bytes
  const samples = known.sampledBytes + grown
  const fitting = bytes - policy.maxBytes + known.longest
  // What was appended since could as well be looks to restate or lines to
  // fold, which fitting does not bound — and is counted once, in `fitting`'s
  // share, which is never less than it.
  return (
    known.restatedBytes +
    known.foldedBytes +
    known.quietedBytes +
    Math.min(samples, Math.max(0, fitting) + grown)
  )
}

/**
 * Why the file is still over its ceiling, for the warning.
 *
 * `records` is null where the look it is from is older than the file, which
 * is every decline made without reading it: then no number is said, because
 * the one there is would be the file's as it was.
 */
function tooBig(bytes: number, policy: JournalPolicy, records: number | null): string {
  const left =
    records === null
      ? ` but what sampled output there is, under ${LEAST_GAIN * 100}% of it and not worth` +
        ' rewriting it for: the rest is the only record there is of a'
      : `: those ${records} lines are the only record there is of a`
  return (
    // Begun as `standingWarnings` knows it, so a window that opens under the
    // ceiling stops listing it.
    `${JOURNAL_OVER_SAID}${mb(bytes)} MB, over the ${mb(policy.maxBytes)} MB it may be, and nothing` +
    ` left in it may be dropped${left} commit, a check, a turn or something you said.` +
    ' Raise journal.max_mb if this is the size it is.'
  )
}

function mb(bytes: number): string {
  return (bytes / 1_048_576).toFixed(1)
}

/** What the file holds, in the two weights the rule needs. */
interface Survey {
  /** Lines that are the only record there is of themselves. */
  records: number
  recordBytes: number
  /** The byte length of each sampled line, oldest first. */
  sampled: number[]
  /**
   * The highest `seq` in the file, whether its line survives or not, and
   * whatever order the numbers are in — a journal is appended in order, but a
   * `max` costs the same as reading the last one and is right either way.
   * A line that will not parse has no number, like everywhere else.
   */
  seqHigh: number
  /** The longest sampled line, which is how far past the ceiling fitting can reach. */
  longest: number
  /** Watch looks a rewrite writes with `sinceSame` (`Cursors`), all of them records. */
  restated: number
  /** What writing them that way takes out of the file. */
  restatedBytes: number
  /** Lines folded into another (`FOLDED_TYPES`). */
  folded: number
  /** What folding them takes out of the file. */
  foldedBytes: number
  /** Quiet watch looks a later look of their watch carries (`QuietLooks`). */
  quieted: number
  /** What folding them takes out of the file, less what carrying them adds. */
  quietedBytes: number
  /** Which lines fold into which, for the rewrite. */
  plan: FoldPlan
}

/**
 * Which lines fold together, as the first pass found them.
 *
 * A group is every line with one `foldKeyOf`, written as one line — the merged
 * line, under the number of the newest of them and where that one stood
 * (`at`, its place among the file's lines) — and every other line of it is
 * gone. Only groups of more than one are here; every other line is written as
 * it was.
 */
interface FoldPlan {
  newestDay: string
  groups: Map<string, FoldGroup>
  /** Where each quiet look stands among the file's lines, which goes (`QuietLooks`). */
  quietGone: Set<number>
  /** Where each look that carries them stands, and what it carries. */
  quietCarries: Map<number, Required<QuietSaid>>
}

interface FoldGroup {
  count: number
  bytes: number
  merged: TadeEvent
  at: number
}

/**
 * A day after every day: the first pass groups every day's lines, because it
 * learns which day is the newest only at the end, and lets the newest's go then.
 */
const NO_DAY_YET = '9999-12-31'

/**
 * Which rule a look folded by, kept with it: a look made by another rule —
 * before folding, or before the newest day was left as it was — says nothing
 * of what this one takes out, and the file is read again once.
 */
const FOLD_RULE = 3

async function weigh(path: string): Promise<Survey> {
  const survey: Survey = {
    records: 0,
    recordBytes: 0,
    sampled: [],
    seqHigh: 0,
    longest: 0,
    restated: 0,
    restatedBytes: 0,
    folded: 0,
    foldedBytes: 0,
    quieted: 0,
    quietedBytes: 0,
    plan: emptyPlan(),
  }
  const cursors = new Cursors()
  const quiet = new QuietLooks()
  // What each quiet look held so far would take out, until a later look carries it.
  const held = new Map<number, { bytes: number; restated: TadeEvent | null; saved: number }>()
  const quietGone = new Set<number>()
  const quietCarries = new Map<number, Required<QuietSaid>>()
  // Each look it carries goes whole, so what restating one saved is not saved twice.
  const carry = (folds: QuietCarried, restated: TadeEvent | null) => {
    for (const one of folds.lines) {
      const was = held.get(one)
      held.delete(one)
      if (was === undefined) continue
      quietGone.add(one)
      survey.quieted++
      survey.quietedBytes += was.bytes
      if (was.restated) {
        survey.restated--
        survey.restatedBytes -= was.saved
      }
    }
    quietCarries.set(folds.at, folds.carries)
    const as = restated ?? folds.event
    survey.quietedBytes -=
      Buffer.byteLength(JSON.stringify(carrying(as, folds.carries))) -
      Buffer.byteLength(JSON.stringify(as))
  }
  const groups = new Map<string, FoldGroup>()
  let newestDay = ''
  let at = -1
  for await (const line of lines(path)) {
    at++
    const bytes = Buffer.byteLength(line) + 1
    const event = parsed(line)
    if (event && typeof event.seq === 'number' && event.seq > survey.seqHigh) {
      survey.seqHigh = event.seq
    }
    // Over the lines that travel, which are all a copy elsewhere has to find
    // the same day by (`foldCopy`).
    const day = event && typeof event.ts === 'string' ? event.ts.slice(0, 10) : ''
    if (day > newestDay && event && travels(event.type)) newestDay = day
    if (event && isSample(event)) {
      survey.sampled.push(bytes)
      if (bytes > survey.longest) survey.longest = bytes
    } else {
      survey.records++
      survey.recordBytes += bytes
      const restated = event ? cursors.restate(event) : null
      const saved = restated ? bytes - Buffer.byteLength(JSON.stringify(restated)) - 1 : 0
      if (restated) {
        survey.restated++
        survey.restatedBytes += saved
      }
      const folds = event ? quiet.see(event, at) : null
      if (folds === 'held') held.set(at, { bytes, restated, saved })
      else if (folds) carry(folds, restated)
      const key = event ? foldKeyOf(event, NO_DAY_YET) : null
      if (event && key !== null) {
        const group = groups.get(key)
        if (group === undefined) groups.set(key, { count: 1, bytes, merged: event, at })
        else {
          group.count++
          group.bytes += bytes
          // The line it is written at is the one whose number it carries.
          if (event.seq >= group.merged.seq) group.at = at
          group.merged = foldedTogether(group.merged, event)
        }
      }
    }
  }
  // A run nothing after it carried: its newest look stays, and carries the rest.
  for (const run of quiet.finish()) {
    const newest = held.get(run.at)
    held.delete(run.at)
    carry(run, newest?.restated ?? null)
  }
  const plan: FoldPlan = { newestDay, groups: new Map(), quietGone, quietCarries }
  for (const [key, group] of groups) {
    // A group of one is written as it is, and so is the newest day — which
    // the rewrite, asking with the day it now knows, never groups.
    if (group.count < 2 || foldKeyOf(group.merged, newestDay) === null) continue
    plan.groups.set(key, group)
    survey.folded += group.count - 1
    survey.foldedBytes += group.bytes - Buffer.byteLength(JSON.stringify(group.merged)) - 1
  }
  survey.plan = plan
  return survey
}

/**
 * What a look found, in the sums a decision needs, and how long the file was.
 *
 * Sums and not the survey, because the survey holds a length per sample —
 * 232,324 of them on the journal this was written for — and what is kept of
 * a look is read on every open over the ceiling.
 */
interface Weighed {
  /** The file's size when it was looked at. */
  bytes: number
  records: number
  recordBytes: number
  samples: number
  sampledBytes: number
  seqHigh: number
  longest: number
  restated: number
  restatedBytes: number
  folded: number
  foldedBytes: number
  quieted: number
  quietedBytes: number
  /** The rule it folded by (`FOLD_RULE`), which a look is only of use to a compaction folding by. */
  fold: number
}

function weighed(survey: Survey, bytes: number): Weighed {
  return {
    bytes,
    records: survey.records,
    recordBytes: survey.recordBytes,
    samples: survey.sampled.length,
    sampledBytes: survey.sampled.reduce((a, b) => a + b, 0),
    seqHigh: survey.seqHigh,
    longest: survey.longest,
    restated: survey.restated,
    restatedBytes: survey.restatedBytes,
    folded: survey.folded,
    foldedBytes: survey.foldedBytes,
    quieted: survey.quieted,
    quietedBytes: survey.quietedBytes,
    fold: FOLD_RULE,
  }
}

/**
 * A look, and which file it was of.
 *
 * Kept beside the journal in `events.jsonl.survey`, derived like the index and
 * as safe to delete: without it the next compaction over the ceiling reads the
 * file again. Keyed on the file's size and identity rather than its contents,
 * because the journal is appended to and never edited — the same file, at
 * least as long as it was, is the file that was looked at with something
 * added — and a compaction renames a new file into place, which is a new
 * identity.
 */
interface Remembered extends Weighed {
  dev: number
  ino: number
}

const surveyPath = (path: string): string => `${path}.survey`

/** The last look at this file, or null when there was none or it was of another one. */
async function recall(path: string, now: Stats): Promise<Remembered | null> {
  try {
    const kept = JSON.parse(await readFile(surveyPath(path), 'utf8')) as Record<string, unknown>
    const keys = [
      'bytes',
      'records',
      'recordBytes',
      'samples',
      'sampledBytes',
      'seqHigh',
      'longest',
      // A look from before restating was counted has none, and is read again once.
      'restated',
      'restatedBytes',
      // And from before folding, the same.
      'folded',
      'foldedBytes',
      // And from before quiet looks were folded, the same.
      'quieted',
      'quietedBytes',
    ]
    if (![...keys, 'dev', 'ino'].every((key) => Number.isFinite(kept[key]))) return null
    // A look by another rule says nothing of what this one takes out.
    if (kept.fold !== FOLD_RULE) return null
    if (kept.dev !== now.dev || kept.ino !== now.ino) return null
    // Shorter than when it was looked at is not this file appended to.
    if ((kept.bytes as number) > now.size) return null
    return kept as unknown as Remembered
  } catch {
    return null
  }
}

/**
 * Remember a look at the file as it was at `at`.
 *
 * A write that fails is a read of the file next time and nothing else, so it
 * is not worth a word in the journal it is about.
 */
async function remember(path: string, at: Stats, looked: Weighed): Promise<void> {
  const kept: Remembered = { ...looked, dev: at.dev, ino: at.ino }
  await writeFile(surveyPath(path), JSON.stringify(kept)).catch(() => {})
}

/** What a rewrite wrote, and what it left out. */
interface Rewritten {
  bytes: number
  gone: IndexedRow[]
  restated: TadeEvent[]
  folded: number
  merged: TadeEvent[]
  quieted: number
}

/**
 * Write the file again without its `drop` oldest samples, and with every
 * watch look `Cursors` restates written as it restates it.
 *
 * The second pass counts sampled lines the same way the first did and drops
 * the first `drop` of them, so the two agree by construction rather than by
 * both being handed a timestamp to compare against.
 */
async function rewrite(
  path: string,
  tmp: string,
  drop: number,
  plan: FoldPlan,
): Promise<Rewritten> {
  // Renamed over the journal, so made as the journal is: its owner's alone.
  const fh = await open(tmp, 'w', 0o600)
  let written = 0
  let seen = 0
  const gone: IndexedRow[] = []
  const restated: TadeEvent[] = []
  const merged: TadeEvent[] = []
  let folded = 0
  let quieted = 0
  let at = -1
  const cursors = new Cursors()
  try {
    // Batched rather than a write per line: 38,000 of those is 38,000 syscalls
    // for a file that is read in one.
    let batch: string[] = []
    let pending = 0
    const flush = async () => {
      if (pending === 0) return
      const text = batch.join('')
      batch = []
      pending = 0
      await fh.write(text)
      written += Buffer.byteLength(text)
    }
    for await (const line of lines(path)) {
      at++
      const event = parsed(line)
      // Asked again exactly as the first pass asked, with the day it found,
      // so the two agree by construction.
      const key = event ? foldKeyOf(event, plan.newestDay) : null
      const group = key === null ? undefined : plan.groups.get(key)
      if (event && group) {
        if (at !== group.at) {
          folded++
          gone.push({ seq: event.seq, type: event.type })
          continue
        }
        merged.push(group.merged)
        const text = JSON.stringify(group.merged)
        batch.push(text, '\n')
        pending += text.length + 1
        if (pending >= 1_048_576) await flush()
        continue
      }
      if (event && isSample(event)) {
        seen++
        if (seen <= drop) {
          // A line with no number was never indexed under one.
          if (typeof event.seq === 'number') gone.push({ seq: event.seq, type: event.type })
          continue
        }
      }
      // Asked of every look, so the cursors run as they did in the first pass.
      const again = event ? cursors.restate(event) : null
      if (event && plan.quietGone.has(at)) {
        quieted++
        gone.push({ seq: event.seq, type: event.type })
        continue
      }
      const carries = plan.quietCarries.get(at)
      const out = event && carries ? carrying(again ?? event, carries) : again
      if (out && carries) merged.push(out)
      else if (out) restated.push(out)
      const kept = out ? JSON.stringify(out) : line
      batch.push(kept, '\n')
      pending += kept.length + 1
      if (pending >= 1_048_576) await flush()
    }
    await flush()
    // The journal is about to be replaced by this file. It exists on the disk
    // before that happens, or the rename never runs.
    await fh.sync()
  } finally {
    await fh.close()
  }
  return { bytes: written, gone, restated, folded, merged, quieted }
}

/** A plan that folds nothing, until the first pass has read the file. */
function emptyPlan(): FoldPlan {
  return { newestDay: '', groups: new Map(), quietGone: new Set(), quietCarries: new Map() }
}

/**
 * One raw line as an event, or null where it will not parse.
 *
 * A line that will not parse is not a sample and has no sequence number, like
 * everywhere else that reads this file: a torn write after a crash is
 * something to step over, never a reason to throw somebody's journal away.
 */
export function parsed(line: string): TadeEvent | null {
  try {
    return JSON.parse(line) as TadeEvent
  } catch {
    return null
  }
}

/** Every non-blank line of the file, as it was written. */
export async function* lines(path: string): AsyncGenerator<string> {
  const stream = createReadStream(path, { encoding: 'utf8' })
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      if (line.trim()) yield line
    }
  } finally {
    stream.destroy()
  }
}

/** What the journal weighs, and what the next open would take out of it. */
export interface JournalWeight {
  path: string
  bytes: number
  lines: number
  /** Lines that were samples: lane byte counts and trace panel opens. */
  sampled: number
  sampledBytes: number
  /**
   * Of those, the ones there is no room for: what the next open drops — which
   * is none while they come to less than `LEAST_GAIN` of the file.
   */
  droppable: number
  droppableBytes: number
  /** The derived index beside it, with its write-ahead log. `0` when there is none. */
  indexPath: string
  indexBytes: number
}

/**
 * Read what the journal costs, for somebody who came looking because a folder
 * got big.
 *
 * It reads the whole file, which is the point: `stat` says 54 MB and says
 * nothing about what any of it is. The answer somebody needs is which part of
 * that is a byte count nothing reads and which part is the only record there
 * is of their work — and, beside it, that the index is derived and deleting it
 * is always safe, which is the one thing nothing anywhere said.
 */
export async function weighJournal(path: string, policy: JournalPolicy): Promise<JournalWeight> {
  const indexPath = `${path}.db`
  const survey = await weigh(path)
  const sampledBytes = survey.sampled.reduce((a, b) => a + b, 0)
  const fit = sampledThatFit(survey.recordBytes, survey.sampled, policy.maxBytes)
  const bytes = (await stat(path).catch(() => null))?.size ?? 0
  const over = survey.sampled.slice(0, survey.sampled.length - fit)
  const droppable = over.reduce((a, b) => a + b, 0) < bytes * LEAST_GAIN ? [] : over
  return {
    path,
    bytes,
    lines: survey.records + survey.sampled.length,
    sampled: survey.sampled.length,
    sampledBytes,
    droppable: droppable.length,
    droppableBytes: droppable.reduce((a, b) => a + b, 0),
    indexPath,
    // The write-ahead log is part of what it costs on the disk, and on a
    // journal this size it is megabytes of its own.
    indexBytes: (
      await Promise.all(
        ['', '-wal', '-shm'].map((suffix) =>
          stat(`${indexPath}${suffix}`)
            .then((s) => s.size)
            .catch(() => 0),
        ),
      )
    ).reduce((a, b) => a + b, 0),
  }
}

/**
 * A copy of another machine's journal (`feeds.ts`), folded into `out` exactly
 * as its origin folds its own (`FOLDED_TYPES`): how many lines went, and the
 * bytes written. The copy itself is not touched.
 *
 * A copy is the lines that travel, as the origin wrote them: no samples, no
 * watch looks to restate, so what compaction does to it is the fold and only
 * the fold — the same two passes, the same day found over the same lines, and
 * every line nothing folds written back byte for byte. Whether the result is
 * the origin's is not this function's to say: the origin's chain says it.
 */
export async function foldCopy(
  path: string,
  out: string,
): Promise<{ folded: number; bytes: number }> {
  const survey = await weigh(path)
  try {
    const wrote = await rewrite(path, out, 0, survey.plan)
    return { folded: wrote.folded, bytes: wrote.bytes }
  } catch (cause) {
    // A half-written fold is nobody's: `force` passes over one that was never begun,
    // and the fold's own trouble is still the one said, before the file's.
    await rm(out, { force: true }).catch((also: unknown) => {
      throw new Error(`${String(cause)}, and ${out} could not be taken away: ${String(also)}`)
    })
    throw cause
  }
}
