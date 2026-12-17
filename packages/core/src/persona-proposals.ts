import type { TadeEvent } from './events.ts'

// Personas the orchestrator proposes from how past tasks ran, and what became
// of each: a fold over the journal, like every other proposal.
//
// The loop, and why it never waits on the person:
//
// 1. **The record.** `personaRecord` counts, per persona a task was made with
//    (`task_created`'s `persona`), how its tasks went: how many there were,
//    how many finished, how many had their prompt retold after they were made
//    (`queue_changed` `retell`) and how many left something behind
//    (`leftovers_reported`). A retold brief is the clearest evidence the brief
//    was wrong the first time — 568 retells in the thirty days to 16 Dec 2026.
//    Counted, never judged.
// 2. **The proposal.** Where a persona's record says its briefs keep being
//    rewritten (`personasWorthAnother`), the orchestrator is told so with the
//    record beside it, and may write a better one with `tade_persona_propose`:
//    the persona's words, checked by `parsePersona` like any other (it may say
//    what an agent is told, never what it is allowed), into
//    `<TADE_HOME>/personas/proposed/`, and `persona_proposed` in the journal.
// 3. **The decision.** A proposed persona is an item in the Inbox, with Tade
//    (`waitingItems`): the orchestrator decides it — `tade_persona_decide`,
//    use it or leave it, with a sentence why — and `persona_decided` is the
//    trace of who decided and why (`answeredFrom`). Nothing waits on the person
//    unless the orchestrator passes the decision on with `tade_ask`, the same
//    way it passes on any proposal it cannot decide.
//
// A persona used is moved to `active/`, where it is read in place of Tade's
// own of the same name for tasks made from then on; tasks already made keep
// the words they were made with (`TaskFile.persona`), so nothing a decision
// does reaches work in flight.
//
// Pure: lines in, standings and counts out.

/** A persona somebody proposed, and where it stands. */
export interface PersonaProposalStanding {
  name: string
  title: string
  /** Why it was proposed, in the proposer's words. */
  why: string
  /** Whether it takes the place of a persona of the same name. */
  replaces: boolean
  at: number
  by: string
  /** What was decided, or null while it waits. */
  settled: string | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * Every persona proposed and what was decided, by name: proposing one again
 * after a decision is a new proposal, and the latest is the one that stands.
 */
export function personaProposalsIn(events: readonly TadeEvent[]): PersonaProposalStanding[] {
  const byName = new Map<string, PersonaProposalStanding>()
  for (const event of events) {
    const name = text(event.detail?.name)
    if (!name) continue
    if (event.type === 'persona_proposed') {
      byName.set(name, {
        name,
        title: text(event.detail.title) || name,
        why: text(event.detail.why),
        replaces: event.detail.replaces === true,
        at: Date.parse(event.ts) || 0,
        by: text(event.detail.by) || 'orchestrator',
        settled: null,
      })
    } else if (event.type === 'persona_decided') {
      const was = byName.get(name)
      if (!was || was.settled !== null) continue
      const decision = text(event.detail.decision)
      const because = text(event.detail.because)
      was.settled = `${decision || 'decided'}${because ? `: ${because}` : ''}`
    }
  }
  return [...byName.values()]
}

/** How one persona's tasks went. */
export interface PersonaCount {
  tasks: number
  done: number
  /** Tasks whose prompt was rewritten after they were made. */
  retold: number
  /** Tasks that reported something they found and did not fix. */
  leftovers: number
}

/**
 * How the tasks made with each persona went, from `since` on (ms). Tasks made
 * with none are counted under `''`, so a persona's figures can be read beside
 * what the same work did without one.
 */
export function personaRecord(events: readonly TadeEvent[], since = 0): Map<string, PersonaCount> {
  const personaOf = new Map<string, string>()
  const record = new Map<string, PersonaCount>()
  const count = (task: string | null, field: keyof PersonaCount) => {
    if (!task || !personaOf.has(task)) return
    const name = personaOf.get(task) ?? ''
    const one = record.get(name) ?? { tasks: 0, done: 0, retold: 0, leftovers: 0 }
    one[field]++
    record.set(name, one)
  }
  const retold = new Set<string>()
  const leftOver = new Set<string>()
  for (const event of events) {
    if (event.type === 'task_created' && event.task) {
      if ((Date.parse(event.ts) || 0) < since) continue
      personaOf.set(event.task, text(event.detail?.persona))
      count(event.task, 'tasks')
    } else if (event.type === 'task_done') {
      count(event.task, 'done')
    } else if (
      event.type === 'queue_changed' &&
      event.detail?.change === 'retell' &&
      event.task &&
      !retold.has(event.task)
    ) {
      retold.add(event.task)
      count(event.task, 'retold')
    } else if (event.type === 'leftovers_reported' && event.task && !leftOver.has(event.task)) {
      leftOver.add(event.task)
      count(event.task, 'leftovers')
    }
  }
  return record
}

/** How many tasks a persona needs before its record says anything. */
export const PERSONA_RECORD_LEAST = 20
/** The share of its tasks retold above which a persona's briefs are worth another look. */
export const PERSONA_RETOLD_SHARE = 0.15

/**
 * The personas whose record says their briefs keep being rewritten, with the
 * sentence the orchestrator is told: counts, never a judgement, and only past
 * `PERSONA_RECORD_LEAST` tasks — a share of five is noise. One already
 * proposed and not decided is left alone: it is waiting already.
 */
export function personasWorthAnother(
  record: ReadonlyMap<string, PersonaCount>,
  waiting: readonly PersonaProposalStanding[],
): { name: string; said: string }[] {
  const open = new Set(waiting.filter((one) => one.settled === null).map((one) => one.name))
  const out: { name: string; said: string }[] = []
  for (const [name, count] of record) {
    if (!name || open.has(name) || count.tasks < PERSONA_RECORD_LEAST) continue
    if (count.retold / count.tasks < PERSONA_RETOLD_SHARE) continue
    out.push({
      name,
      said: `${name}: ${count.retold} of its ${count.tasks} tasks had their prompt retold after they were made, ${count.done} finished, ${count.leftovers} left something behind`,
    })
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1))
}
