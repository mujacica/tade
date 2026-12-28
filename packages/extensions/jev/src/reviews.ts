import { createHash } from 'node:crypto'
import { appendFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { unnumbered } from './questions.ts'

// The record: what was read, what every question answered, and what came of
// it.
//
// Almost all of it is derived — the looks, the findings, what each became — and
// stays that way: `jev_findings` works it out from the journal, the way status
// does. What cannot be derived is kept here, append-only, next to the journal:
// every answer including the ones that did not fire, and the version that gave
// them. Keep only what cleared the threshold and you can never ask what 0.75
// would have done; lose the version and the first time the numbers drift after
// a release there is nothing to argue from.
//
// This file is evidence, not state. Delete it and the review watch behaves
// exactly the same — it just goes blind about itself, and the sweep finds
// nothing left to ask about. Nothing in the loop reads it to decide anything:
// an account is an agent's testimony and a verdict is somebody else's answer,
// and neither of them starts, stops, holds or allows a single thing.

const DIR = 'jev'
const FILE = 'reviews.jsonl'

/** What one reading of one change answered. */
export interface Review {
  at: string
  project: string
  /** What the finding keys are built from: a task, or a project and a branch. */
  unit: string
  tasks: string[]
  base: string
  head: string
  /**
   * The commits that were read, oldest first, where they were one agent's own
   * on a branch it shares rather than all of `base...head` — which is then
   * everybody's work since the oldest task branched, and not what was read.
   */
  commits?: string[]
  /**
   * The change that was read (`changeOf`), written down since verdicts are about
   * one change. A reading without it is from before, and what it raised stays
   * closed wherever it counted as closed then (`findingsOf`).
   */
  change?: string
  /** The version that answered. */
  version: string
  /** The version of the questions it answered: `RUBRIC` when they were asked. */
  rubric: string
  files: number
  /**
   * What the reading left out, where the change was too big to read whole, or
   * null where it read all of it. Kept because a reading of part of a change
   * is different evidence from a reading of the whole, and nothing else in the
   * record would ever say which of the two this was.
   */
  part: string | null
  requests: number
  cost_usd: number
  /** Every question's answer, not only the ones that fired. */
  answers: Record<string, number>
  /** The file each question was highest about: the one thing a reader is pointed at. */
  where: Record<string, string>
  /** The questions that cleared the reporting threshold. */
  raised: string[]
  /**
   * The questions that cleared the pack's own bar and were kept back by what
   * the project's verdicts taught (`learned.ts`): muted, or under a bar those
   * verdicts raised. Asked, recorded, reaching nobody — and kept, so what a
   * muted question would have said can still be counted.
   */
  held?: string[]
  /**
   * Whether the review watch made this reading. What it raises it tells the
   * moment it raises it, a change nobody in particular wrote with its verdict
   * asked for in the same line, so the sweep does not ask a second time in
   * the same minute. Unsaid, `jev_review` made it, or a watch from before.
   */
  told?: boolean
  /** What the agent whose change it was said about it, per question. */
  account: Record<string, Account>
  /** What somebody who could explain it said afterwards, per question. */
  verdict: Record<string, Verdict>
}

/**
 * What the agent whose diff it was said about a finding, while it still
 * remembered why the code is the way it is.
 *
 * It is not a verdict and never becomes one. An agent knows its own reasons,
 * which is worth having; it is also the party being measured, and a defendant
 * does not grade the exam. So this is testimony the calibration never reads —
 * what it feeds is the sweep, which asks somebody else to decide.
 */
export interface Account {
  /** What the agent did about it: fixed the cause, or says there is nothing to fix. */
  did: 'fixed' | 'not real'
  /** The agent's task. */
  by: string
  said: string
  at: string
  /** The questions version it was answering. */
  rubric: string
  /** The change it is about (`changeOf`). Lines from before 3 Dec 2026 have none. */
  change?: string
}

/** What a reader made of one finding: the half of the record Jev cannot give. */
export interface Verdict {
  was: 'confirmed' | 'false positive'
  by: string
  said: string
  at: string
  /** What in the change decided it: the first thing the sentence cited. */
  cited: string
  /** The questions version it was answering. */
  rubric: string
  /** The change it is about (`changeOf`). Lines from before 3 Dec 2026 have none. */
  change?: string
}

const changes = new WeakMap<object, string>()

/**
 * A short mark for the change a reading read: its commits, or its range where
 * it was read as one.
 *
 * A unit's name says where a change is and not which one it is: a branch keeps
 * its name for every change there will ever be on it, and a task for every
 * commit it goes on to make. Filed by the name alone, a verdict of 29 Sep on
 * `zahlenzauber:main` closed a finding of 3 Dec about other commits two
 * seconds after it was raised. It is worked out from what every reading has
 * always kept, so readings from before there was a mark have one too.
 *
 * Commits, and not the text of the diff: two readings of the same commits are
 * about the same change whatever was left out of either of them. A rebase makes
 * other commits, so it makes another change, and its findings are open again.
 */
export function changeOf(read: {
  base: string
  head: string
  commits?: readonly string[] | undefined
}): string {
  const had = changes.get(read)
  if (had) return had
  const what =
    read.commits && read.commits.length > 0 ? read.commits.join(' ') : `${read.base}..${read.head}`
  const mark = createHash('sha256').update(what).digest('hex').slice(0, 8)
  changes.set(read, mark)
  return mark
}

type Line = Partial<Review> & {
  verdict?: Record<string, Verdict>
  account?: Record<string, Account>
}

function pathOf(home: string): string {
  return join(home, DIR, FILE)
}

/** Where the review log is, for a reader that keeps what it read by the file's size and time. */
export const reviewsPath = pathOf

/** Write one reading down. Never throws over a record: evidence is not the work. */
export function recordReview(home: string, review: Review): void {
  append(home, review)
}

/**
 * What a reader made of a finding, afterwards. Appended like everything else,
 * never a rewrite: the review as it was read stays exactly as it was.
 */
export function recordVerdict(
  home: string,
  about: { project: string; unit: string; question: string; verdict: Verdict },
): void {
  append(home, {
    at: about.verdict.at,
    project: about.project,
    unit: about.unit,
    verdict: { [about.question]: about.verdict },
  })
}

/**
 * What the agent whose change it was said about a finding. Appended beside the
 * verdicts and never mixed with them: two different people answering two
 * different questions.
 */
export function recordAccount(
  home: string,
  about: { project: string; unit: string; question: string; account: Account },
): void {
  append(home, {
    at: about.account.at,
    project: about.project,
    unit: about.unit,
    account: { [about.question]: about.account },
  })
}

function append(home: string, line: Line): void {
  try {
    mkdirSync(join(home, DIR), { recursive: true, mode: 0o700 })
    const path = pathOf(home)
    appendFileSync(path, `${JSON.stringify(line)}\n`, { mode: 0o600 })
    chmodSync(path, 0o600)
  } catch {
    // A record that cannot be written is not a reason to fail the reading.
  }
}

/**
 * The reading an account or a verdict is about: the newest one of the change it
 * names that raised the question. One that names no change was written before
 * they did, and is about the newest reading that had raised it by then — which
 * is the only finding of that name there was to be read when it was written.
 */
function readingFor(
  readings: readonly Review[],
  question: string,
  change: string | undefined,
): Review | undefined {
  const id = unnumbered(question).id
  let about: Review | undefined
  for (let at = readings.length - 1; at >= 0; at--) {
    const one = readings[at]
    if (!one || (change && changeOf(one) !== change)) continue
    if (one.raised.some((raised) => unnumbered(raised).id === id)) return one
    about ??= one
  }
  return about
}

/**
 * Every reading, oldest first, with the accounts and verdicts folded onto the
 * reading they are about. A line that will not read is skipped, never thrown over.
 */
export function readReviews(home: string): Review[] {
  let raw: string
  try {
    raw = readFileSync(pathOf(home), 'utf8')
  } catch {
    // Nothing has been read yet, which is the normal case.
    return []
  }
  const reviews: Review[] = []
  const byUnit = new Map<string, Review[]>()
  for (const text of raw.split('\n')) {
    if (text.trim() === '') continue
    let line: Line
    try {
      line = JSON.parse(text) as Line
    } catch {
      continue
    }
    if (!line || typeof line !== 'object' || typeof line.unit !== 'string') continue
    if (!line.answers) {
      // An account or a verdict on its own, about a reading further up.
      const readings = byUnit.get(line.unit) ?? []
      for (const [question, said] of Object.entries(line.verdict ?? {})) {
        const about = readingFor(readings, question, said.change)
        if (about) about.verdict[question] = said
      }
      for (const [question, said] of Object.entries(line.account ?? {})) {
        const about = readingFor(readings, question, said.change)
        if (about) about.account[question] = said
      }
      continue
    }
    const review: Review = {
      at: String(line.at ?? ''),
      project: String(line.project ?? ''),
      unit: line.unit,
      tasks: Array.isArray(line.tasks) ? line.tasks.map(String) : [],
      base: String(line.base ?? ''),
      head: String(line.head ?? ''),
      // A line written before this existed says nothing about which commits,
      // and `jev_replay` reads its trailers again for it.
      ...(Array.isArray(line.commits) && line.commits.length > 0
        ? { commits: line.commits.map(String) }
        : {}),
      ...(typeof line.change === 'string' ? { change: line.change } : {}),
      version: String(line.version ?? ''),
      // A line written before there was a rubric version says so as nothing,
      // which is the honest answer: it is not the rubric of the day it is read.
      rubric: String(line.rubric ?? ''),
      files: Number(line.files ?? 0),
      // A line written before this existed read all of what it read, which is
      // what null says.
      part: typeof line.part === 'string' ? line.part : null,
      requests: Number(line.requests ?? 0),
      cost_usd: Number(line.cost_usd ?? 0),
      answers: { ...(line.answers ?? {}) },
      where: { ...(line.where ?? {}) },
      raised: Array.isArray(line.raised) ? line.raised.map(String) : [],
      ...(Array.isArray(line.held) && line.held.length > 0 ? { held: line.held.map(String) } : {}),
      ...(line.told === true ? { told: true } : {}),
      account: { ...(line.account ?? {}) },
      verdict: { ...(line.verdict ?? {}) },
    }
    reviews.push(review)
    const readings = byUnit.get(review.unit)
    if (readings) readings.push(review)
    else byUnit.set(review.unit, [review])
  }
  return reviews
}
