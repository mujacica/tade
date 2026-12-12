import { batchRunsFor, type ChecksConfig } from '@tade/core'
import type { CheckRun } from './port.ts'

// How a run is said, in one line, wherever it is read: a tool's answer, a
// context file, the window's own words. One place, so a run that happened
// here and a run that happened on a forge never read as different things.

/** One run as a line: `- ✓ \`tests\` passed (here) — 412 passed`. */
export function checkLine(run: CheckRun): string {
  return `- ${glyphOf(run.state)} \`${run.check}\` ${run.state} (${whereOf(run)})${
    run.summary ? ` — ${run.summary}` : ''
  }${run.recordTrouble ? ` — ${run.recordTrouble}` : ''}`
}

/** A run's state as one character: green, red or going. */
export function glyphOf(state: CheckRun['state']): string {
  if (state === 'passed') return '✓'
  if (state === 'failed' || state === 'timed out') return '✗'
  if (state === 'skipped' || state === 'cancelled') return '–'
  return '⋯'
}

/**
 * What to say beside a run recorded against an earlier commit that still
 * stands, because the bytes it read are the bytes this commit holds. Said
 * rather than hidden: anybody reading a tick is owed what ran, and when.
 */
export function carriedNote(run: CheckRun, carried: boolean): string {
  return carried ? ` (ran at ${run.commit.slice(0, 8)}, over these very bytes)` : ''
}

/** Where it ran, as a person reads it: `here`, or the forge's own name. */
export function whereOf(run: CheckRun): string {
  return run.where.kind === 'here' ? 'here' : run.where.forge
}

/** What an `unknown` rollup with green related tests beside it is called, wherever it is said. */
export const FULL_PENDING = 'related tests passed, full run pending'

/**
 * What an `unknown` rollup with green related tests beside it is called where
 * no full run is coming from Tade: batched, with `checks.before: off`, so the
 * window runs no batch on HEAD (`batchRunsFor`) and CI is the full run.
 */
export const FULL_IS_CI = "related tests passed, full run is CI's"

/**
 * The few words for where a commit stands, with the related tests beside the
 * rollup: null where they add nothing, so the rollup's own word stands. Never
 * a green — the related run is a look at a few tests, and the full checks are
 * what pass or fail a tree. "Pending" only where a full run is coming here:
 * batched under `checks.before: off`, it is CI's (`batchRunsFor`).
 */
export function pendingWords(
  rollup: 'pass' | 'fail' | 'unknown',
  related: 'passed' | 'failed' | 'stood aside' | null,
  here: { batched: boolean; rule: ChecksConfig },
): string | null {
  if (rollup !== 'unknown' || related === null) return null
  if (related === 'failed') return 'related tests failed'
  const ci = here.batched && !batchRunsFor(here.rule)
  if (related === 'stood aside') return ci ? STOOD_ASIDE_FOR_CI : STOOD_ASIDE
  return ci ? FULL_IS_CI : FULL_PENDING
}

/** What an `unknown` rollup is called when the related tests stood aside for the full run (`stoodAside`). */
export const STOOD_ASIDE = 'related tests stood aside, full run pending'

/** The same, where the full run is CI's rather than a batch here (`FULL_IS_CI`). */
export const STOOD_ASIDE_FOR_CI = "related tests stood aside, full run is CI's"
