import { type CacheReport, cacheFrom, cacheSays } from '@tade/core/cache'
import { estimateFrom, estimateSays, taskCostsFrom } from '@tade/core/estimate'
import type { TadeEvent } from '@tade/core/events'
import { type CapReplay, capReplaySays, GIVE_UP, giveUpReplay } from '@tade/core/give-up'
import type { TaskKind } from '@tade/core/model'

// What a server's work is costing and whether its rails are right (design
// §12.5, §12.6, §12.4), as `tade server cost` says it: each read off the
// journal by a fold, nothing kept.
//
// - **The cache**: the tasks whose prompt cache held worst — a share read
//   from it far under the 94 % an agent task should reach, a prefix that
//   changed mid-task, calls that missed behind the same prefix.
// - **The give-up caps**: every finished task read against them, so a cap
//   that would stop work that landed shows as a number before it stops one.
// - **The estimates**: what a new task of each kind in each project would be
//   told before it starts.

/** The journal lines the report reads. */
export const COST_TYPES = ['usage', 'task_created', 'task_done', 'review_settled'] as const

/** How many tasks' caches it lists: the worst, by share read. */
export const CACHE_SHOWN = 15

export interface CostReport {
  cache: CacheReport[]
  caps: CapReplay
  estimates: { project: string; kind: TaskKind; says: string }[]
}

export function costReport(events: readonly TadeEvent[]): CostReport {
  const cache = cacheFrom(events)
    .filter((r) => r.calls > 1)
    .sort(
      (a, b) =>
        b.misses - a.misses || b.changed - a.changed || (a.readShare ?? 1) - (b.readShare ?? 1),
    )
    .slice(0, CACHE_SHOWN)
  const costs = taskCostsFrom(events)
  const seen = new Map<string, { project: string; kind: TaskKind }>()
  for (const c of costs) seen.set(`${c.project}\0${c.kind}`, { project: c.project, kind: c.kind })
  const estimates = [...seen.values()]
    .sort((a, b) => a.project.localeCompare(b.project) || a.kind.localeCompare(b.kind))
    .map((want) => ({ ...want, says: estimateSays(estimateFrom(costs, want)) }))
  return { cache, caps: giveUpReplay(events, GIVE_UP), estimates }
}

/** The report in lines, for a person. */
export function costSays(r: CostReport): string[] {
  return [
    'The prompt cache, the tasks that held it worst:',
    ...(r.cache.length
      ? r.cache.map((one) => `  ${cacheSays(one)}`)
      : ['  no task has made two model calls yet']),
    '',
    'The give-up caps, against the tasks that finished:',
    ...capReplaySays(r.caps)
      .split('\n')
      .map((line) => `  ${line}`),
    '',
    'What a new task would be told before it starts:',
    ...(r.estimates.length
      ? r.estimates.map((one) => `  ${one.project}, ${one.kind}: ${one.says}`)
      : ['  no task has finished yet']),
  ]
}
