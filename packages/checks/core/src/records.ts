import { randomBytes } from 'node:crypto'
import { mkdir, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  asWrittenMarks,
  KeptFile,
  KeptLines,
  marksStand,
  type WrittenMarks,
  writtenMarks,
} from '@tade/core/kept-read'
import { rename } from '@tade/core/rename'
import { scrub } from '@tade/telemetry'
import { waitForRunLock } from './lock.ts'
import { isLogName } from './logs.ts'
import type { Check, CheckLog, CheckRun, Covered, CoveredPath, Failing } from './port.ts'
import { settled } from './port.ts'
import { stoodAside } from './related.ts'
import { FAILING_KEPT } from './tail.ts'

// What ran here, kept because it cannot be recovered any other way.
//
// Re-running a check is not reading it, it is doing it again, and for a suite
// that is minutes. `tests.json` already made exactly this trade, with exactly
// the right rule: a record that does not name the commit that is checked out
// is worth no more than never having run them. This generalises the file, not
// the principle.
//
// The directory it is kept in is Tade's own (`recordsDir`), not the worktree's:
// one per directory checks run in, so the rule it used to get from living
// inside the worktree — these runs are about this tree and nobody else's —
// survives the move out of the repository.
//
// An unfinished run writes nothing. In-flight state lives in the runner, which
// owns the process; a window that died leaves no file claiming something was
// running, because there was never one.

/**
 * How many finished runs a directory keeps a record of. It was `checks.keep`, which nobody had a
 * reason to tune (`RUNS_KEPT_IS_FIXED`, `@tade/core`'s `gone.ts`); a huge monorepo raises it here.
 */
export const DEFAULT_KEEP = 200

/** How much of a run's output is kept. A tail, never the whole log. */
export const DEFAULT_TAIL = 4_000

export function recordsPath(records: string): string {
  return join(records, 'checks.jsonl')
}

/** Where a run goes while the record itself cannot be read (`writeRun`). */
export function besidePath(records: string): string {
  return join(records, 'checks.beside.jsonl')
}

const BESIDE = /^checks\.beside(\.[a-z0-9]+-[a-z0-9]+)?\.jsonl$/

/**
 * Every file of runs kept beside the record: `besidePath`, and one each for a
 * run that could not have the lock. Those are a run apiece and never written
 * again, so whoever has the lock can take one away without taking a run
 * somebody was adding to it.
 */
export async function besidePaths(records: string): Promise<string[]> {
  const names = await readdir(records).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
    throw err
  })
  return names
    .filter((name) => BESIDE.test(name))
    .sort()
    .map((name) => join(records, name))
}

/** Where a run goes by itself: a name nothing else has, in the order they were written. */
function alonePath(records: string): string {
  const name = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`
  return join(records, `checks.beside.${name}.jsonl`)
}

/** Where the lock a save holds is: one of its own, never the one a run holds (`lock.ts`). */
export function savingDir(records: string): string {
  return join(records, 'checks.saving')
}

/** How long a save waits for another: one takes milliseconds, so past this something is stuck. */
export const SAVE_WAIT_MS = 5_000

/** And how often it looks while it waits. */
const SAVE_LOOK_MS = 10

/**
 * One file of runs, read: its runs, or why it could not be read. No file is no
 * runs. A line that will not parse is skipped, so one bad write does not lose
 * every run before it; a file that holds something and not one run is unread.
 */
async function lookAt(path: string): Promise<{ runs: CheckLog[]; unread: string | null }> {
  let read: Awaited<ReturnType<typeof kept.read>>
  try {
    read = await kept.read(path)
  } catch (err) {
    return { runs: [], unread: err instanceof Error ? err.message : String(err) }
  }
  if (read === null) return { runs: [], unread: null }
  const runs = read.items.filter((run): run is CheckLog => run !== null)
  return {
    runs,
    unread: runs.length === 0 && read.items.length > 0 ? 'no line of it is a run' : null,
  }
}

/**
 * What each file of runs said, kept against the file (`KeptLines`): the batch
 * look every 30 s and `lookAtChecks` every 60 s read a 2 MB record that had not
 * changed since the night before whole, about 4,200 times and 8.7 GB a day.
 * A save renames a new record over the old, so the next look reads it whole
 * once — as it does one somebody trimmed or replaced, and says so in `whole`.
 */
const kept = new KeptLines<CheckLog>((line) => asRun(safeParse(line)))

/** Both files' runs, oldest first. One in both, left by a stop between two writes, is one run. */
function together<T extends CheckRun>(record: readonly T[], beside: readonly T[]): T[] {
  // Nothing beside, which is nearly always: no need to write every run out to compare.
  if (beside.length === 0) return [...record]
  const had = new Set(record.map((run) => JSON.stringify(run)))
  return [...record, ...beside.filter((run) => !had.has(JSON.stringify(run)))]
}

/** The runs kept beside the record: them, the files they were in, and which could not be read. */
async function lookBeside(records: string) {
  const own = besidePath(records)
  const seen: { runs: CheckLog[]; read: string[]; unread: string | null; own: string | null } = {
    runs: [],
    read: [],
    unread: null,
    own: null,
  }
  let paths = [own]
  try {
    paths = await besidePaths(records)
  } catch (err) {
    seen.unread = whyOf(err)
  }
  for (const path of paths) {
    const one = await lookAt(path)
    seen.runs = together(seen.runs, one.runs)
    // An empty one may be about to be written, so it is nobody's to take away.
    if (one.runs.length > 0) seen.read.push(path)
    seen.unread ??= one.unread
    if (path === own) seen.own = one.unread
  }
  return seen
}

/** Every finished run this directory has a record of, oldest first. What cannot be read is passed over. */
export async function readRuns(records: string): Promise<CheckLog[]> {
  // Beside first: a run brought into the record between the two is then seen twice, never missed.
  const beside = await lookBeside(records)
  const record = await lookAt(recordsPath(records))
  return together(record.runs, beside.runs)
}

/** Where a record's runs, less their tails, are kept against its marks (`readRunsWithoutTails`). */
export function standingPath(records: string): string {
  return join(records, 'checks.standing.json')
}

/** A record's runs, less their tails, and the marks of the record they were read out of. */
interface Standing {
  marks: WrittenMarks
  runs: CheckRun[]
}

function withoutTail({ tail: _, ...run }: CheckLog): CheckRun {
  return run
}

/** Read back as hand-checked as the record itself: null for anything but marks and runs. */
const standingFile = new KeptFile<Standing | null>((text) => {
  const raw = safeParse(text) as Record<string, unknown> | null
  const marks = asWrittenMarks(raw?.marks)
  if (!marks || !Array.isArray(raw?.runs)) return null
  const runs: CheckRun[] = []
  for (const one of raw.runs) {
    const run = asRun(one)
    if (!run) return null
    runs.push(withoutTail(run))
  }
  return { marks, runs }
})

/** What this process wrote, by record, so it never reads its own back; the oldest let go past this. */
const standingHere = new Map<string, Standing>()
const STANDING_MOST = 1_024

/**
 * Every finished run this directory has a record of, oldest first, as
 * `readRuns` answers — less each one's tail, for whoever needs only how
 * things stand: the look for runs nobody wrote down yet (`lookAtChecks`), the
 * batch look and the status look.
 *
 * `KeptLines` lives in memory, so every process that started read the record
 * whole (2 MB on 4 December, two hundred runs, half of it their tails) to say
 * what the last one had already said. What it read, less the tails, is kept
 * beside the record (`standingPath`) against the record's marks, and stands
 * while they do — to the nanosecond and past the racy window, as a kept read
 * does (`marksStand`). A record that changed is read as `readRuns` reads it
 * and kept again; one that could not be read is never kept as no runs.
 */
export async function readRunsWithoutTails(records: string): Promise<CheckRun[]> {
  const path = recordsPath(records)
  // Beside first, as `readRuns` reads them.
  const beside = (await lookBeside(records)).runs.map(withoutTail)
  // The marks are taken before the record is read: one replaced between the
  // two is then described by marks the new one does not have, never the other way.
  const readAt = Date.now()
  const now = await stat(path, { bigint: true }).catch((err: unknown) => {
    // No record is no runs, as `readRuns` answers. One that cannot be looked
    // at has no marks anything kept could stand for, so it is read, and what
    // `lookAt` makes of it is the answer.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'none' as const
    return null
  })
  if (now === 'none') return beside
  const stands = (kept: Standing | null | undefined): kept is Standing =>
    !!kept && !!now && marksStand(kept.marks, now)
  const here = standingHere.get(path)
  if (stands(here)) return together(here.runs, beside)
  let runs: CheckRun[] | null = null
  try {
    const file = (await standingFile.read(standingPath(records)))?.value
    if (stands(file)) return together(file.runs, beside)
    const record = await lookAt(path)
    runs = record.runs.map(withoutTail)
    const marks = now && writtenMarks(now, readAt)
    // Only what can stand is kept: a record read within a tick of a change is read again.
    if (now && marks && record.unread === null && marksStand(marks, now)) {
      const standing = { marks, runs }
      standingHere.delete(path)
      standingHere.set(path, standing)
      if (standingHere.size > STANDING_MOST)
        standingHere.delete(standingHere.keys().next().value as string)
      await replaceWhole(standingPath(records), `${JSON.stringify(standing)}\n`, rename)
    }
  } catch {
    // What is kept could not be read or written. Neither is the record, which
    // is read here as it always was, and a copy not kept costs the next
    // process one whole read — what every process made before there was one.
    // `writeRun` says so where this folder cannot be written at all.
    runs ??= (await lookAt(path)).runs.map(withoutTail)
  }
  return together(runs, beside)
}

/**
 * The logs the kept runs name, for clearing away the rest. Where `readRuns`
 * passes over what it cannot read, this throws: a log a run names may be in
 * the part nobody could read, and what is cleared away is gone. No record at
 * all is an answer, since no run names anything. A record always ends its last
 * line, so one that does not is not whole.
 */
export async function logsNamed(records: string): Promise<string[]> {
  // Beside first, as `readRuns` reads them.
  const named: string[] = []
  for (const path of [...(await besidePaths(records)), recordsPath(records)]) {
    named.push(...(await namedIn(path)))
  }
  return named
}

async function namedIn(path: string): Promise<string[]> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  if (!text.endsWith('\n')) throw new Error('the record of runs is half written')
  const named: string[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const run = asRun(safeParse(line))
    if (!run) throw new Error('a line of the record of runs could not be read')
    if (run.log !== undefined) named.push(run.log)
  }
  return named
}

/**
 * Write down a finished run, with its tail scrubbed of anything
 * credential-shaped and of where you live. A run that has not finished is not
 * written at all.
 *
 * A record that could not be read is never replaced: it is left exactly as it
 * is and the run goes into a file beside it, which readers read too. Read as no
 * runs, it was rewritten as this one run and everything before it was lost.
 * Once it can be read again, the runs beside it are brought into it. One that
 * could not be replaced is left the same way. Answers what went wrong, in
 * words, which the run's own line says too.
 *
 * It is read, written and renamed under a lock of its own: two saves at once
 * each read the record and wrote it with their own run, and the later rename
 * lost the earlier's (45 of 80 were kept). A save that cannot have the lock
 * keeps its run in a file by itself.
 */
export async function writeRun(
  records: string,
  run: CheckLog,
  opts: { keep?: number; home?: string; move?: typeof rename; waitMs?: number } = {},
): Promise<string | null> {
  if (!settled(run.state)) return null
  const path = recordsPath(records)
  const aside = besidePath(records)
  const keep = Math.max(1, opts.keep ?? DEFAULT_KEEP)
  const move = opts.move ?? rename
  const worded = (said: string | null) => said && scrub(said, opts.home ?? '')
  const lineOf = (trouble: string | null) =>
    JSON.stringify({
      ...run,
      tail: scrub(run.tail, opts.home ?? '').slice(-DEFAULT_TAIL),
      // Scrubbed like the tail, and bounded here too whoever made the run.
      failing: run.failing && {
        files: run.failing.files.slice(0, FAILING_KEPT).map((file) => scrub(file, opts.home ?? '')),
        more: run.failing.more + Math.max(0, run.failing.files.length - FAILING_KEPT),
      },
      logTrouble: run.logTrouble && scrub(run.logTrouble, opts.home ?? ''),
      recordTrouble: trouble ?? undefined,
    })
  // Rewritten rather than appended so the rotation is the write: a file that
  // grew until somebody noticed is the other way this goes.
  const rewritten = (before: readonly CheckLog[], trouble: string | null) => {
    const kept = keep === 1 ? [] : before.slice(-(keep - 1)).map((one) => JSON.stringify(one))
    return `${[...kept, lineOf(trouble)].join('\n')}\n`
  }
  const byItself = async (trouble: string | null) => {
    const own = alonePath(records)
    const text = `${lineOf(trouble)}\n`
    // Its name is nobody else's, so where no rename works it can be written straight there.
    const why =
      (await failing(replaceWhole(own, text, move))) &&
      (await failing(writeFile(own, text, { flag: 'wx', mode: 0o600 })))
    return why === null
      ? trouble
      : worded(
          `this run could not be written down (${why}); the record of earlier runs was left as it is`,
        )
  }
  await mkdir(dirname(path), { recursive: true })
  // The lock's wait never holds a process open by itself (`pause`), and one with
  // nothing else to do ended in the middle of it with its run in nobody's hands.
  const awake = setInterval(() => {}, SAVE_WAIT_MS)
  const lock = await waitForRunLock(savingDir(records), 'saving a run', {
    waitMs: opts.waitMs ?? SAVE_WAIT_MS,
    everyMs: SAVE_LOOK_MS,
  })
    .catch((err: unknown) => ({ broken: whyOf(err) }))
    .finally(() => clearInterval(awake))
  if (!('release' in lock)) {
    const why =
      'broken' in lock
        ? lock.broken
        : `process ${lock.held.pid} was still saving to it, since ${lock.held.at}`
    return byItself(
      worded(
        `the record of earlier runs could not be had to itself (${why}), so this run was kept beside it`,
      ),
    )
  }
  try {
    const record = await lookAt(path)
    const beside = await lookBeside(records)
    let trouble = worded(unreadSaid(record.unread, beside.unread))
    if (record.unread === null) {
      const before = together(record.runs, beside.runs)
      const why = await failing(replaceWhole(path, rewritten(before, trouble), move))
      if (why === null) {
        const left = await failing(takeAway(beside.read))
        return left === null
          ? trouble
          : worded(`the runs kept beside the record could not be cleared away (${left})`)
      }
      trouble = worded(
        `the record of earlier runs could not be replaced (${why}), so it was left as it is and this run was kept beside it`,
      )
    }
    if (beside.own === null) {
      const why = await failing(replaceWhole(aside, rewritten(beside.runs, trouble), move))
      if (why === null) {
        const left = await failing(takeAway(beside.read.filter((one) => one !== aside)))
        return left === null
          ? trouble
          : worded(
              `${trouble}; nor could the runs brought together there be cleared away (${left})`,
            )
      }
    }
    return await byItself(trouble)
  } finally {
    // The run is written down by now, and one not let go of is said by the next
    // save that cannot have it: thrown here, the runs after this one were lost.
    await failing(lock.release())
  }
}

async function takeAway(paths: readonly string[]): Promise<void> {
  for (const path of paths) await rm(path, { force: true })
}

let writes = 0

/**
 * A file replaced whole: written aside, put on the disk, then renamed over it.
 * Written in place, a write that stopped partway left a cut record and every
 * run before it was lost. What was not renamed is taken away again.
 */
async function replaceWhole(path: string, text: string, move: typeof rename): Promise<void> {
  const aside = `${path}.${process.pid}-${writes++}.writing`
  try {
    const file = await open(aside, 'w', 0o600)
    try {
      await file.writeFile(text)
      await file.sync()
    } finally {
      await file.close()
    }
    await move(aside, path)
  } catch (err) {
    await rm(aside, { force: true }).catch((left: unknown) => {
      throw new Error(
        `${whyOf(err)}; nor could what was written of it be taken away (${whyOf(left)})`,
      )
    })
    throw err
  }
}

const whyOf = (err: unknown): string => (err instanceof Error ? err.message : String(err))

/** Why it failed, or null where it did not. */
const failing = (going: Promise<unknown>): Promise<string | null> => going.then(() => null, whyOf)

function unreadSaid(record: string | null, beside: string | null): string | null {
  if (record !== null) {
    return `the record of earlier runs could not be read (${record}), so it was left as it is and this run was kept beside it`
  }
  return beside === null
    ? null
    : `the runs kept beside the record could not be read (${beside}), so they were left as they are`
}

/**
 * The commit a question is about, and which runs recorded against another
 * commit still speak for it: `carryOver` works that out by what they read.
 */
export interface At {
  commit: string | null
  /** Ids of runs whose bytes are this commit's, though they were recorded elsewhere. */
  carried?: ReadonlySet<string>
}

/** A commit, or a commit with what carries over to it. */
export type AtCommit = string | null | At

function asAt(at: AtCommit): At {
  return typeof at === 'string' || at === null ? { commit: at } : at
}

/** The newest run of each check at a commit: what "how does it stand" means. */
export function latestAt<T extends CheckRun>(runs: readonly T[], at: AtCommit): T[] {
  const { commit, carried } = asAt(at)
  if (!commit) return []
  const newest = new Map<string, T>()
  for (const run of runs) {
    if (run.commit !== commit && !carried?.has(run.id)) continue
    const key = `${run.check}:${run.where.kind === 'here' ? 'here' : `forge:${run.where.forge}:${run.where.job}`}`
    const already = newest.get(key)
    if (!already || order(run) >= order(already)) newest.set(key, run)
  }
  return [...newest.values()]
}

function order(run: CheckRun): number {
  return Date.parse(run.finishedAt ?? run.startedAt ?? '') || 0
}

/** What the required checks add up to at a commit. `unknown` when some have not run. */
export function rollup(
  checks: readonly Check[],
  runs: readonly CheckRun[],
  at: AtCommit,
): { state: 'pass' | 'fail' | 'unknown'; failed: string[]; missing: string[] } {
  const required = checks.filter((check) => check.required)
  const here = latestAt(runs, at).filter((run) => run.where.kind === 'here')
  const failed: string[] = []
  const missing: string[] = []
  for (const check of required) {
    const run = here.find((one) => one.check === check.id)
    if (!run) {
      missing.push(check.id)
      continue
    }
    if (run.state === 'failed' || run.state === 'timed out') failed.push(check.id)
    // A check that was queued, running, skipped or cancelled says nothing:
    // absent is not fine, and this is the bug that draws a red thing green.
    else if (run.state !== 'passed') missing.push(check.id)
  }
  if (failed.length > 0) return { state: 'fail', failed, missing }
  if (required.length > 0 && missing.length === 0) return { state: 'pass', failed, missing }
  return { state: 'unknown', failed, missing }
}

/**
 * How the related tests stand at a commit, beside the rollup and never inside
 * it: `passed` or `failed` for a run here that finished, `stood aside` for one
 * whose change reached most of the suite and so ran nothing (`stoodAside`),
 * null for none. What a window says with it is "related tests passed, full run
 * pending" — never a green, because a few tests passing is not the suite
 * passing, and none running is less than that.
 */
export function relatedAt(
  checks: readonly Check[],
  runs: readonly CheckRun[],
  at: AtCommit,
): 'passed' | 'failed' | 'stood aside' | null {
  const related = new Set(checks.filter((check) => check.related).map((check) => check.id))
  if (related.size === 0) return null
  const run = latestAt(runs, at).find((one) => one.where.kind === 'here' && related.has(one.check))
  if (run?.state === 'passed') return 'passed'
  if (run?.state === 'failed' || run?.state === 'timed out') return 'failed'
  if (run && stoodAside(run)) return 'stood aside'
  return null
}

function safeParse(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

/** Hand-checked rather than schema-parsed: null on any shape we do not know. */
function asRun(value: unknown): CheckLog | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  const where = raw.where as Record<string, unknown> | undefined
  if (typeof raw.id !== 'string' || typeof raw.check !== 'string') return null
  if (typeof raw.commit !== 'string' || raw.commit === '') return null
  if (typeof raw.state !== 'string') return null
  const place =
    where?.kind === 'here'
      ? {
          kind: 'here' as const,
          runner: String(where.runner ?? ''),
          host: String(where.host ?? ''),
        }
      : where?.kind === 'forge'
        ? {
            kind: 'forge' as const,
            forge: String(where.forge ?? ''),
            job: String(where.job ?? ''),
            url: typeof where.url === 'string' ? where.url : null,
          }
        : null
  if (!place) return null
  return {
    id: raw.id,
    check: raw.check,
    commit: raw.commit,
    state: raw.state as CheckLog['state'],
    where: place,
    required: raw.required !== false,
    startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
    finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
    code: typeof raw.code === 'number' ? raw.code : null,
    summary: typeof raw.summary === 'string' ? raw.summary : null,
    by: typeof raw.by === 'string' ? raw.by : null,
    ...(typeof raw.task === 'string' && raw.task !== '' ? { task: raw.task } : {}),
    // What it ran, where the record says. A record written before this existed
    // cannot be followed through a rename, which is honest: the file is
    // append-only, so the only cure for that is time.
    ...(typeof raw.ran === 'string' && raw.ran !== '' ? { ran: raw.ran } : {}),
    tail: typeof raw.tail === 'string' ? raw.tail : '',
    // A record written before this existed, or one we cannot read, has no
    // coverage — which says the run is about its own commit and no other.
    covered: asCovered(raw.covered),
    ...withFailing(asFailing(raw.failing)),
    ...(typeof raw.log === 'string' && isLogName(raw.log) ? { log: raw.log } : {}),
    ...(typeof raw.logTrouble === 'string' ? { logTrouble: raw.logTrouble } : {}),
    ...(typeof raw.recordTrouble === 'string' ? { recordTrouble: raw.recordTrouble } : {}),
  }
}

function withFailing(failing: Failing | null): { failing?: Failing } {
  return failing ? { failing } : {}
}

/** What a record says failed, or nothing where it says nothing we can read. */
function asFailing(value: unknown): Failing | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (!Array.isArray(raw.files)) return null
  const files = raw.files.filter((one): one is string => typeof one === 'string' && one !== '')
  const more = typeof raw.more === 'number' && raw.more > 0 ? Math.floor(raw.more) : 0
  return {
    files: files.slice(0, FAILING_KEPT),
    more: more + Math.max(0, files.length - FAILING_KEPT),
  }
}

function asCovered(value: unknown): Covered | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.tree !== 'string' || raw.tree === '') return null
  const dirty = asPaths(raw.dirty)
  const untracked = asPaths(raw.untracked)
  if (!dirty || !untracked) return null
  return { tree: raw.tree, dirty, untracked }
}

function asPaths(value: unknown): CoveredPath[] | null {
  if (!Array.isArray(value)) return null
  const out: CoveredPath[] = []
  for (const one of value) {
    if (typeof one !== 'object' || one === null) return null
    const raw = one as Record<string, unknown>
    if (typeof raw.path !== 'string' || raw.path === '') return null
    const oid = typeof raw.oid === 'string' ? raw.oid : null
    const mode = typeof raw.mode === 'string' ? raw.mode : null
    out.push({ path: raw.path, oid, mode })
  }
  return out
}
