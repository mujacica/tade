// The runs of a project's checks asked for from a page, between the press and
// the run: what each waits for, and why one did not happen.
//
// A run says what it found in its own record. What it has no record of is the
// minutes it waits for the machine, and a refusal — and a press that shows
// neither looks like one nothing heard.

/** How long why a run did not happen is still said. */
const TROUBLE_MS = 30 * 60_000

export class RunsAsked {
  private readonly held = new Map<string, { waiting: string; trouble: string; at: number }>()
  private readonly now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  /** Whether one is under way here, waiting or running. */
  going(records: string): boolean {
    return (this.held.get(records)?.waiting ?? '') !== ''
  }

  at(records: string): { waiting: string; trouble: string } {
    const one = this.held.get(records)
    if (one === undefined) return { waiting: '', trouble: '' }
    const old = one.waiting === '' && this.now() - one.at > TROUBLE_MS
    return { waiting: one.waiting, trouble: old ? '' : one.trouble }
  }

  waits(records: string, waiting: string): void {
    this.held.set(records, { waiting, trouble: '', at: this.now() })
  }

  /** It ended: with a record of its own, or with why there is none. */
  ended(records: string, trouble = ''): void {
    if (trouble === '') this.held.delete(records)
    else this.held.set(records, { waiting: '', trouble, at: this.now() })
  }
}
