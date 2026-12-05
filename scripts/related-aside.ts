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

/** automake's and meson's "skipped", which Tade reads as a related run that stood aside (`stoodAside`). */
export { STANDS_ASIDE } from '../packages/checks/core/src/related.ts'

/** Past this share of the suite, the tests a change reaches are the full checks' question. */
export const MOST = 0.5

/** What the related tests' deciding is about: the paths, and what the graph picked from them. */
export interface Selection {
  /** A changed path every test runs under (a manifest, the lockfile, the vitest config), if any. */
  all: string | undefined
  /** The test files picked. */
  related: readonly string[]
  /** The paths the change is about, as named. */
  named: readonly string[]
  /** How many test files the suite has. */
  tests: number
}

/**
 * Why the related tests stand aside, as the one line Tade records (`asideSaid`).
 * Null where they run.
 */
export function standsAside(selection: Selection): string | null {
  const judge = 'the related tests stand aside, and the full checks judge this change (pnpm check).'
  if (selection.all !== undefined) {
    return `${selection.all} is something every test runs under, so every test is related: ${judge}`
  }
  const named = new Set(selection.named)
  const reached = selection.related.filter((test) => !named.has(test)).length
  if (selection.tests === 0 || reached <= selection.tests * MOST) return null
  return `${reached} of ${selection.tests} test files are reached through what changed, more than half the suite: ${judge}`
}
