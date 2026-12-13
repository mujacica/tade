import type { TadeEvent } from '@tade/core'
import { dayStart, type Elsewhere, monthStart, type Spent, spentIn } from './budget.ts'

export { elsewhereAt } from './budget.ts'
export type { Elsewhere }

// What every node but one has spent, for that one's budget (design §12.4:
// "at start and in the proxy"). A node's proxy folds its own journal, which
// holds only what its own boxes spent; with more than one node a person's
// day ($40) and the organisation's month ($600) would each be spent once per
// node. So the master — which hears every node's `usage` lines as its own,
// each with the node it came from (`Server.hear`) — hands each node the rest:
// what was spent everywhere *else* today by each person, and this month in
// all (`Elsewhere`). The node adds its own live journal to it, so a call it
// just made counts at once, and nothing is counted twice.
//
// **A figure, not a tally the proxy keeps**: the ledger is a fold over the
// master's journal (`take` is handed its lines), rebuilt from the journal on
// every restart, and what it hands a node is only ever *added* to a budget —
// a node that has heard nothing from its master folds its own lines, which is
// what one node always did.

interface Row {
  at: number
  node: string
  person: string | null
  usd: number
  unpriced: number
}

const add = (a: Spent, b: Spent): Spent => ({
  usd: a.usd + b.usd,
  unpriced: a.unpriced + b.unpriced,
})
const NOTHING: Spent = { usd: 0, unpriced: 0 }

export class Ledger {
  private rows: Row[] = []
  private after = 0

  /** The journal's lines after the last taken; only `usage` lines are kept, and only this month's. */
  take(events: readonly TadeEvent[], now: number): void {
    const month = monthStart(now)
    for (const event of events) {
      if (event.seq <= this.after) continue
      this.after = event.seq
      if (event.type !== 'usage') continue
      const at = Date.parse(event.ts)
      if (!(at >= month)) continue
      const spent = spentIn([event])
      const node = typeof event.detail.node === 'string' ? event.detail.node : ''
      this.rows.push({ at, node, person: event.for ?? null, ...spent })
    }
    // A month gone is nobody's budget any more.
    if (this.rows.length > 0 && (this.rows[0] as Row).at < month)
      this.rows = this.rows.filter((row) => row.at >= month)
  }

  /** The last line taken: where `take` reads from next. */
  get cursor(): number {
    return this.after
  }

  /** What the nodes named spent this month, in all: a hosted node's burst budget. */
  spentOn(nodes: ReadonlySet<string>, now: number): Spent {
    const month = monthStart(now)
    let spent = NOTHING
    for (const row of this.rows) if (nodes.has(row.node) && row.at >= month) spent = add(spent, row)
    return spent
  }

  /** What everything but `node` spent: today's by person, and this month's. */
  elsewhere(node: string, now: number): Elsewhere {
    const day = dayStart(now)
    const month = monthStart(now)
    const persons: Record<string, Spent> = {}
    let org = NOTHING
    for (const row of this.rows) {
      if (row.node === node || row.at < month) continue
      org = add(org, row)
      if (row.person !== null && row.at >= day)
        persons[row.person] = add(persons[row.person] ?? NOTHING, row)
    }
    return { day, month, persons, org }
  }
}
