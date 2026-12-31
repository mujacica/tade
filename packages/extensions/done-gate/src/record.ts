import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

// What the gate did, kept in Tade's home beside nothing else: which finished
// tasks it queued, started, finished or skipped, what each run came to and
// cost, and what was overruled or sent back, by whose decision. One line each, appended, a bad line
// skipped. It is the gate's own record in the way `jev/reviews.jsonl` is
// Jev's: the one thing it cannot ask again, and what the budget is counted
// from — a fold over these lines, never a tally held in memory.

/** Whose decision a red verdict is, or was. Never an agent's. */
export type Decider = 'orchestrator' | 'person'

export interface Queued {
  kind: 'queued'
  at: number
  task: string
  project: string
}
export interface Started {
  kind: 'started'
  at: number
  task: string
  run: string
}
export interface Finished {
  kind: 'finished'
  at: number
  task: string
  run: string
  /** The check row's state and summary, as written. */
  state: string
  summary: string
  /** What the checker said it cost at list price, on the plan: never money billed. */
  usd: number | null
  folder: string
  /** What it ran on: the account, null for the own sign-in, and the exact model. */
  account?: string | null
  model?: string
  /** Nobody chose that model, so the next run stays on it (`modelStood`). */
  unchosen?: true
  /** Whose a red is to settle, as `decides` stood when it was judged; unsaid, the person's. */
  decides?: Decider
}
export interface Skipped {
  kind: 'skipped'
  at: number
  task: string
  /** Why, in a clause a person reads. */
  why: string
  /** `not ui` is decided for good; the rest may be tried again on a later look. */
  final: boolean
}
export interface Overruled {
  kind: 'overruled'
  at: number
  task: string
  run: string
  point: string
  said: string
  /** Who carried it out. */
  by: string
  /** Whose decision it was; lines from before it was kept do not say. */
  decided?: Decider
  /** What the orchestrator looked at before it overruled. */
  looked?: string
}
/** The orchestrator passed a red that was its to decide on to the person, and why. */
export interface Passed {
  kind: 'passed'
  at: number
  task: string
  run: string
  why: string
}
/** A run's red verdict settled: every point overruled, or the task sent back to its agent. */
export interface Settled {
  kind: 'settled'
  at: number
  task: string
  run: string
  how: 'overruled' | 'sent back'
  said: string
  by: string
  decided?: Decider
  looked?: string
  /** Where it was sent back to: the task itself, or one made again from its record. */
  to?: string
}
export type Line = Queued | Started | Finished | Skipped | Overruled | Passed | Settled

export const recordPath = (home: string): string => join(home, 'done-gate', 'runs.jsonl')

export async function readRecord(home: string): Promise<Line[]> {
  let text: string
  try {
    text = await readFile(recordPath(home), 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const out: Line[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const one = JSON.parse(line) as Line
      if (typeof one?.kind === 'string' && typeof one.task === 'string') out.push(one)
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
    }
  }
  return out
}

export async function writeLine(home: string, line: Line): Promise<void> {
  await mkdir(join(home, 'done-gate'), { recursive: true })
  await appendFile(recordPath(home), `${JSON.stringify(line)}\n`, { mode: 0o600 })
}

/** How long a run may have been started without finishing before it is taken as lost: a window that closed under it. */
export const LOST_MS = 30 * 60_000

/**
 * Where one task stands with the gate, folded out of the record. A task that
 * finished again after the gate was done with it — sent back, or put back to
 * work some other way — is new again: `doneAt`, its newest `task_done`, is
 * after the line that settled it. The budget (`per_task`) still says whether
 * it runs.
 */
export function standingOf(
  lines: readonly Line[],
  task: string,
  now: number,
  doneAt = 0,
): 'new' | 'queued' | 'running' | 'done' {
  let state: 'new' | 'queued' | 'running' | 'done' = 'new'
  let startedAt = 0
  let doneSince = 0
  for (const line of lines) {
    if (line.task !== task) continue
    if (line.kind === 'settled' || line.kind === 'overruled') {
      if (state === 'done') doneSince = Math.max(doneSince, line.at)
    } else if (line.kind === 'queued') state = state === 'new' ? 'queued' : state
    else if (line.kind === 'started') {
      state = 'running'
      startedAt = line.at
    } else if (line.kind === 'finished') {
      state = 'done'
      doneSince = line.at
    } else if (line.kind === 'skipped') {
      state = line.final ? 'done' : 'queued'
      doneSince = line.at
    }
  }
  if (state === 'done' && doneAt > doneSince) return 'new'
  // Started and never finished, long ago: the window that ran it closed. It
  // waits again, and the budget (which counts starts) says whether it runs.
  if (state === 'running' && now - startedAt > LOST_MS) return 'queued'
  return state
}

/** Runs started for one task. */
export function startsFor(lines: readonly Line[], task: string): number {
  return lines.filter((line) => line.kind === 'started' && line.task === task).length
}

/** Runs started since a moment. */
export function startsSince(lines: readonly Line[], since: number): number {
  return lines.filter((line) => line.kind === 'started' && line.at >= since).length
}

/**
 * Runs in one project since a moment that looked, or are looking now: what the
 * day's cap counts. A run that could not look — finished `cancelled`, with why
 * — spent nothing worth a cap and is not counted, nor is one started and lost
 * with the window that ran it (`LOST_MS`), which never finished at all.
 */
export function lookedSince(
  lines: readonly Line[],
  project: string,
  since: number,
  now: number,
): number {
  const ended = new Map<string, string>()
  for (const line of lines) if (line.kind === 'finished') ended.set(line.run, line.state)
  return lines.filter((line) => {
    if (line.kind !== 'started' || line.at < since) return false
    if (!line.task.startsWith(`${project}/`)) return false
    const state = ended.get(line.run)
    if (state === undefined) return now - line.at <= LOST_MS
    return state !== 'cancelled'
  }).length
}

/** The newest finished run of a task, or null. */
export function lastFinished(lines: readonly Line[], task: string): Finished | null {
  return (
    lines.findLast((line): line is Finished => line.kind === 'finished' && line.task === task) ??
    null
  )
}

/** The model an account's runs stand on where nobody chose one: the last run's. Null before the first. */
export function modelStood(lines: readonly Line[], account: string | null): string | null {
  const last = lines.findLast(
    (line): line is Finished =>
      line.kind === 'finished' && line.unchosen === true && (line.account ?? null) === account,
  )
  return last?.model ?? null
}

/** How one run was settled, or null, by overruling all of it or sending its task back. */
export function settledRun(lines: readonly Line[], run: string): Settled | null {
  return (
    lines.findLast((line): line is Settled => line.kind === 'settled' && line.run === run) ?? null
  )
}

/** The points of one run that were overruled, with why and by whose decision. */
export function overrulesOf(
  lines: readonly Line[],
  run: string,
): { point: string; said: string; decided?: Decider }[] {
  return lines
    .filter((line): line is Overruled => line.kind === 'overruled' && line.run === run)
    .map((line) => ({
      point: line.point,
      said: line.said,
      ...(line.decided ? { decided: line.decided } : {}),
    }))
}
