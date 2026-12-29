import {
  answersFor,
  listPriceOf,
  noSpend,
  planStandings,
  pricedOf,
  pricesFrom,
  type SpendReport,
  type TaskWorked,
} from '@tade/core'
import type { Frame, TaskRun, TaskSpent } from '../frame.ts'
import { projects } from '../model.ts'
import { spendPanel } from '../panels/spend/state.ts'
import { apiKeyRows, nextPlanSlot, spendView } from '../spend.ts'
import type { Actions, Subject, Wiring } from './context.ts'

// What the agents cost, and what a subscription has used up.
//
// The two are never added together. Where a plan pays for the work there is no
// price per turn, so what is used up is a share of a rolling window, and it
// lives in its own list rather than in a total that would then mean nothing.
// Every figure here is what the *service* told the harness; nothing is counted
// by Tade.
//
// Tade's own figures are folds over the journal, read on the window's beat.
// `planUsage` reads what each harness already holds, and a provider's own key
// figure is `Live`'s cached slow reading: nothing here reaches the network on
// a draw.

/**
 * How long a folded page may be re-read before it is folded again.
 *
 * The page can be asked for the whole journal now, and `facts()` is read four
 * times a second: forty-six thousand usage events folded on every frame to
 * redraw a figure in minutes is the cost of a page nobody could otherwise ask
 * the question on. So the fold is kept, and re-done when what went into it
 * changed — a new event, another range, another grouping — or when a second
 * has gone by, which is what a running clock needs and no more.
 */
const REFOLD_MS = 1_000

export class Spend implements Subject {
  private readonly wire: Wiring
  /** The last page folded: what it was of, when, and the answer. */
  private folded: { key: string; at: number; view: NonNullable<Frame['spendView']> } | null = null
  /** The agent rows' spend, latest runs and worked turns, kept until an input moves. */
  private rows: {
    ever: SpendReport['byTask'] | null
    runs: ReadonlyMap<string, TaskRun> | null
    worked: ReadonlyMap<string, TaskWorked> | null
    byTask: Readonly<Record<string, TaskSpent>>
  } | null = null

  constructor(wire: Wiring) {
    this.wire = wire
  }

  /** Today's spend and today's runtime, how full each plan's window is, and the page. */
  facts(): Partial<Frame> {
    const live = this.wire.live
    // Null until the journal has been read, and then there is no figure at
    // all rather than a nought: what was spent is unknown, not nothing.
    const spent = live?.spendToday() ?? null
    // An agent's row is its whole life, never the day's share of it: an agent
    // that ran across midnight said half on its row and all of it in its lane.
    const ever = live?.spendByTask() ?? null
    const ran = live?.runtimeToday() ?? null
    const keys = live?.apiKeySpend() ?? null
    return {
      spendView: this.page(),
      ...(keys ? { apiKeys: apiKeyRows(keys) } : {}),
      ...(spent
        ? {
            spend: {
              tokens: spent.total.tokens,
              usd: spent.total.usd,
              hasCost: spent.total.hasCost,
              priced: pricedOf(spent.total),
              // Every turn at list, including subscription work; billed money
              // above is only what keys actually cost.
              usdAtList: spent.total.usdAtList,
              listPrice: listPriceOf(spent.total),
              unpricedBill: spent.total.tokensUnpriced > spent.total.tokensOnPlan,
              byTask: this.byTask(ever),
              ...(ran ? { runtime: ran.total } : {}),
            },
          }
        : {}),
      plan: planStandings(this.wire.opts.client.planUsage(), this.wire.now()),
    }
  }

  /** Each agent's whole-life spend, latest run and real worked time beside it. */
  private byTask(ever: SpendReport['byTask'] | null): Readonly<Record<string, TaskSpent>> {
    const runs = this.wire.live?.runByTask() ?? null
    const worked = this.wire.live?.workedByTask() ?? null
    const kept = this.rows
    if (kept && kept.ever === ever && kept.runs === runs && kept.worked === worked) {
      return kept.byTask
    }
    const byTask: Record<string, TaskSpent> = { ...(ever ?? {}) }
    for (const [task, run] of runs ?? []) {
      byTask[task] = { ...noSpend(), ...byTask[task], run }
    }
    for (const [task, time] of worked ?? []) {
      byTask[task] = { ...noSpend(), ...byTask[task], worked: time }
    }
    this.rows = { ever, runs, worked, byTask }
    return byTask
  }

  /**
   * The Spend page, as it is being asked: over which range, split by what.
   *
   * Folded at most once a second, and again the moment anything it was folded
   * from changed. `spendFrom` and `runtimeFrom` are pure and both lists only
   * ever grow, so the same counts over the same range are the same answer —
   * the same reason `spendToday` is kept, one page further out.
   */
  private page(): Frame['spendView'] {
    const panel = this.wire.state.panel
    const live = this.wire.live
    // Not before the journal is read: a page of nothing would be a page of noughts.
    if (panel?.kind !== 'spend' || !live || live.spendToday() === null) return null
    const now = this.wire.now()
    const key = `${panel.window}|${panel.by}|${live.spending.size}|${live.runs.size}|${live.activity.size}`
    const folded = this.folded
    if (folded && folded.key === key && now - folded.at < REFOLD_MS) return folded.view
    const view = spendView(live.spending.events, {
      window: panel.window,
      by: panel.by,
      now,
      // The window's own moment, so an extension's page and this one mean the
      // same thing by "This window".
      openedAt: this.wire.openedAt,
      projects: projects(this.wire.state),
      runs: live.runs,
      activity: live.activity,
      plan: this.wire.opts.client.planUsage(),
      // What somebody says their models cost, over what Tade ships. Read off
      // the config each draw rather than kept: it is a handful of entries, and
      // a price held in a field is one that goes stale the moment it changes.
      prices: pricesFrom(this.wire.opts.config.prices),
      accounts: this.wire.opts.config.accounts,
      renamed: (name) => this.wire.opts.client.accountNow(name),
      apiKeys: live.apiKeySpend() ?? [],
      budgets: Object.fromEntries(
        Object.keys(this.wire.opts.config.projects).map((name) => [
          name,
          answersFor(this.wire.opts.config, name).budget,
        ]),
      ),
    })
    this.folded = { key, at: now, view }
    return view
  }

  actions(): Actions {
    return {
      spend: () => {
        this.wire.put({ ...this.wire.state, panel: spendPanel() })
        this.wire.draw()
      },
      // Move the strip's plan slot to the next subscription or API key that
      // has something to say. What the strip shows is the one thing kept here
      // rather than asked again each draw: the tightest account is whichever is
      // fullest now, and a person who went to look at another one did not ask
      // to be moved back the moment somebody else's window filled up.
      'plan-next': () => {
        const now = this.wire.now()
        const standings = planStandings(this.wire.opts.client.planUsage(), now)
        const keys = apiKeyRows(this.wire.live?.apiKeySpend() ?? [])
        this.wire.put({
          ...this.wire.state,
          planShown: nextPlanSlot(standings, keys, this.wire.state.planShown, now),
        })
        this.wire.draw()
      },
    }
  }
}
