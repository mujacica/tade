// Helpers with no production caller, kept here so their tests do not pay for
// them in the Away view's first-visit payload.

import { clockOf, duration } from '../src/assets/figures.js'
import { ARRIVAL_MS } from '../src/assets/inbox-attention.js'
import type { Row } from '../src/assets/next/folds.js'
import type { Place } from '../src/assets/next/place.js'
import { inFilter } from '../src/assets/next/place.js'
import type { Agents, Queues } from '../src/assets/next/work.js'
import { agentsSaid, hostsOf, queueView } from '../src/assets/next/work.js'
import type { Store } from '../src/assets/store.js'

type Item = { key: string; title: string }

const parts = (list: readonly string[]): string => list.filter((one) => one !== '').join(', ')

/** The Queue screen: every project's queue that has anything in it, or is paused. */
export function queuesOf(store: Store, rows: readonly Row[], place: Place, now: number): Queues {
  const views = hostsOf(store, place)
    .map((host) => queueView(host, rows, now))
    .filter((view) => view.items.length + view.aside.length > 0 || view.paused !== null)
  const of = (pick: 'items' | 'aside') => views.reduce((sum, view) => sum + view[pick].length, 0)
  return {
    views,
    queued: of('items'),
    aside: of('aside'),
    // The sum of what each queue under it says, so the two always agree.
    agents: views.reduce(
      (sum, { agents }) => ({
        work: sum.work + agents.work,
        wait: sum.wait + agents.wait,
        idle: sum.idle + agents.idle,
      }),
      { work: 0, wait: 0, idle: 0 },
    ),
  }
}

const some = (n: number, word: string) => (n === 0 ? '' : `${n} ${word}`)

/** The Queue screen's counts, in words. */
export const countsSaid = (all: { queued: number; aside: number; agents: Agents }): string =>
  parts([
    all.queued === 0 ? 'nothing queued' : `${all.queued} queued`,
    some(all.aside, 'held or parked'),
    agentsSaid(all.agents),
  ])

/** Sign-ins with their names told apart: one name twice is numbered. */
export function namedApart<T extends { key: string; name: string }>(
  limits: readonly T[],
): Array<T & { name: string }> {
  const count = new Map<string, number>()
  for (const one of limits) count.set(one.name, (count.get(one.name) ?? 0) + 1)
  const nth = new Map<string, number>()
  return limits.map((one) => {
    if ((count.get(one.name) ?? 0) < 2) return one
    const n = (nth.get(one.name) ?? 0) + 1
    nth.set(one.name, n)
    return { ...one, name: `${one.name} (#${n})` }
  })
}

/**
 * What changed since the last look: the keys that arrived. Nothing on the
 * first look — arriving at the page is not something arriving in the Inbox —
 * and nothing for a key that went and came back within one look.
 */
export function arrivals(was: readonly Item[] | null, now: readonly Item[]): Item[] {
  if (was === null) return []
  const before = new Set(was.map((one) => one.key))
  return now.filter((one) => !before.has(one.key))
}

export const PULSE_MS = ARRIVAL_MS

/** How many rows of a group there are, in the filter or anywhere. */
export function countOf(rows: readonly Row[], group: string, place: Place | null = null): number {
  return rows.filter(
    (row) => row.group === group && (place === null || inFilter(place, row as { project: string })),
  ).length
}

/**
 * The age of a moment, and **the moment it is an age at**.
 *
 * `asOf` is the clock to count against: the device's own while the stream is
 * live, and **the server's last word when it is not**. So an unreachable page
 * draws `8m at 11:04` and keeps drawing it, instead of counting a dead
 * snapshot up towards an hour.
 *
 * Null in, null out: a task that has never moved has no age, and `0s` would be
 * a claim that it moved just now.
 */
export function ageSaid(
  at: string | null | undefined,
  asOf: number,
  frozen = false,
): string | null {
  if (at === null || at === undefined || at === '') return null
  const was = Date.parse(at)
  if (Number.isNaN(was)) return null
  const said = duration(Math.max(0, asOf - was))
  return frozen ? `${said} at ${clockOf(new Date(asOf).toISOString())}` : said
}
