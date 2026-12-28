import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { NotSent } from '@tade/core'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod'
import type { Answered } from './answer.ts'
import { citedIn } from './citations.ts'
import { jsonLines } from './lines.ts'

// An eval set of questions per project (design §14.3 #5, §18): real questions
// somebody asked, each with what a right answer must cite and say, run against
// the answer flow and scored against the last run — the baseline — so a
// change to the gathering, the routes or the cascade's bar is measured rather
// than believed, and so is whether answers "sound right and are wrong".
//
// The set is **told** — written by people, in the project's folder in Tade's
// home (`evals.yaml`), never generated — and each run is appended to
// `evals.jsonl` beside it. A run's score is a fold over those lines.
//
// **Baselines** (phase 4, design §14.3 #5, junior's evals): a run is scored
// against a *pinned* baseline where a person accepted one — a line in
// `evals.jsonl` naming that run — and against the run before it otherwise.
// A baseline that moved with every run would let a slow slide read as
// nothing changing; a pinned one only moves when somebody moves it.
//
// **Routes**: a run says which models drafted (`route`), so the same set run
// on a cheaper route is compared with that route's own baseline and never
// with another's — which is how the cascade's choice of route is measured.
//
// What passes is checked with no model: an answer, not a hand-off to
// research; every path it must cite cited (by repository and path, at
// whatever commit); every phrase it must say said. A judge is not asked
// whether the answer is right, because a judge's yes is not a person's.

const EvalQuestion = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  ask: z.string().min(1),
  /** The repositories it is about (`owner/name`). */
  scope: z.array(z.string()).default([]),
  expect: z
    .strictObject({
      /** Paths a right answer cites: `owner/repo:path`, a prefix of a citation's path. */
      cites: z.array(z.string()).default([]),
      /** Phrases a right answer says, any case. */
      says: z.array(z.string()).default([]),
      /** That it should go to research rather than be answered here. */
      research: z.boolean().default(false),
    })
    .default({ cites: [], says: [], research: false }),
})
export type EvalQuestion = z.infer<typeof EvalQuestion>

const EvalSet = z.strictObject({ questions: z.array(EvalQuestion).default([]) })

export function evalsFile(projectDir: string): string {
  return join(projectDir, 'evals.yaml')
}

export function evalRunsFile(projectDir: string): string {
  return join(projectDir, 'evals.jsonl')
}

export type EvalSetRead = { ok: true; questions: EvalQuestion[] } | { ok: false; why: string }

/** A project's eval set; an empty one where there is no file, and why where it does not read. */
export async function readEvalSet(file: string): Promise<EvalSetRead> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, questions: [] }
    throw err
  }
  let raw: unknown
  try {
    raw = parseYaml(text) ?? {}
  } catch (err) {
    return { ok: false, why: `${file} is not YAML: ${(err as Error).message.split('\n')[0]}` }
  }
  const parsed = EvalSet.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, why: `${file}: ${issue?.path.join('.') || '(root)'}: ${issue?.message}` }
  }
  const ids = new Set<string>()
  for (const q of parsed.data.questions) {
    if (ids.has(q.id)) return { ok: false, why: `${file}: ${q.id} is there twice` }
    ids.add(q.id)
  }
  return { ok: true, questions: parsed.data.questions }
}

export interface EvalResult {
  /** The run it was part of: when it started, ms. */
  run: number
  id: string
  pass: boolean
  /** Why it failed, a clause each; empty when it passed. */
  missed: string[]
  kind: Answered['kind']
  escalated: boolean
  p: number | null
  usd: number
  whole: boolean
  /** The models that drafted it, `<cheap>→<dear>`, or `default` for the server's own. Absent on runs before this was kept. */
  route?: string
}

/** The route results carry when nobody said which models: the server's own. */
export const DEFAULT_ROUTE = 'default'

/** The route a pair of tier models makes, as results carry it. */
export function routeOf(models: { cheap?: string; dear?: string }): string {
  if (!models.cheap && !models.dear) return DEFAULT_ROUTE
  return `${models.cheap ?? DEFAULT_ROUTE}→${models.dear ?? DEFAULT_ROUTE}`
}

/** Whether a citation (`owner/repo@sha:path#line`) is at an expected `owner/repo:path` prefix. */
export function citesAt(citation: string, expected: string): boolean {
  const [repo, path] = expected.split(':', 2)
  const at = /^([^@]+)@[0-9a-f]+:([^#]+)/.exec(citation)
  if (!at || !repo || path === undefined) return false
  return at[1] === repo && (at[2] ?? '').startsWith(path)
}

/** How one answer scores against what a right one must do. */
export function score(q: EvalQuestion, answered: Answered, run: number): EvalResult {
  const missed: string[] = []
  const base = {
    run,
    id: q.id,
    kind: answered.kind,
    usd: answered.usd,
    whole: answered.whole,
  }
  if (q.expect.research) {
    if (answered.kind !== 'research')
      missed.push('it was answered here, where it should have gone to research')
    return { ...base, pass: missed.length === 0, missed, escalated: false, p: null }
  }
  if (answered.kind !== 'answered') {
    missed.push(`not answered: ${answered.why}`)
    return { ...base, pass: false, missed, escalated: false, p: null }
  }
  const cited = answered.sources
  for (const path of q.expect.cites) {
    if (!cited.some((line) => line.split(/ · |\s/).some((c) => citesAt(c, path))))
      missed.push(`it does not cite ${path}`)
  }
  const body = answered.body.toLowerCase()
  for (const phrase of q.expect.says) {
    if (!body.includes(phrase.toLowerCase())) missed.push(`it does not say "${phrase}"`)
  }
  if (citedIn(answered.body).length === 0) missed.push('it cites nothing')
  return {
    ...base,
    pass: missed.length === 0,
    missed,
    escalated: answered.escalated,
    p: answered.p,
  }
}

/**
 * Run every question of a set through `ask`, one at a time, and keep what each came to.
 * A run's number is the clock, but past every run already in the file: runs are
 * grouped and pinned by number, and two routes asked within one millisecond —
 * a fast machine and a scripted drafter do it — would otherwise be one run.
 */
export async function runEvals(
  questions: readonly EvalQuestion[],
  ask: (q: EvalQuestion) => Promise<Answered>,
  opts: { file: string; now: () => number; route?: string },
): Promise<EvalResult[]> {
  const kept = (await readEvalRuns(opts.file)).at(-1)?.[0]?.run
  const run = Math.max(opts.now(), kept === undefined ? Number.NEGATIVE_INFINITY : kept + 1)
  const route = opts.route ?? DEFAULT_ROUTE
  const results: EvalResult[] = []
  for (const q of questions) {
    let result: EvalResult
    try {
      result = { ...score(q, await ask(q), run), route }
    } catch (err) {
      // Not sent is no answer that got worse: nothing is scored on it.
      if (err instanceof NotSent) throw err
      result = {
        run,
        id: q.id,
        pass: false,
        missed: [`it could not be asked: ${(err as Error).message}`],
        kind: 'research',
        escalated: false,
        p: null,
        usd: 0,
        whole: false,
        route,
      }
    }
    results.push(result)
  }
  await mkdir(dirname(opts.file), { recursive: true })
  await appendFile(opts.file, results.map((r) => `${JSON.stringify(r)}\n`).join(''))
  return results
}

/** A baseline somebody accepted: a run of a route, from when on every run of it is scored against. */
export interface EvalBaseline {
  baseline: number
  route: string
  /** When it was accepted, ms. */
  at: number
}

async function readLines(file: string): Promise<unknown[]> {
  try {
    return jsonLines(await readFile(file, 'utf8')).values
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
}

/** Every result kept, by run, oldest run first. */
export async function readEvalRuns(file: string): Promise<EvalResult[][]> {
  const by = new Map<number, EvalResult[]>()
  for (const value of await readLines(file)) {
    const one = value as EvalResult
    if (typeof one?.run !== 'number' || typeof one.id !== 'string') continue
    by.set(one.run, [...(by.get(one.run) ?? []), one])
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, results]) => results)
}

/** Every baseline accepted, oldest first: the newest of a route's is the one that holds. */
export async function readEvalBaselines(file: string): Promise<EvalBaseline[]> {
  const out: EvalBaseline[] = []
  for (const value of await readLines(file)) {
    const one = value as EvalBaseline
    if (typeof one?.baseline !== 'number' || typeof one.route !== 'string') continue
    out.push({
      baseline: one.baseline,
      route: one.route,
      at: typeof one.at === 'number' ? one.at : 0,
    })
  }
  return out
}

/**
 * Pin a run as its route's baseline: every later run of that route is scored
 * against it until another is pinned. Refused — with why — for a run that is
 * not there, since a baseline nobody can read back compares with nothing.
 */
export async function acceptBaseline(
  file: string,
  run: number,
  now: number,
): Promise<{ ok: true; route: string } | { ok: false; why: string }> {
  const found = (await readEvalRuns(file)).find((results) => results[0]?.run === run)
  if (!found) return { ok: false, why: `there is no eval run ${run} in ${file}` }
  const route = found[0]?.route ?? DEFAULT_ROUTE
  await appendFile(file, `${JSON.stringify({ baseline: run, route, at: now })}\n`)
  return { ok: true, route }
}

export interface EvalReport {
  run: number
  /** The models the latest run drafted with. */
  route: string
  passed: number
  of: number
  /**
   * What it is scored against: the run a person pinned for its route
   * (`pinned`), or the run of its route before it; null for neither.
   */
  baseline: { run: number; passed: number; of: number; pinned: boolean } | null
  /** Whether its pass rate is under the baseline's. */
  below: boolean
  /** Passed in the baseline, failed now. */
  regressed: string[]
  /** Failed in the baseline, passed now. */
  fixed: string[]
  escalated: number
  researched: number
  usd: number
  whole: boolean
}

/**
 * How the latest run of `route` (the latest run's own, unless said) did
 * against its baseline: the run pinned for that route, or the one before it.
 * Null where nothing has run on it.
 */
export function evalReport(
  runs: readonly (readonly EvalResult[])[],
  opts: { baselines?: readonly EvalBaseline[]; route?: string } = {},
): EvalReport | null {
  const routeOfRun = (results: readonly EvalResult[]) => results[0]?.route ?? DEFAULT_ROUTE
  const route = opts.route ?? (runs.at(-1) ? routeOfRun(runs.at(-1) ?? []) : DEFAULT_ROUTE)
  const mine = runs.filter((results) => results.length > 0 && routeOfRun(results) === route)
  const last = mine.at(-1)
  if (!last || last.length === 0) return null
  const lastRun = last[0]?.run ?? 0
  const pin = [...(opts.baselines ?? [])].reverse().find((b) => b.route === route)
  const pinned = pin ? mine.find((results) => results[0]?.run === pin.baseline) : undefined
  const before =
    pinned && pin?.baseline !== lastRun ? pinned : mine.length > 1 ? mine.at(-2) : undefined
  const was = new Map((before ?? []).map((r) => [r.id, r.pass]))
  const passed = last.filter((r) => r.pass).length
  const baseline = before?.length
    ? {
        run: before[0]?.run ?? 0,
        passed: before.filter((r) => r.pass).length,
        of: before.length,
        pinned: before === pinned,
      }
    : null
  return {
    run: lastRun,
    route,
    passed,
    of: last.length,
    baseline,
    below: baseline !== null && passed / last.length < baseline.passed / baseline.of,
    regressed: last.filter((r) => !r.pass && was.get(r.id) === true).map((r) => r.id),
    fixed: last.filter((r) => r.pass && was.get(r.id) === false).map((r) => r.id),
    escalated: last.filter((r) => r.escalated).length,
    researched: last.filter((r) => r.kind === 'research').length,
    usd: last.reduce((sum, r) => sum + r.usd, 0),
    whole: last.every((r) => r.whole),
  }
}

/** A report in a few lines, for a person or a model. */
export function reportText(project: string, report: EvalReport | null, unread?: string): string {
  if (unread) return unread
  if (!report) return `${project} has no eval runs yet.`
  const base = report.baseline
    ? ` (${report.baseline.pinned ? 'pinned baseline' : 'the run before'} ${report.baseline.passed} of ${report.baseline.of})`
    : ' (no baseline: this is the first run)'
  const on = report.route === DEFAULT_ROUTE ? '' : ` on ${report.route}`
  const lines = [
    `${project}${on}: ${report.passed} of ${report.of} questions passed${base}; ${report.escalated} re-drafted, ${report.researched} sent to research; ${report.whole ? '' : '≥ '}$${report.usd.toFixed(3)}.`,
  ]
  if (report.regressed.length)
    lines.push(`Passed before and fail now: ${report.regressed.join(', ')}.`)
  if (report.fixed.length) lines.push(`Failed before and pass now: ${report.fixed.join(', ')}.`)
  if (report.below) lines.push('Its pass rate is under the baseline’s.')
  return lines.join('\n')
}
