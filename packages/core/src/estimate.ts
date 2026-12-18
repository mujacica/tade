import type { TadeEvent } from './events.ts'
import { TASK_KINDS, type TaskKind } from './model.ts'
import { spendFrom } from './spend.ts'

// What a task will likely cost and take, said before it starts (design §12.4,
// §14.1: "an estimate before start; no credits, no units"). A fold over what
// earlier tasks of the same kind came to — in this project where there are
// enough of them, across every project where there are not, and the design's
// typical range where nothing has finished yet, which says so.
//
// It is a range and never a promise: the middle half of what the tasks it was
// read from cost (the 25th to the 75th percentile), so one runaway or one
// task that did nothing moves it little. **Money keeps its kinds**: what was
// billed and what a plan's turns would have cost at list are two ranges, each
// over its own tasks, and never added (`change-the-spend`) — on a
// subscription the second is the only one there is.

/** What one finished task came to. */
export interface TaskCost {
  task: string
  project: string
  kind: TaskKind
  /** Billed money: priced, estimated or listed. */
  usd: number
  /** What its plan's turns would have cost at list; nobody's bill. */
  onPlanUsd: number
  /** From `task_created` to `task_done`. */
  ms: number
  /** When it finished, ms: the newest are read first. */
  done: number
}

/**
 * Every finished task's cost, from `task_created`, `task_done` and `usage`
 * lines. A replay's entrant, in a journal from before replays were removed
 * (`RETIRED_TYPES`), is left out — it never landed by design — and so is a
 * task whose making the lines do not reach, since its kind is not known.
 */
export function taskCostsFrom(events: readonly TadeEvent[]): TaskCost[] {
  const made = new Map<string, { at: number; kind: TaskKind }>()
  const done = new Map<string, number>()
  const usage = new Map<string, TadeEvent[]>()
  for (const event of events) {
    if (!event.task) continue
    if (event.type === 'task_created') {
      if (typeof event.detail.replay === 'string') continue
      const kind = event.detail.kind
      made.set(event.task, {
        at: Date.parse(event.ts),
        kind: (TASK_KINDS as readonly unknown[]).includes(kind) ? (kind as TaskKind) : 'change',
      })
    } else if (event.type === 'task_done') {
      if (!done.has(event.task)) done.set(event.task, Date.parse(event.ts))
    } else if (event.type === 'usage') {
      usage.set(event.task, [...(usage.get(event.task) ?? []), event])
    }
  }
  const out: TaskCost[] = []
  for (const [task, at] of done) {
    const one = made.get(task)
    if (!one || !Number.isFinite(at) || !Number.isFinite(one.at)) continue
    const spend = spendFrom(usage.get(task) ?? []).total
    out.push({
      task,
      project: task.split('/')[0] ?? '',
      kind: one.kind,
      usd: spend.usd,
      onPlanUsd: spend.usdOnPlan,
      ms: Math.max(0, at - one.at),
      done: at,
    })
  }
  return out.sort((a, b) => b.done - a.done)
}

/** How many earlier tasks an estimate needs before it is read from them rather than from the design. */
export const ESTIMATE_LEAST = 3

/** How many of the newest it reads: what tasks cost drifts as models and prompts change. */
export const ESTIMATE_MOST = 20

/**
 * The design's typical range per kind (§5.1), for when nothing has finished:
 * a change ~$1–3, research ~$0.20–1.50, an answer under a cent to a few cents.
 */
export const TYPICAL_USD: Readonly<Record<TaskKind, { low: number; high: number }>> = {
  change: { low: 1, high: 3 },
  operate: { low: 0, high: 0 },
  answer: { low: 0.005, high: 0.075 },
  research: { low: 0.2, high: 1.5 },
  investigate: { low: 0.2, high: 1.5 },
}

/** A task's size, by what its range reaches: what the plan message says and the wall-clock cap reads. */
export type Size = 'S' | 'M' | 'L'

/** Up to this much at the top of the range is small, up to `MEDIUM_USD` medium, and anything past it large. */
export const SMALL_USD = 1.5
export const MEDIUM_USD = 4

export interface Range {
  low: number
  high: number
}

export interface Estimate {
  project: string
  kind: TaskKind
  /** Where the range was read from. */
  basis: 'project' | 'kind' | 'typical'
  /** How many finished tasks it was read from; 0 for the design's range. */
  from: number
  /** Billed money, over the tasks that billed any; null where none did. */
  usd: Range | null
  /** A plan's list-price figure, over the tasks that ran on one; null where none did. */
  onPlanUsd: Range | null
  /** How long they took, minutes; null for the design's range. */
  minutes: Range | null
  size: Size
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  const at = (sorted.length - 1) * q
  const lo = Math.floor(at)
  const hi = Math.ceil(at)
  return (sorted[lo] ?? 0) + ((sorted[hi] ?? 0) - (sorted[lo] ?? 0)) * (at - lo)
}

function middle(values: readonly number[]): Range | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return { low: quantile(sorted, 0.25), high: quantile(sorted, 0.75) }
}

export function sizeOfUsd(high: number): Size {
  return high <= SMALL_USD ? 'S' : high <= MEDIUM_USD ? 'M' : 'L'
}

/** What a task of `kind` in `project` will likely cost and take, read from `costs` (newest first). */
export function estimateFrom(
  costs: readonly TaskCost[],
  want: { project: string; kind: TaskKind },
): Estimate {
  const ofKind = costs.filter((c) => c.kind === want.kind)
  const here = ofKind.filter((c) => c.project === want.project)
  const [basis, read] =
    here.length >= ESTIMATE_LEAST
      ? (['project', here] as const)
      : ofKind.length >= ESTIMATE_LEAST
        ? (['kind', ofKind] as const)
        : (['typical', []] as const)
  if (basis === 'typical') {
    const usd = TYPICAL_USD[want.kind]
    return {
      ...want,
      basis,
      from: 0,
      usd,
      onPlanUsd: null,
      minutes: null,
      size: sizeOfUsd(usd.high),
    }
  }
  const newest = read.slice(0, ESTIMATE_MOST)
  const usd = middle(newest.filter((c) => c.usd > 0).map((c) => c.usd))
  const onPlanUsd = middle(newest.filter((c) => c.onPlanUsd > 0).map((c) => c.onPlanUsd))
  const minutes = middle(newest.map((c) => c.ms / 60_000))
  return {
    ...want,
    basis,
    from: newest.length,
    usd,
    onPlanUsd,
    minutes,
    size: sizeOfUsd(Math.max(usd?.high ?? 0, onPlanUsd?.high ?? 0)),
  }
}

const dollars = (n: number) => (n < 0.1 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`)
const range = (r: Range) => `${dollars(r.low)}–${dollars(r.high)}`
function mins(r: Range): string {
  const [low, high, unit] =
    r.high < 90
      ? [`${Math.max(1, Math.round(r.low))}`, `${Math.max(1, Math.round(r.high))}`, 'min']
      : [(r.low / 60).toFixed(1), (r.high / 60).toFixed(1), 'h']
  return low === high ? `${high} ${unit}` : `${low}–${high} ${unit}`
}

/** An estimate in a line: the size, each range with its own word, and what it was read from. */
export function estimateSays(e: Estimate): string {
  const money = [
    ...(e.usd ? [`est. ${range(e.usd)}`] : []),
    ...(e.onPlanUsd ? [`${range(e.onPlanUsd)} at list on a plan`] : []),
  ]
  const parts = [
    e.size,
    money.length ? money.join(', or ') : 'cost —',
    ...(e.minutes ? [mins(e.minutes)] : []),
  ]
  const from =
    e.basis === 'typical'
      ? `no ${e.kind} task has finished yet: the typical range`
      : `from the last ${e.from} ${e.kind} task${e.from === 1 ? '' : 's'}${e.basis === 'project' ? ` in ${e.project}` : ' across projects'}`
  return `${parts.join(' · ')} (${from})`
}
