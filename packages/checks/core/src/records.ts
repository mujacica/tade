import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { scrub } from '@tade/telemetry'
import { isLogName } from './logs.ts'
import type { Check, CheckLog, CheckRun, Covered, CoveredPath, Failing } from './port.ts'
import { settled } from './port.ts'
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

/** How many finished runs a directory keeps a record of, unless the config says otherwise. */
export const DEFAULT_KEEP = 200

/** How much of a run's output is kept. A tail, never the whole log. */
export const DEFAULT_TAIL = 4_000

export function recordsPath(records: string): string {
  return join(records, 'checks.jsonl')
}

/** Every finished run this directory has a record of, oldest first. */
export async function readRuns(records: string): Promise<CheckLog[]> {
  let text: string
  try {
    text = await readFile(recordsPath(records), 'utf8')
  } catch {
    // Never run, or a file we cannot read: the same answer either way.
    return []
  }
  const out: CheckLog[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    // A line that will not parse is skipped rather than thrown over: one bad
    // write must not lose every run before it.
    const run = asRun(safeParse(line))
    if (run) out.push(run)
  }
  return out
}

/**
 * The logs the kept runs name, for clearing away the rest. Where `readRuns`
 * passes over what it cannot read, this throws: a log a run names may be in
 * the part nobody could read, and what is cleared away is gone. No record at
 * all is an answer, since no run names anything. A record is rewritten in place
 * and always ends its last line, so one that does not is still being written.
 */
export async function logsNamed(records: string): Promise<string[]> {
  let text: string
  try {
    text = await readFile(recordsPath(records), 'utf8')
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
 */
export async function writeRun(
  records: string,
  run: CheckLog,
  opts: { keep?: number; home?: string } = {},
): Promise<void> {
  if (!settled(run.state)) return
  const path = recordsPath(records)
  const keep = Math.max(1, opts.keep ?? DEFAULT_KEEP)
  const line = JSON.stringify({
    ...run,
    tail: scrub(run.tail, opts.home ?? '').slice(-DEFAULT_TAIL),
    // Scrubbed like the tail, and bounded here too whoever made the run.
    failing: run.failing && {
      files: run.failing.files.slice(0, FAILING_KEPT).map((file) => scrub(file, opts.home ?? '')),
      more: run.failing.more + Math.max(0, run.failing.files.length - FAILING_KEPT),
    },
    logTrouble: run.logTrouble && scrub(run.logTrouble, opts.home ?? ''),
  })
  const kept = [...(await readRuns(records))].slice(-(keep - 1)).map((one) => JSON.stringify(one))
  await mkdir(dirname(path), { recursive: true })
  // Rewritten rather than appended so the rotation is the write: a file that
  // grew until somebody noticed is the other way this goes.
  await writeFile(path, `${[...kept, line].join('\n')}\n`, { mode: 0o600 })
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
 * it: `passed` or `failed` for a run here that finished, null for none. What a
 * window says with it is "related tests passed, full run pending" — never a
 * green, because a few tests passing is not the suite passing.
 */
export function relatedAt(
  checks: readonly Check[],
  runs: readonly CheckRun[],
  at: AtCommit,
): 'passed' | 'failed' | null {
  const related = new Set(checks.filter((check) => check.related).map((check) => check.id))
  if (related.size === 0) return null
  const run = latestAt(runs, at).find((one) => one.where.kind === 'here' && related.has(one.check))
  if (run?.state === 'passed') return 'passed'
  if (run?.state === 'failed' || run?.state === 'timed out') return 'failed'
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
