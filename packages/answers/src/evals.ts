import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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

/** Run every question of a set through `ask`, one at a time, and keep what each came to. */
export async function runEvals(
  questions: readonly EvalQuestion[],
  ask: (q: EvalQuestion) => Promise<Answered>,
  opts: { file: string; now: () => number },
): Promise<EvalResult[]> {
  const run = opts.now()
  const results: EvalResult[] = []
  for (const q of questions) {
    let result: EvalResult
    try {
      result = score(q, await ask(q), run)
    } catch (err) {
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
      }
    }
    results.push(result)
  }
  await mkdir(dirname(opts.file), { recursive: true })
  await appendFile(opts.file, results.map((r) => `${JSON.stringify(r)}\n`).join(''))
  return results
}

/** Every result kept, by run, oldest run first. */
export async function readEvalRuns(file: string): Promise<EvalResult[][]> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const by = new Map<number, EvalResult[]>()
  for (const value of jsonLines(text).values) {
    const one = value as EvalResult
    if (typeof one?.run !== 'number' || typeof one.id !== 'string') continue
    by.set(one.run, [...(by.get(one.run) ?? []), one])
  }
  return [...by.entries()].sort((a, b) => a[0] - b[0]).map(([, results]) => results)
}

export interface EvalReport {
  run: number
  passed: number
  of: number
  /** The run before, where there is one: the baseline. */
  baseline: { run: number; passed: number; of: number } | null
  /** Passed in the baseline, failed now. */
  regressed: string[]
  /** Failed in the baseline, passed now. */
  fixed: string[]
  escalated: number
  researched: number
  usd: number
  whole: boolean
}

/** How the latest run did against the one before it. Null where nothing has run. */
export function evalReport(runs: readonly (readonly EvalResult[])[]): EvalReport | null {
  const last = runs.at(-1)
  if (!last || last.length === 0) return null
  const before = runs.length > 1 ? runs.at(-2) : undefined
  const was = new Map((before ?? []).map((r) => [r.id, r.pass]))
  return {
    run: last[0]?.run ?? 0,
    passed: last.filter((r) => r.pass).length,
    of: last.length,
    baseline: before?.length
      ? { run: before[0]?.run ?? 0, passed: before.filter((r) => r.pass).length, of: before.length }
      : null,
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
    ? ` (baseline ${report.baseline.passed} of ${report.baseline.of})`
    : ' (no baseline: this is the first run)'
  const lines = [
    `${project}: ${report.passed} of ${report.of} questions passed${base}; ${report.escalated} re-drafted, ${report.researched} sent to research; ${report.whole ? '' : '≥ '}$${report.usd.toFixed(3)}.`,
  ]
  if (report.regressed.length)
    lines.push(`Passed before and fail now: ${report.regressed.join(', ')}.`)
  if (report.fixed.length) lines.push(`Failed before and pass now: ${report.fixed.join(', ')}.`)
  return lines.join('\n')
}
