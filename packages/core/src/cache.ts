import type { TadeEvent } from './events.ts'
import { modelIn } from './spend.ts'

// How well each task's prompt cache held (design §12.5, §9's "cache-read
// ratio by route"), as a fold over the `usage` rows a Tade Server's egress
// proxy writes — each carrying the hash of what it sent as its stable prefix
// (`prefix`: the model, the instructions and the tools). Nothing here holds a
// tally: the same rows give the same answer.
//
// Three things are worth saying about a task's cache, and they mean different
// things:
//
// - **How much was read from it**: the share of the prompt that was a cache
//   read. A long agent task should be almost all reads (Anthropic's own
//   example is 94 %); one that is not pays for its prompt again every turn.
// - **How often its prefix changed**: a call on a model whose prefix differs
//   from the one before it on that model. A harness's background calls on a
//   cheaper model, or a subagent, have prefixes of their own and are told
//   apart by the model; a change on the *same* model is instructions or tools
//   rewritten mid-task, which breaks the cache for everything after it.
// - **Misses**: a call whose prefix and model are those of a call shortly
//   before it, big enough to cache, that read nothing. The prefix was the same,
//   so the cache should have held — it is a gateway stripping `cache_control`,
//   a TTL shorter than the gap, or a provider that routed elsewhere.

/** How close behind an identical prefix a call must be for reading nothing to be a miss: the default cache life. */
export const CACHE_MISS_WITHIN_MS = 5 * 60_000

/** The smallest prompt a provider caches at all (Anthropic's floor for its larger models): below it, nothing is a miss. */
export const CACHE_LEAST_TOKENS = 1024

/** One call, as its `usage` row says it. */
export interface CacheCall {
  task: string | null
  model: string
  prefix: string | null
  at: number
  input: number
  cacheRead: number
  cacheWrite: number
}

/** A `usage` row read as a call, or null for one that is not a usage row or carries no counts. */
export function cacheCallOf(event: TadeEvent): CacheCall | null {
  if (event.type !== 'usage') return null
  const d = event.detail
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const at = Date.parse(event.ts)
  return {
    task: event.task,
    model: modelIn(event).name,
    prefix: typeof d.prefix === 'string' && d.prefix !== '' ? d.prefix : null,
    at: Number.isFinite(at) ? at : 0,
    input: n(d.input),
    cacheRead: n(d.cacheRead),
    cacheWrite: n(d.cacheWrite),
  }
}

const prompt = (c: CacheCall) => c.input + c.cacheRead + c.cacheWrite

/**
 * The earlier call `call` should have read the cache of, when it read none:
 * the same task, model and prefix, at most `within` before it. Null when it
 * is no miss — it read the cache, it was too small to cache, it carries no
 * prefix, or nothing like it came shortly before.
 */
export function cacheMissOf(
  earlier: readonly CacheCall[],
  call: CacheCall,
  within = CACHE_MISS_WITHIN_MS,
  /** Read only `earlier`'s first this many: a fold passes its whole list and where it has got to. */
  end = earlier.length,
): CacheCall | null {
  if (call.prefix === null || call.cacheRead > 0 || prompt(call) < CACHE_LEAST_TOKENS) return null
  for (let i = end - 1; i >= 0; i--) {
    const one = earlier[i]
    if (!one || one === call) continue
    if (one.at > call.at) continue
    if (call.at - one.at > within) return null
    if (one.task === call.task && one.model === call.model && one.prefix === call.prefix) return one
  }
  return null
}

export interface CacheReport {
  task: string
  calls: number
  /** Calls that carried a prefix: only these can be told changed or missed. */
  seen: number
  /** Prompt tokens, every kind. */
  prompt: number
  cacheRead: number
  cacheWrite: number
  /** `cacheRead / prompt`, or null for no prompt at all. */
  readShare: number | null
  /** Distinct prefixes per model, the model's name the key. */
  prefixes: Record<string, number>
  /** Calls whose prefix differed from the one before on the same model. */
  changed: number
  /** Calls that read nothing behind an identical prefix (`cacheMissOf`). */
  misses: number
}

/** Each task's cache, in the order the tasks first called. Rows with no task are left out. */
export function cacheFrom(events: readonly TadeEvent[]): CacheReport[] {
  const calls: CacheCall[] = []
  for (const event of events) {
    const call = cacheCallOf(event)
    if (call?.task) calls.push(call)
  }
  const by = new Map<
    string,
    { report: CacheReport; last: Map<string, string>; seen: Map<string, Set<string>> }
  >()
  for (const [i, call] of calls.entries()) {
    const task = call.task as string
    let one = by.get(task)
    if (!one) {
      one = {
        report: {
          task,
          calls: 0,
          seen: 0,
          prompt: 0,
          cacheRead: 0,
          cacheWrite: 0,
          readShare: null,
          prefixes: {},
          changed: 0,
          misses: 0,
        },
        last: new Map(),
        seen: new Map(),
      }
      by.set(task, one)
    }
    const r = one.report
    r.calls += 1
    r.prompt += prompt(call)
    r.cacheRead += call.cacheRead
    r.cacheWrite += call.cacheWrite
    if (call.prefix === null) continue
    r.seen += 1
    const before = one.last.get(call.model)
    if (before !== undefined && before !== call.prefix) r.changed += 1
    one.last.set(call.model, call.prefix)
    const distinct = one.seen.get(call.model) ?? new Set<string>()
    distinct.add(call.prefix)
    one.seen.set(call.model, distinct)
    r.prefixes[call.model] = distinct.size
    if (cacheMissOf(calls, call, CACHE_MISS_WITHIN_MS, i)) r.misses += 1
  }
  return [...by.values()].map(({ report }) => ({
    ...report,
    readShare: report.prompt > 0 ? report.cacheRead / report.prompt : null,
  }))
}

/** A task's cache in one line, for a person or a model: figures and marks, no advice. */
export function cacheSays(r: CacheReport): string {
  const share = r.readShare === null ? '—' : `${Math.round(r.readShare * 100)}% read from cache`
  const parts = [`${r.task}: ${r.calls} call${r.calls === 1 ? '' : 's'}, ${share}`]
  if (r.seen < r.calls) parts.push(`${r.calls - r.seen} with no prefix recorded`)
  if (r.changed) parts.push(`prefix changed ${r.changed}×`)
  if (r.misses) parts.push(`${r.misses} miss${r.misses === 1 ? '' : 'es'} behind the same prefix`)
  return parts.join(' · ')
}
