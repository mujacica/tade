import type { EventType, TadeEvent } from './events.ts'

// A boxed agent whose model calls are refused for want of a credential —
// a key its route has not got on its node, a subscription nobody signed in
// to, one that could not be made current — can do nothing at all, and looks
// exactly like one thinking: its lane runs and its steers are accepted. On
// ipax, 12 Dec 2026, five did for two hours and nobody was told.
//
// So it is a fact about the task, read out of the journal like every other:
// the node's proxy writes `egress_refused` with the refusal's words (`says`)
// and what would mend it (`fix`), and so does a node that would not launch an
// agent that could only fail. It stands until something says otherwise.

/** The refusals that are a credential wanted, rather than anything a box asked for (`@tade/egress`). */
const WANTED: readonly string[] = ['no credential', 'subscription unusable']

/**
 * What ends a task's refusal: a call that went through (`usage` on its node,
 * `egress_mended` copied to its server), an agent launched again — which a
 * node only does once its route has a credential — its box stopped, or the
 * task finished.
 */
const ENDS: readonly EventType[] = [
  'usage',
  'egress_mended',
  'box_started',
  'box_reopened',
  'box_stopped',
  'task_done',
]

/** Every kind of line that ends a refusal, which a reader needs only the latest of per task. */
export const REFUSAL_ENDS: readonly EventType[] = ENDS

/** A credential refusal's words: what it said, what would mend it, and whether it was said before. */
export interface Refusal {
  says: string
  fix: string | null
  /** Said already for this task, since nothing went through: news once, not once per retry. */
  again: boolean
}

/** The credential refusal a line is, or null for any other line — a refused tunnel or push included. */
export function refusalOf(event: TadeEvent): Refusal | null {
  if (event.type !== 'egress_refused') return null
  if (!WANTED.includes(String(event.detail.why))) return null
  const says =
    typeof event.detail.says === 'string' && event.detail.says.trim() !== ''
      ? event.detail.says.trim()
      : `its way out had no credential for ${String(event.detail.what ?? 'its route')}`
  return {
    says,
    fix: typeof event.detail.fix === 'string' && event.detail.fix.trim() ? event.detail.fix : null,
    again: event.detail.again === true || typeof event.detail.times === 'number',
  }
}

/** What a task reads while its model calls are refused, as its state's reason. */
export function refusedReason(refusal: Refusal): string {
  return `model calls refused: ${refusal.says}`
}

/**
 * Every task whose model calls are refused now, and why, from lines in any
 * order: a node's lines and its server's are two journals, so the latest of
 * each kind is found by time, never by position. A refusal stands until a
 * later end (`ENDS`).
 */
export function refusedFrom(events: readonly TadeEvent[]): Map<string, Refusal> {
  const refused = new Map<string, { at: number; refusal: Refusal }>()
  const ended = new Map<string, number>()
  for (const event of events) {
    if (!event.task) continue
    const at = Date.parse(event.ts)
    if (Number.isNaN(at)) continue
    const refusal = refusalOf(event)
    if (refusal) {
      const was = refused.get(event.task)
      if (!was || at >= was.at) refused.set(event.task, { at, refusal })
    } else if (ENDS.includes(event.type)) {
      ended.set(event.task, Math.max(at, ended.get(event.task) ?? at))
    }
  }
  const out = new Map<string, Refusal>()
  for (const [task, { at, refusal }] of refused) {
    const end = ended.get(task)
    if (end === undefined || end < at) out.set(task, refusal)
  }
  return out
}
