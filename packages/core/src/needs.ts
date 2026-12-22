// What a task needs of the machine it runs on (`TaskFile.needs`), in the
// labels machines say they carry (`machine-labels.ts`): `os-macos`,
// `arch-arm64`, `xcode`. Pure — no `node:` import — so the queue's rule and
// the drawing can read it.
//
// **Spelled as every report spells a label**, with dashes and never a colon:
// a node's report refuses `os:macos`, and a server that refuses one ends the
// link as malformed. So a need is held to `LABEL` where the task is made
// (`needsProblem`), and a need nothing could ever carry is never written.
//
// **A rule, never the model.** Where work may run is decided here and in the
// router (`router.ts`'s `Want.labels`), at the moment of starting: a start on
// a machine that lacks a label is refused with why, and queued work waits
// with that reason until the machine has it. The orchestrator picks where to
// put work by these labels; nothing it says can start work where they are not.

/** A label, as every report carries one: what `tade node --label` takes too. */
export const LABEL = /^[a-z0-9][a-z0-9._-]{0,39}$/

/** The most labels one machine says, and the most one task needs. */
export const LABELS_MOST = 32

/** Why these needs cannot be kept on a task, or null where they can. */
export function needsProblem(needs: readonly string[]): string | null {
  if (needs.length > LABELS_MOST) return `a task needs at most ${LABELS_MOST} labels`
  const bad = needs.filter((one) => !LABEL.test(one))
  if (bad.length === 0) return null
  const colon = bad.find((one) => one.includes(':'))
  return `${bad.map((one) => `"${one}"`).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not a label: lowercase letters, digits, - . _, up to 40${
    colon ? `, and a dash where you wrote a colon (${colon.replace(/:/g, '-')})` : ''
  }`
}

/** Needs as a task keeps them: trimmed, each once, in the order given. */
export function needsOf(needs: readonly string[] | undefined): string[] {
  return [...new Set((needs ?? []).map((one) => one.trim()).filter(Boolean))]
}

/** The needs a machine labelled `labels` does not meet, in the order needed. */
export function unmetBy(needs: readonly string[], labels: readonly string[]): string[] {
  return needs.filter((one) => !labels.includes(one))
}

/**
 * Why a task that needs `needs` cannot run on this machine, or null where it
 * can: what a start here is refused with, and queued work held by. `labels`
 * null is a machine whose labels have not been worked out yet, which is
 * neither yes nor no and is said as such.
 */
export function needsUnmetHere(
  needs: readonly string[],
  machine: string,
  labels: readonly string[] | null,
): string | null {
  if (needs.length === 0) return null
  if (labels === null)
    return `it needs ${needs.join(', ')}, and what ${machine} is labelled with has not been worked out yet`
  const missing = unmetBy(needs, labels)
  if (missing.length === 0) return null
  return `it needs ${needs.join(', ')}, and ${machine} is not labelled ${missing.join(', ')}: put it on a machine that is (tade_servers lists each machine's labels)`
}

/**
 * A start refused because the machine lacks what the task needs: no failed
 * start, since nobody's answer but a machine with the label clears it. The
 * queue holds the work with the same sentence (`QueueFacts.unmet`) and starts
 * it the look after a machine has it.
 */
export class NeedsUnmet extends Error {
  constructor(said: string) {
    super(said)
    this.name = 'NeedsUnmet'
  }
}
