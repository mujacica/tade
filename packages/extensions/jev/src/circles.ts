// What an agent has been doing, counted — before anybody is asked to read it.
//
// A judge cannot count, so everything countable about a loop is counted here:
// how many times the same call came round, how many of those failed, how many
// turns ended badly. What is left for a reading is the only part nobody can
// derive — whether doing the same thing again is a loop or a method.
//
// Pure, and deliberately mean about what counts as going round: an agent that
// has been working for two hours is working, and an agent that ran the tests
// five times while they passed is running the tests.

/** One thing an agent did, as the window watched it happen. */
export interface Did {
  at: number
  tool: string
  about: string
  ok: boolean | null
}

/** How one of its turns ended, and whether it got anywhere where that was seen. */
export interface Ended {
  at: number
  status: 'ok' | 'error' | 'aborted'
  /** It wrote a file or got a call through that had failed before; absent is "nobody saw". */
  moved?: boolean
  /** The turn waited on infrastructure; neither a bad nor a still turn. */
  external?: boolean
}

/** The same call, however many times it was made. */
export function signatureOf(did: { tool: string; about: string }): string {
  return `${did.tool} ${did.about}`
}

/** What it did, in order, with the same thing counted rather than listed again. */
export interface Step {
  tool: string
  about: string
  times: number
  failed: number
}

export interface Circling {
  /** What it keeps doing: what the finding is about, and what it is known by. */
  signature: string
  times: number
  failed: number
  /** How many of its last turns ended badly, counting back from the newest. */
  badTurns: number
  /**
   * How many of its last turns got nowhere, counting back from the newest: no
   * file written and no call that had failed before working. A turn nobody saw
   * whole stops the count, so it is never more than was seen.
   */
  stillTurns: number
  /** Everything it did, oldest first, for whoever reads it. */
  steps: Step[]
}

/**
 * What is going round in what an agent did, or null for nothing worth asking
 * about.
 *
 * Three things bring an agent here, and none is an opinion: the same call
 * made `least` times with at least one of them failing — a repeat where
 * nothing ever failed is a method, not a loop — `badLeast` turns in a row
 * that ended badly, which is an agent that cannot get through a turn at all,
 * or `stillLeast` turns in a row with no new diff and no newly passing call
 * (design §12.6), which is an agent getting nowhere however its turns end.
 */
export function circlingIn(
  did: readonly Did[],
  ends: readonly Ended[],
  least: number,
  badLeast: number,
  stillLeast: number,
): Circling | null {
  const steps: Step[] = []
  const by = new Map<string, Step>()
  for (const one of did) {
    const key = signatureOf(one)
    const already = by.get(key)
    const step = already ?? { tool: one.tool, about: one.about, times: 0, failed: 0 }
    step.times += 1
    if (one.ok === false) step.failed += 1
    if (!already) {
      by.set(key, step)
      steps.push(step)
    }
  }
  let badTurns = 0
  for (let at = ends.length - 1; at >= 0; at--) {
    if (ends[at]?.external || ends[at]?.status !== 'error') break
    badTurns += 1
  }
  let stillTurns = 0
  for (let at = ends.length - 1; at >= 0; at--) {
    if (ends[at]?.external || ends[at]?.moved !== false) break
    stillTurns += 1
  }
  // Only a repeat that qualifies is a candidate: picking the busiest call first
  // let a passing one made more often hide a failing one going round.
  const repeating =
    [...by.entries()]
      .filter(([, step]) => step.times >= least && step.failed > 0)
      .sort(([, a], [, b]) => b.times - a.times || b.failed - a.failed)[0] ?? null
  if (!repeating && badTurns < badLeast && stillTurns < stillLeast) return null
  const last = did.at(-1)
  const [key, step] = repeating ?? [last ? signatureOf(last) : 'nothing', null]
  return {
    signature: key,
    times: step?.times ?? 0,
    failed: step?.failed ?? 0,
    badTurns,
    stillTurns,
    steps,
  }
}
