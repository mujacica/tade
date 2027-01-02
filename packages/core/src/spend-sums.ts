import type { TadeEvent } from './events.ts'
import type { PriceTable } from './prices.ts'
import {
  type AccountKinds,
  plusSpend,
  plusSpends,
  type Spend,
  type SpendReport,
  spendFrom,
  spendInto,
} from './spend.ts'
import type { UsageFold } from './spend-fold.ts'

// What was spent since a few moments, kept between the lines that add to it.
//
// A usage line is written several times a second while agents work, and the strip, every agent's
// row and the API keys each ask again in the frame it draws: added up from the whole journal each
// time, that was a third of everything the window did. Every line but those of the quarter hour
// under way is settled (`UsageFold.settled`), so its sum is kept and only the rest is added up
// again. One task is asked for by its name, because a journal names thousands and a window draws
// a few: copying every one of them for each line was what was left.

/** How the lines are priced and named: the same `rule` is the same prices and accounts. */
export interface SumsBy {
  rule: string
  prices: PriceTable
  accounts?: AccountKinds
  renamed?: (name: string | null) => string | null
}

interface Kept {
  rule: string
  /** What each account named in the lines was called when they were added. */
  names: Map<string | null, string | null>
  settled: readonly TadeEvent[]
  /** How many of the settled lines are in `sum`. */
  at: number
  sum: SpendReport
  fold: UsageFold
  /** How many lines the fold had been handed when `moving` was added up; -1 where it was not. */
  size: number
  moving: SpendReport
  /** The two as one, where somebody asked for it. */
  whole: SpendReport | null
}

/** How many moments are kept at once: today, the week and ever, and one a midnight turns over. */
const KEPT = 4

export class SpendSums {
  private readonly kept = new Map<number, Kept>()
  /** How many lines were added up, over its whole life: what a test holds to what is new. */
  added = 0

  /** What `spendFrom` says of all of `fold` since `since`: the same object until something moves it. */
  since(fold: UsageFold, since: number, by: SumsBy): SpendReport {
    const now = this.now(fold, since, by)
    const { sum, moving } = now
    now.whole ??= {
      total: plusSpend(sum.total, moving.total),
      byProject: plusSpends(sum.byProject, moving.byProject),
      byTask: plusSpends(sum.byTask, moving.byTask),
      byModel: plusSpends(sum.byModel, moving.byModel),
      byHarness: plusSpends(sum.byHarness, moving.byHarness),
      byAccount: plusSpends(sum.byAccount, moving.byAccount),
      byProvider: plusSpends(sum.byProvider, moving.byProvider),
    }
    return now.whole
  }

  /** Its `byProvider` alone. */
  providers(fold: UsageFold, since: number, by: SumsBy): Record<string, Spend> {
    const { sum, moving } = this.now(fold, since, by)
    return plusSpends(sum.byProvider, moving.byProvider)
  }

  /** One task of its `byTask`; undefined where no line names it. */
  task(fold: UsageFold, since: number, by: SumsBy, task: string): Spend | undefined {
    const now = this.now(fold, since, by)
    const was = now.sum.byTask[task]
    const more = now.moving.byTask[task]
    return was && more ? plusSpend(was, more) : (was ?? more)
  }

  /** Add up at most `most` more of the settled lines since `since`; whether some are left. */
  step(fold: UsageFold, since: number, by: SumsBy, most: number): boolean {
    return this.grown(fold, since, by, most).at < fold.settled.length
  }

  private now(fold: UsageFold, since: number, by: SumsBy): Kept {
    const now = this.grown(fold, since, by, Number.POSITIVE_INFINITY)
    if (now.size === fold.size) return now
    const moving = fold.moving
    this.added += moving.length
    now.moving = spendFrom(moving, windowOf(since, by, now.names))
    now.size = fold.size
    now.whole = null
    return now
  }

  /** What is kept of a moment, at most `most` more of the settled lines in it. */
  private grown(fold: UsageFold, since: number, by: SumsBy, most: number): Kept {
    const settled = fold.settled
    const was = this.kept.get(since)
    const still =
      was !== undefined &&
      was.fold === fold &&
      was.settled === settled &&
      was.rule === by.rule &&
      [...was.names].every(([name, called]) => (by.renamed?.(name) ?? name) === called)
    if (still && was.at === settled.length) return was
    const names = still ? was.names : new Map<string | null, string | null>()
    const at = still ? was.at : 0
    const more = settled.slice(at, at + most)
    this.added += more.length
    const window = windowOf(since, by, names)
    const sum = still ? spendInto(was.sum, more, window) : spendFrom(more, window)
    const now: Kept = {
      rule: by.rule,
      names,
      settled,
      at: at + more.length,
      sum,
      fold,
      size: -1,
      moving: sum,
      whole: null,
    }
    this.kept.delete(since)
    this.kept.set(since, now)
    for (const first of this.kept.keys()) {
      if (this.kept.size <= KEPT) break
      this.kept.delete(first)
    }
    return now
  }
}

/** The lines from `since`, priced and named by `by`, each name they say noted in `names`. */
function windowOf(since: number, by: SumsBy, names: Map<string | null, string | null>) {
  return {
    since,
    prices: by.prices,
    accounts: by.accounts,
    renamed: (name: string | null) => {
      const called = by.renamed?.(name) ?? name
      names.set(name, called)
      return called
    },
  }
}
