import {
  answersFor,
  pricesFrom,
  type QueueFacts,
  type Spend,
  spendFrom,
  type TadeEvent,
  type Workspace,
} from '@tade/core'
import { cleanText, type DeskIn } from '@tade/web'
import { desksIn } from '../away-desk.ts'
import { type ScheduleJournal, scheduleViews } from '../queue.ts'
import type { QueuedWithRoute } from '../queued-route.ts'
import type { Wiring } from './context.ts'
import { scheduleModel } from './schedule-size.ts'
import { threadOf } from './standing-said.ts'
import { documentIn, documentsHeld } from './web-documents.ts'
import { timerRev } from './web-plain-work.ts'

// What the window holds that the Desk's project screen and Queue draw, read on
// the beat. Held values, every one: the last look, the kept folds, the config.
//
// The one fold of its own is what each project cost over seven days, which no
// other surface keeps. Folded again at most once a minute, and only while new
// lines came: a busy machine writes usage all day, and a week of it is the
// longest list there is.

const HOUR = 3_600_000
const WEEK_MS = 7 * 24 * HOUR

/** How long a week's figure stands before it is folded again. */
export const WEEK_FOLD_MS = 60_000

/** What this reads of `Live`. */
export interface DeskRead extends ScheduleJournal {
  readonly queued?: readonly QueuedWithRoute[]
  queueFacts(): QueueFacts
  spendToday(): { byTask: Record<string, Spend>; byProject?: Record<string, Spend> } | null
  /** Every `usage` line the journal holds, merged, and how many there were. */
  spending?: { readonly size: number; readonly events: readonly TadeEvent[] }
}

interface Week {
  at: number
  size: number
  byProject: Record<string, Spend>
}

/** Each window's own week, gone with the window. */
const WEEKS = new WeakMap<Wiring, Week>()

/** Each project's facts, by name (`desksIn`). */
export function desksHeld(
  wire: Wiring,
  live: DeskRead,
  world: Workspace,
  known: () => readonly string[],
): ReadonlyMap<string, DeskIn> {
  const now = wire.now()
  let keys: readonly string[] | null = null
  const safe = (text: string) => {
    keys ??= known()
    return cleanText(text, keys).text
  }
  const facts = live.queueFacts()
  const client = wire.opts.client
  const schedules = client.schedules()
  const turned = new Map(schedules.map((one) => [one.id, one.turned]))
  const limits = new Map<string, number>()
  for (const name of Object.keys(wire.opts.config.projects)) {
    const most = answersFor(wire.opts.config, name).max_parallel
    if (most) limits.set(name, most)
  }
  return desksIn({
    projects: world.projects,
    limits,
    running: wire.opts.client.runs().map((run) => run.task as string),
    finished: facts.finished,
    today: live.spendToday()?.byProject ?? null,
    week: weekOf(wire, live, now),
    events: facts.events,
    documents: documentsHeld(facts.events),
    documentIn: (one) => {
      keys ??= known()
      return documentIn(wire.opts.home, one, keys)
    },
    queued:
      live.queued
        ?.filter((one) => one.planned)
        .map((one) => ({ ...one, planned: safe(one.planned ?? '') })) ?? [],
    clocks: scheduleViews(schedules, live, now, (one) => {
      const model = scheduleModel(client, one)
      return model === undefined ? undefined : safe(model)
    }).map((view) => {
      const one = turned.get(view.id)
      const timer = timerRev(view)
      // Where it last posted, so its Open goes there as the TUI's and a phone's do (`threadOf`).
      const schedule = schedules.find((each) => each.id === view.id)
      const thread = schedule === undefined ? {} : threadOf(schedule, view)
      return one === undefined
        ? { ...view, timer, ...thread }
        : { ...view, turned: one, timer, ...thread }
    }),
    now,
  })
}

/** What each project cost over seven days, or null before the journal's lists are read. */
function weekOf(wire: Wiring, live: DeskRead, now: number): Record<string, Spend> | null {
  const spending = live.spending
  // `spendToday` is null until the lists are read, and a fold of none is not nought.
  if (spending === undefined || live.spendToday() === null) return null
  const kept = WEEKS.get(wire)
  if (kept) {
    const old = now - kept.at
    // With no new line it is the same figure but for its oldest hour.
    if (old < (kept.size === spending.size ? HOUR : WEEK_FOLD_MS)) return kept.byProject
  }
  const { byProject } = spendFrom(spending.events, {
    since: now - WEEK_MS,
    prices: pricesFrom(wire.opts.config.prices),
    accounts: wire.opts.config.accounts,
  })
  WEEKS.set(wire, { at: now, size: spending.size, byProject })
  return byProject
}
