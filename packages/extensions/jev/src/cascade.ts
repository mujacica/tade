// The cheap step goes first (Tade Server design §12.3).
//
// A cheap default — Haiku drafting an answer, a page written quickly — is made
// safe by a judge reading it: where Jev doubts it, the dearer step runs. **It
// may only ever add caution**, and here caution is the dearer step: Jev can
// send work up, never down. It never skips the cheap step's checks, never
// takes the cheap answer over the dear one, and where it cannot answer —
// no key, a failure, a deadline — the dearer step is taken and that is said,
// so a missing judge costs money and never correctness.
//
// What it asked and whether it went up is on the span (`app.jev.p`,
// `app.escalated`, `app.jev.why`), so the escalation rate per route is a
// dashboard rather than a belief.

/** What a step of the cascade is told to do its work under. */
export type CascadeStep<T> = (signal: AbortSignal) => Promise<T>

/** How much Jev doubts a draft: a probability, and which judge said it. */
export interface Doubt {
  /** That the draft should not stand — already the doubting side of whatever was asked. */
  p: number
  version: string
}

/** Anything a span is told more about as it becomes known (`@tade/telemetry`'s `Span`). */
export interface Told {
  about(attributes: Readonly<Record<string, string | number | boolean>>): void
}

export interface Cascade<T> {
  cheap: CascadeStep<T>
  /** The dearer step: given the cheap draft where there was one, to do better than. */
  dear: (signal: AbortSignal, draft: T | null) => Promise<T>
  /** Jev reading the cheap draft. Null where there is no judge to ask — no key. */
  judge: ((draft: T, signal: AbortSignal) => Promise<Doubt>) | null
  /** At or above this doubt the dearer step runs (`thresholds(ctx).act`, unless said). */
  bar: number
  signal: AbortSignal
  span?: Told
}

export interface Cascaded<T> {
  value: T
  escalated: boolean
  /** Jev's doubt, where it answered. */
  p: number | null
  /** Why the dearer step ran, in a sentence, where it did. */
  why: string | null
}

/** Run the cheap step, have Jev read it, and run the dearer one on doubt or with nobody to ask. */
export async function cascade<T>(steps: Cascade<T>): Promise<Cascaded<T>> {
  const up = async (draft: T | null, why: string, p: number | null): Promise<Cascaded<T>> => {
    steps.span?.about({
      'app.escalated': true,
      'app.jev.why': why,
      ...(p === null ? {} : { 'app.jev.p': p }),
    })
    return { value: await steps.dear(steps.signal, draft), escalated: true, p, why }
  }
  // Without a judge the cheap step is not worth running: nothing could say it
  // was good enough, and the dear step would be run anyway.
  if (!steps.judge)
    return up(null, 'no judge to read the cheaper step, so the dearer one ran', null)
  const draft = await steps.cheap(steps.signal)
  let doubt: Doubt
  try {
    doubt = await steps.judge(draft, steps.signal)
  } catch (err) {
    if (steps.signal.aborted) throw err
    const said = err instanceof Error ? err.message : String(err)
    return up(
      draft,
      `the judge could not read the cheaper step (${said}), so the dearer one ran`,
      null,
    )
  }
  if (!Number.isFinite(doubt.p)) {
    return up(draft, 'the judge gave no probability, so the dearer one ran', null)
  }
  if (doubt.p >= steps.bar) {
    return up(draft, `the judge doubted the cheaper step at ${doubt.p.toFixed(2)}`, doubt.p)
  }
  steps.span?.about({ 'app.escalated': false, 'app.jev.p': doubt.p })
  return { value: draft, escalated: false, p: doubt.p, why: null }
}
