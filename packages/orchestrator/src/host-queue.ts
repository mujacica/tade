import { DONE_RULES, type DoneRule, TASK_SIZES, type TaskSize, When } from '@tade/core'
import type { ToolHostOptions } from './tool-host.ts'

// The `ToolHost` methods behind `tade_schedule` and `tade_proposal_decide`
// (`tools-queue.ts`): work on a clock, and what is decided about the work a
// schedule or a watch made and put to the orchestrator rather than starting.
//
// Its own file because `tool-host.ts` is at its budget. Both are answered by
// the window's queue, which is where a schedule is set and a decision is
// carried out (`wire/schedules.ts`, `wire/proposals.ts`); what is here is
// reading what the model sent carefully, and saying what is malformed.

type Handler = (params: Record<string, unknown>) => Promise<string>
type Queue = NonNullable<ToolHostOptions['queue']>

export function scheduleMethods(queue: () => Queue): Record<string, Handler> {
  return {
    'queue/schedule': async (p) => {
      // A watch looks as often as it says it should unless told otherwise: an
      // empty rule is no rule, not one that can never be kept.
      const unsaid =
        p.when === undefined ||
        p.when === null ||
        (typeof p.when === 'object' && Object.keys(p.when).length === 0)
      const when = unsaid ? null : When.safeParse(p.when)
      if (when && !when.success) {
        throw new Error(
          `when is not a rule: ${when.error.issues.map((issue) => issue.message).join('; ')}`,
        )
      }
      const text = (value: unknown) => (typeof value === 'string' ? value : '')
      const missed = p.missed === 'skip' ? 'skip' : p.missed === 'once' ? 'once' : undefined
      const found = p.found === 'ask' ? 'ask' : p.found === 'agent' ? 'agent' : undefined
      const decides = p.decides === 'itself' || p.decides === 'orchestrator' ? p.decides : null
      if (p.input !== undefined && (typeof p.input !== 'object' || p.input === null)) {
        throw new Error('input is what the watch is turned on with: an object')
      }
      const posts = postsOf(p.posts)
      return queue().schedule({
        name: text(p.name),
        project: text(p.project),
        said: text(p.said),
        ...(when?.success ? { when: when.data } : {}),
        ...(p.agent !== undefined ? { agent: text(p.agent) } : {}),
        ...(p.ask !== undefined ? { ask: text(p.ask) } : {}),
        ...(p.watch !== undefined ? { watch: text(p.watch) } : {}),
        ...(p.input !== undefined ? { input: p.input as Record<string, unknown> } : {}),
        ...(found ? { found } : {}),
        ...(typeof p.most === 'number' ? { most: p.most } : {}),
        ...(decides ? { decides } : {}),
        ...(p.size ? { size: taskSizeOf(p.size) } : {}),
        ...(p.done ? { done: doneRuleOf(p.done) } : {}),
        ...(missed ? { missed } : {}),
        ...(posts ? { posts } : {}),
        ...(typeof p.loud === 'boolean' ? { loud: p.loud } : {}),
      })
    },
    // Carried out in the window, through the queue's own doors (`proposals.ts`).
    'queue/decide': async (p) =>
      queue().decide({
        task: String(p.task ?? ''),
        decision: String(p.decision ?? ''),
        because: String(p.because ?? ''),
        ...(typeof p.on === 'string' ? { on: p.on } : {}),
        ...(typeof p.message === 'string' ? { message: p.message } : {}),
        ...(p.size === undefined ? {} : { size: taskSizeOf(p.size) }),
        ...(typeof p.said === 'string' ? { said: p.said } : {}),
      }),
    // One agent's leftovers, decided in one call (`wire/leftovers.ts`).
    'queue/leftovers': async (p) => {
      const decide = queue().leftovers
      if (!decide)
        throw new Error('this Tade cannot decide leftovers: nothing here holds the queue')
      return decide({
        task: String(p.task ?? ''),
        ...(p.start === undefined ? {} : { start: entriesOf(p.start, 'start') }),
        ...(p.fold === undefined
          ? {}
          : {
              fold: entriesOf(p.fold, 'fold').map((one, at) => {
                const raw = (p.fold as Record<string, unknown>[])[at] ?? {}
                if (typeof raw.into !== 'string' || !raw.into.trim()) {
                  throw new Error('each fold needs into: the task whose agent reads them')
                }
                return {
                  items: one.items,
                  into: raw.into.trim(),
                  ...(typeof raw.message === 'string' ? { message: raw.message } : {}),
                }
              }),
            }),
        because: String(p.because ?? ''),
        ...(typeof p.said === 'string' ? { said: p.said } : {}),
      })
    },
  }
}

/** A list of `{ items, size? }` as the model sent it, or what is wrong with it. */
function entriesOf(value: unknown, what: string): { items: number[]; size?: TaskSize }[] {
  if (!Array.isArray(value)) throw new Error(`${what} is a list of entries, each with items`)
  return value.map((raw) => {
    const one = (raw ?? {}) as Record<string, unknown>
    const items = Array.isArray(one.items) ? one.items : []
    if (items.length === 0 || !items.every((n) => Number.isInteger(n))) {
      throw new Error(`each ${what} needs items: the item numbers, as the list numbers them`)
    }
    return {
      items: items as number[],
      ...(one.size === undefined ? {} : { size: taskSizeOf(one.size) }),
    }
  })
}

/**
 * Where a schedule posts, as asked: a place and a thread, each a string where
 * given, or null where it says nothing. What each must be is the window's to
 * check (`SchedulePosts`), against the places there are.
 */
export function postsOf(value: unknown): { place?: string; thread?: string } | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error('posts is where its runs land: { place, thread }')
  const { place, thread, ...rest } = value as Record<string, unknown>
  const extra = Object.keys(rest)
  if (extra.length > 0) throw new Error(`posts takes place and thread, not ${extra.join(', ')}`)
  for (const [name, one] of [
    ['place', place],
    ['thread', thread],
  ] as const) {
    if (one !== undefined && typeof one !== 'string') throw new Error(`posts.${name} is a string`)
  }
  const out = {
    ...(typeof place === 'string' && place.trim() ? { place: place.trim() } : {}),
    ...(typeof thread === 'string' && thread.trim() ? { thread: thread.trim() } : {}),
  }
  return Object.keys(out).length > 0 ? out : null
}

/** A rule for finishing, as asked: one there is, or the reason it is not. */
export function doneRuleOf(value: unknown): DoneRule {
  const rule = DONE_RULES.find((one) => one === String(value).trim().toLowerCase())
  if (!rule) throw new Error(`${String(value)} is not a way to finish: ${DONE_RULES.join(', ')}`)
  return rule
}

/** A task size, as asked: one there is, or the reason it is not. */
export function taskSizeOf(value: unknown): TaskSize {
  const size = TASK_SIZES.find((one) => one === String(value).trim().toLowerCase())
  if (!size) throw new Error(`${String(value)} is not a task size: ${TASK_SIZES.join(', ')}`)
  return size
}
