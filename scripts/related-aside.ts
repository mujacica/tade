// When the tests a change touches are most of the suite, the related run does
// not run them: it says so and exits with STANDS_ASIDE, and the full checks
// judge the change.
//
// A related run is one agent's quick look before it commits, and where the full
// checks are batched it runs in the batch's own tree, which nobody else can
// use while it runs. A lockfile picked all 11,900 tests. At e63fccfc,
// pnpm-lock.yaml held that tree for 40 minutes, timed out, and every other
// agent's related run was refused meanwhile. The question it was answering
// ("does all of it still work") is the one the batch's full run answers once
// for every commit in the batch. So past half the suite, the related name is
// wrong for the run, and it stands aside.
//
// Only what the changed paths reach counts: a test file named among them is
// one somebody asked for by name. Narrowing a red batch hands this script the
// failing tests, and those always run, however many there are.
//
// Half is weighed by time as well as by files, because the files are not
// alike: at 849843b3 a change to checks-core's `read.ts` reached 344 of 1,091
// test files, under a third, and they were 87% of what the suite took — the
// window, the CLI and the orchestrator, every one spawning real git and PTYs —
// so the related run held the batch's tree for over half an hour. What each
// file took is vitest's own record of its last run (`tookFrom`), and where
// there is none the files are counted alone, as they always were.
//
// A fresh checkout has no such record, and an agent's box is always a fresh
// checkout, so there the time rule never weighed anything: at a550d1da a change
// to the server's `server.ts` reached 131 of 1,310 test files, a tenth — ~70
// of them spawn the CLI, which reaches 1,341 files — and in a box those and the
// package coverage's 75 more ran 37 minutes, the 131 nine tenths of it, with
// the tests timing each other out. So where vitest has
// recorded nothing here, the record a full run wrote and somebody committed is
// read instead (`TOOK_RECORD`, `pnpm coverage --took`): another machine's
// times, but a share of a suite is a ratio, and the files are as unlike there.

import { relative, sep } from 'node:path'
import type { JsonReport } from './shards.ts'

/** automake's and meson's "skipped", which Tade reads as a related run that stood aside (`stoodAside`). */
export { STANDS_ASIDE } from '../packages/checks/core/src/related.ts'

/**
 * Paths every test runs under: touching one is touching all of them. The
 * commit hook's smoke run reads it too (`smoke.ts`), and runs its whole set.
 */
export const EVERYTHING: readonly RegExp[] = [
  /^vitest\.config\.ts$/,
  /^test\/(no-gui|own-home|one-suite|own-tmp|own-hosts)\.ts$/,
  // Any manifest, as vitest's own `forceRerunTriggers` has it.
  /(^|\/)package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^tsconfig(\.[^/]*)?\.json$/,
]

/** Past this share of the suite's files, the tests a change reaches are the full checks' question. */
export const MOST = 0.5

/**
 * And past this share of the time the suite takes. It was half, which let a
 * change through to 25 minutes of tests on the machine somebody was working on;
 * a fifth is ten, two or three with four workers.
 */
export const MOST_TIME = 0.2

/**
 * The most test files anything runs here without a person asking for the full
 * suite: what a related run may reach, and what `test/one-suite.ts` lets
 * through (`NARROW`), so the one never picks a run the other refuses.
 */
export const MOST_FILES = 200

/** What the related tests' deciding is about: the paths, and what the graph picked from them. */
export interface Selection {
  /** A changed path every test runs under (a manifest, the lockfile, the vitest config), if any. */
  all: string | undefined
  /** The test files picked. */
  related: readonly string[]
  /** The paths the change is about, as named. */
  named: readonly string[]
  /** Every test file the suite has. */
  tests: readonly string[]
  /** What each test file took when it last ran, in ms, where that is recorded. */
  took?: ReadonlyMap<string, number>
}

/**
 * Why the related tests stand aside, as the one line Tade records (`asideSaid`).
 * Null where they run.
 */
export function standsAside(selection: Selection, coverage = false): string | null {
  const aside = coverage ? 'package coverage stands aside' : 'the related tests stand aside'
  const judge = `${aside}, and the full checks judge this change (CI runs them).`
  if (selection.all !== undefined) {
    return `${selection.all} is something every test runs under, so every test is related: ${judge}`
  }
  const named = new Set(selection.named)
  const reached = selection.related.filter((test) => !named.has(test))
  const suite = selection.tests.length
  if (suite === 0) return null
  const files = `${reached.length} of ${suite} test files are reached through what changed`
  if (reached.length > suite * MOST) return `${files}, more than half the suite: ${judge}`
  if (reached.length > MOST_FILES) return `${files}, more than the ${MOST_FILES} run here: ${judge}`
  const share = timeShare(reached, selection.tests, selection.took)
  if (share === null || share <= MOST_TIME) return null
  return `${files}, and they took ${Math.floor(share * 100)}% of the suite's time when they last ran, more than a fifth of it: ${judge}`
}

/**
 * The share of the suite's time `reached` took, or null where nothing is
 * recorded. A file with no record of its own is weighed at the mean of the
 * ones that have one: a new test is neither free nor the whole suite.
 */
export function timeShare(
  reached: readonly string[],
  suite: readonly string[],
  took: ReadonlyMap<string, number> | undefined,
): number | null {
  const known = suite.flatMap((test) => {
    const ms = took?.get(test)
    return ms !== undefined && Number.isFinite(ms) && ms >= 0 ? [ms] : []
  })
  const total = known.reduce((sum, ms) => sum + ms, 0)
  if (known.length === 0 || total <= 0) return null
  const mean = total / known.length
  const weight = (test: string) => {
    const ms = took?.get(test)
    return ms !== undefined && Number.isFinite(ms) && ms >= 0 ? ms : mean
  }
  const all = suite.reduce((sum, test) => sum + weight(test), 0)
  const inSuite = new Set(suite)
  const part = reached.filter((test) => inSuite.has(test)).reduce((sum, t) => sum + weight(t), 0)
  return part / all
}

/**
 * What each test file took when it last ran, from vitest's own results cache
 * (`<cacheDir>/vitest/<project>/results.json`, `{ projects: { [name]: { files:
 * { [path]: { duration } } } } }`). Anything not in that shape is no record,
 * never a guess: an empty map, and the files are counted alone.
 */
export function tookFrom(texts: readonly string[]): Map<string, number> {
  const took = new Map<string, number>()
  for (const text of texts) {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      continue
    }
    const projects = (json as { projects?: unknown } | null)?.projects
    if (typeof projects !== 'object' || projects === null) continue
    for (const project of Object.values(projects)) {
      const files = (project as { files?: unknown } | null)?.files
      if (typeof files !== 'object' || files === null) continue
      for (const [path, result] of Object.entries(files)) {
        const ms = (result as { duration?: unknown } | null)?.duration
        if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) took.set(path, ms)
      }
    }
  }
  return took
}

/** Where the committed record of what each test file took is, from the repository root. */
export const TOOK_RECORD = 'scripts/related-took.json'

/**
 * What the related run weighs by: vitest's results cache here where it has
 * any, and otherwise the committed record — never the two mixed, since they
 * are two machines' clocks.
 */
export function tookOf(cache: readonly string[], record: string | undefined): Map<string, number> {
  const here = tookFrom(cache)
  return here.size > 0 ? here : tookFromRecord(record)
}

/**
 * The record a full run writes (`{ [path]: ms }`, sorted by path, whole
 * milliseconds, so it diffs line by line): every file the report timed. A file
 * with no times is left out rather than written as nought.
 */
export function tookRecord(report: JsonReport, root: string): string {
  const rows: Array<[string, number]> = []
  for (const file of report.testResults ?? []) {
    if (typeof file.name !== 'string' || typeof file.startTime !== 'number') continue
    if (typeof file.endTime !== 'number') continue
    const ms = Math.round(file.endTime - file.startTime)
    const path = relative(root, file.name).split(sep).join('/')
    if (Number.isFinite(ms) && ms >= 0 && path !== '') rows.push([path, ms])
  }
  rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `${JSON.stringify(Object.fromEntries(rows), null, 2)}\n`
}

/** The committed record read back: anything not in its shape is no record, never a guess. */
export function tookFromRecord(text: string | undefined): Map<string, number> {
  const took = new Map<string, number>()
  let json: unknown
  try {
    json = JSON.parse(text ?? '')
  } catch {
    return took
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return took
  for (const [path, ms] of Object.entries(json)) {
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) took.set(path, ms)
  }
  return took
}
