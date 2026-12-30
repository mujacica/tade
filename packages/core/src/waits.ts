import type { TadeEvent } from './events.ts'
import { GATE_READS, type Gated, type GateStanding, gateHolds, gateStep } from './gate.ts'
import type { AgentSignal } from './model.ts'

// An agent that waits instead of polling (`tade_wait`).
//
// An agent waiting on CI used to look again and again, each look reading its
// whole context over: money and plan window spent on "still running". So it
// says what it waits for — its CI going red or green, something on its
// review, another task finishing, a time — ends its turn, and is woken with
// what happened. What wakes it is what the watches and the checks already
// write: a check run recorded on its work (`check_ran`), a watch handing a
// finding back to its task (`watch_found` with `told`, which already said it
// to the agent), its review merged or closed (`review_settled`), CI on its
// commit finishing on its forge (`ci_settled`, which `review.ci-waits` writes
// for a task with a ci wait and nothing else does), the other task's
// `task_done`. And a deadline, never more than a day, so a wait whose
// thing never comes still ends.
//
// **Unattended turns are capped** (`agents.unattended_turns`): each wake is a
// turn nobody asked for, and a loop of them — wait, wake, wait — could run all
// night. Past the cap the wake is not said to the agent; it is put to the
// person in the Inbox, and a person's answer starts the count again.
//
// Pure: lines in, wakes out, `now` handed in. The window acts
// (`app/src/wire/waits.ts`); the tool writes the wait (`workbench/src/wait.ts`).

/** What an agent may wait for. */
export const WAIT_KINDS = ['ci', 'review', 'task', 'time'] as const
export type WaitKind = (typeof WAIT_KINDS)[number]

/** The longest any wait may be: a day. */
export const WAIT_MOST_MINUTES = 24 * 60

/** A wait's deadline where the agent named none: CI is minutes, a person or another task is longer. */
export const WAIT_DEFAULT_MINUTES: Readonly<Record<Exclude<WaitKind, 'time'>, number>> = {
  ci: 60,
  review: WAIT_MOST_MINUTES,
  task: WAIT_MOST_MINUTES,
}

/** How many wakes in a row with nobody in between, where the config says nothing. */
export const UNATTENDED_TURNS_DEFAULT = 8

/** What the setting says. */
export const UNATTENDED_TURNS_MEANS =
  'how many times in a row an agent that waits (tade_wait) is woken by itself with nobody in between; past it the wake goes to your Inbox and the agent waits for you'

/**
 * How long after the newest check run of a set the set is taken as finished:
 * one run of the checks is a line per check, and waking on the first would
 * wake the agent to half an answer.
 */
export const WAKE_SETTLE_MS = 15_000

/** The lines the fold reads. */
export const WAIT_READS = [
  // `task_done` and `task_removed` among them.
  ...GATE_READS,
  'agent_waiting',
  'agent_woken',
  'check_ran',
  'watch_found',
  'review_settled',
  'ci_settled',
  'person_answered',
  'question_answered',
  'document_triaged',
] as const

/** One wait, as `agent_waiting` wrote it. */
export interface AgentWait {
  id: string
  task: string
  kind: WaitKind
  /** The task it waits on, for `task`. */
  on: string | null
  /** The branch whose CI it waits for, for `ci`, where it said which. */
  branch: string | null
  /** What it waits for, in the agent's words. */
  what: string
  at: number
  until: number
}

/** One task's agent, as far as waiting goes. */
export interface AgentWaiting {
  wait: AgentWait | null
  /** Check runs recorded on its work since it began waiting. */
  checks: { last: number; failed: string[]; passed: string[] } | null
  /** A watch handed it something since it began waiting, and told it already. */
  found: string | null
  /** Its review was merged or closed since it began waiting. */
  settled: string | null
  /** What its forge said CI on its commit came to, for this wait (`ci_settled`). */
  ci: string | null
  /** Wakes in a row with nobody in between. */
  unattended: number
}

/** The fold: each task's waiting, and when each task last finished. */
export interface AgentWaits {
  tasks: Map<string, AgentWaiting>
  finished: Map<string, number>
  /** Where each finished task stands with a gate (`gate.ts`): a wait on one held is not woken. */
  gates: Map<string, GateStanding>
  /** Which projects' finished tasks wait on a gate's word, where the reader knows. */
  gated?: Gated
}

export const noAgentWaits = (gated?: Gated): AgentWaits => ({
  tasks: new Map(),
  finished: new Map(),
  gates: new Map(),
  ...(gated ? { gated } : {}),
})

/** A wait that is due, and why. */
export interface AgentWake {
  wait: AgentWait
  /** What woke it: the checks, a watch, the review, the task, the time it asked for, or its deadline. */
  by: 'checks' | 'ci' | 'watch' | 'review' | 'task' | 'time' | 'deadline'
  /** What happened, in a sentence. */
  says: string
  /** Already said to the agent by whatever found it: only written down. */
  told: boolean
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const isKind = (value: unknown): value is WaitKind =>
  typeof value === 'string' && (WAIT_KINDS as readonly string[]).includes(value)

function timeOf(event: TadeEvent): number {
  const at = Date.parse(event.ts)
  return Number.isFinite(at) ? at : 0
}

function one(waits: AgentWaits, task: string): AgentWaiting {
  let found = waits.tasks.get(task)
  if (!found) {
    found = { wait: null, checks: null, found: null, settled: null, ci: null, unattended: 0 }
    waits.tasks.set(task, found)
  }
  return found
}

/** The task a check run is about: its task, or in a shared checkout the agent that ran it. */
function checkTask(event: TadeEvent): string | null {
  if (event.task) return event.task
  const by = text(event.detail.by)
  return by.includes('/') ? by : null
}

/** Take one line in. Anything may be handed to it: a line it does not read changes nothing. */
export function waitStep(waits: AgentWaits, event: TadeEvent): void {
  const task = event.task
  const at = timeOf(event)
  gateStep(waits.gates, event, waits.gated)
  switch (event.type) {
    case 'agent_waiting': {
      if (!task || !isKind(event.detail.for)) return
      const until = Number(event.detail.until)
      const state = one(waits, task)
      state.wait = {
        id: text(event.detail.id),
        task,
        kind: event.detail.for,
        on: text(event.detail.on) || null,
        branch: text(event.detail.branch) || null,
        what: text(event.detail.what),
        at,
        until: Number.isFinite(until) ? until : at + WAIT_MOST_MINUTES * 60_000,
      }
      state.checks = null
      state.found = null
      state.settled = null
      state.ci = null
      return
    }
    case 'agent_woken': {
      if (!task) return
      const state = one(waits, task)
      if (state.wait && state.wait.id === text(event.detail.id)) state.wait = null
      if (event.detail.held !== true) state.unattended += 1
      return
    }
    case 'task_done': {
      if (!task) return
      waits.finished.set(task, at)
      const state = waits.tasks.get(task)
      if (state) {
        state.wait = null
        state.unattended = 0
      }
      return
    }
    case 'task_removed':
      if (task) waits.tasks.delete(task)
      return
    // Somebody was in it: the count starts again, and what the person said
    // replaces what it was waiting for — except a time it asked to be woken
    // at, which is still that time: "still going?" answers no clock, and on
    // 2026-12-22 it cancelled a wake an agent had set for a measurement's end.
    case 'person_answered': {
      const state = task ? waits.tasks.get(task) : undefined
      if (!state) return
      state.unattended = 0
      if (state.wait?.kind !== 'time') state.wait = null
      return
    }
    case 'question_answered':
    case 'document_triaged': {
      const state = task ? waits.tasks.get(task) : undefined
      if (state) state.unattended = 0
      return
    }
    case 'check_ran': {
      const whose = checkTask(event)
      const state = whose ? waits.tasks.get(whose) : undefined
      if (!state?.wait || state.wait.kind !== 'ci') return
      const ranAt = Number(event.detail.at)
      const when = Number.isFinite(ranAt) ? ranAt : at
      if (when < state.wait.at) return
      const check = text(event.detail.check) || 'a check'
      const checks = state.checks ?? { last: 0, failed: [], passed: [] }
      const state_ = text(event.detail.state)
      if (state_ === 'passed' || state_ === 'skipped') checks.passed.push(check)
      else checks.failed.push(`${check} (${state_ || 'did not pass'})`)
      checks.last = Math.max(checks.last, at)
      state.checks = checks
      return
    }
    case 'watch_found': {
      const state = task ? waits.tasks.get(task) : undefined
      if (!state?.wait || state.wait.kind === 'task' || state.wait.kind === 'time') return
      if (typeof event.detail.told !== 'string') return
      state.found = text(event.detail.title) || 'a watch found something on your work'
      return
    }
    case 'review_settled': {
      const state = task ? waits.tasks.get(task) : undefined
      if (!state?.wait || state.wait.kind === 'task' || state.wait.kind === 'time') return
      state.settled = event.detail.state === 'merged' ? 'merged' : 'closed without merging'
      return
    }
    // Written for one wait, by its id: CI on an earlier wait's commit wakes nothing.
    case 'ci_settled': {
      const state = task ? waits.tasks.get(task) : undefined
      const wait = state?.wait
      if (!state || wait?.kind !== 'ci' || text(event.detail.wait) !== wait.id) return
      const failed = Array.isArray(event.detail.failed)
        ? event.detail.failed.map(text).filter((one) => one !== '')
        : []
      const commit = text(event.detail.commit).slice(0, 12)
      const on = commit ? ` on ${commit}` : ''
      state.ci =
        event.detail.state === 'passed'
          ? `CI passed${on}`
          : `CI failed${on}${failed.length > 0 ? `: ${failed.join(', ')}` : ''}`
      return
    }
  }
}

/**
 * The tasks with a ci wait open at `now`: what a look at a forge is for
 * (`review.ci-waits`), and none is a look that spends nothing. Each with the
 * wait's id, which the line it leads to names, and the branch it said.
 */
export function ciWaitsOpen(
  waits: AgentWaits,
  now: number,
): { task: string; wait: string; branch: string | null }[] {
  const out: { task: string; wait: string; branch: string | null }[] = []
  for (const [task, state] of waits.tasks) {
    const wait = state.wait
    if (wait?.kind === 'ci' && wait.id && now < wait.until && !state.ci) {
      out.push({ task, wait: wait.id, branch: wait.branch })
    }
  }
  return out
}

/**
 * The wait a task's agent is in at `now`, or null: what its state says in
 * place of "waiting for you" (`AgentSignal.wait`), until it is woken.
 */
export function waitOpen(waits: AgentWaits, task: string, now: number): AgentWait | null {
  const wait = waits.tasks.get(task)?.wait
  return wait && now < wait.until ? wait : null
}

/** A wait as an agent's signal carries it (`AgentSignal.waiting`). */
export function waitingSignal(wait: AgentWait): NonNullable<AgentSignal['waiting']> {
  return { for: wait.kind, what: wait.what, until: wait.until }
}

/**
 * Each task's open wait at `now`, out of the journal's lines (`WAIT_READS`):
 * for whoever cannot ask the window, as `backgroundFrom` is.
 */
export function waitingFrom(
  events: readonly TadeEvent[],
  now: number,
): Map<string, NonNullable<AgentSignal['waiting']>> {
  const waits = noAgentWaits()
  for (const event of events) waitStep(waits, event)
  const out = new Map<string, NonNullable<AgentSignal['waiting']>>()
  for (const task of waits.tasks.keys()) {
    const wait = waitOpen(waits, task, now)
    if (wait) out.set(task, waitingSignal(wait))
  }
  return out
}

/** The waits that are due now, each with what happened. */
export function wakesDue(waits: AgentWaits, now: number): AgentWake[] {
  const out: AgentWake[] = []
  for (const state of waits.tasks.values()) {
    const wait = state.wait
    if (!wait) continue
    if (state.found) {
      out.push({ wait, by: 'watch', says: state.found, told: true })
      continue
    }
    if (state.settled) {
      out.push({ wait, by: 'review', says: `your review was ${state.settled}`, told: false })
      continue
    }
    if (state.ci) {
      out.push({ wait, by: 'ci', says: state.ci, told: false })
      continue
    }
    if (wait.kind === 'task' && wait.on) {
      const done = waits.finished.get(wait.on)
      // Held by a gate, it has not finished yet: the wait is woken once that is settled.
      if (done !== undefined && done >= wait.at && !gateHolds(waits.gates.get(wait.on), now)) {
        out.push({ wait, by: 'task', says: `${wait.on} finished`, told: false })
        continue
      }
    }
    if (state.checks && now - state.checks.last >= WAKE_SETTLE_MS) {
      const { failed, passed } = state.checks
      out.push({
        wait,
        by: 'checks',
        says:
          failed.length > 0
            ? `checks failed on your work: ${failed.join(', ')}${passed.length > 0 ? `; passed: ${passed.join(', ')}` : ''}`
            : `checks passed on your work: ${passed.join(', ')}`,
        told: false,
      })
      continue
    }
    if (now >= wait.until) {
      out.push(
        wait.kind === 'time'
          ? { wait, by: 'time', says: 'the time you asked to be woken at came', told: false }
          : {
              wait,
              by: 'deadline',
              says: 'nothing you waited for happened before the deadline',
              told: false,
            },
      )
    }
  }
  return out
}

/** Whether a wake is past the cap of unattended turns, and goes to the person instead. */
export function pastUnattended(waits: AgentWaits, task: string, cap: number): boolean {
  return (waits.tasks.get(task)?.unattended ?? 0) >= cap
}

/** What the agent is told when it is woken. */
export function wokenSays(wake: AgentWake): string {
  return `You waited for ${wake.wait.what || wake.wait.kind}, and ${wake.says}. Carry on from there: look at it yourself, and wait again with tade_wait if there is more to wait for.`
}

/** The question put to the person in place of a wake past the cap. */
export function heldQuestion(wake: AgentWake, cap: number): string {
  return `I have been woken ${cap} times in a row with nobody looking in. I waited for ${wake.wait.what || wake.wait.kind}, and ${wake.says}. Should I carry on?`
}
