import type { TadeEvent } from './events.ts'
import type { TaskKind } from './model.ts'

// When an agent is stopped for going on too long (design §12.6): a hard cap
// on its model calls and on its wall clock, past which a server's egress
// proxy refuses its calls with words that tell it to commit, push, say where
// it got to and stop — the way its budget does. The soft signals — the same
// failing call three times, turns that keep ending in errors, six turns with
// no new diff and no newly passing call — are Jev's circles watch, which asks
// and never stops anything.
//
// **Tuned, and how.** The design's table says 60 turns. Read against what it
// means elsewhere — §12.1 prices "a 60-turn change task" as the *typical* one,
// 60 model calls — a cap of 60 would stop the typical task half way. And an
// agent in a box does a whole task in one or two of its own turns, so a cap
// on turns as a harness counts them would never be reached. So the cap counts
// what the proxy sees, model calls, at several times the typical task: 400.
// The clock is the table's — 90 minutes for small work (research and
// investigation, which read and write one document) and 4 hours for a change
// — counted as time *worked*: the gaps between its calls, each held to ten
// minutes, so a task that waited a night for an answer is not stopped for it.
// `giveUpReplay` reads every finished task against the caps, so a cap that
// would have cut work that landed shows up as a number before anybody is
// stopped by it; change these figures with what it says.

export interface GiveUpCaps {
  /** Model calls in a task's whole life. */
  calls: number
  /** Minutes worked (`callsSoFar`), per kind. */
  minutes: Readonly<Record<TaskKind, number>>
}

export const GIVE_UP: GiveUpCaps = {
  calls: 400,
  minutes: { change: 240, research: 90, investigate: 90, answer: 90, operate: 90 },
}

/**
 * The longest gap between two calls that counts as working. A task waiting on
 * a person's answer overnight, or come back to the next day, has not been
 * running all that time: a gap longer than this counts as this much.
 */
export const WORKING_GAP_MS = 10 * 60_000

/** What a task's calls so far add up to, for the caps. */
export interface CallsSoFar {
  calls: number
  /** Minutes between its calls, each gap counted up to `WORKING_GAP_MS`. */
  minutes: number
}

/** Minutes worked across these call times, each gap held to `WORKING_GAP_MS`. */
function worked(times: number[], until?: number): number {
  const sorted = times.filter(Number.isFinite).sort((a, b) => a - b)
  if (until !== undefined && sorted.length) sorted.push(until)
  let ms = 0
  for (let i = 1; i < sorted.length; i++)
    ms += Math.min(WORKING_GAP_MS, (sorted[i] ?? 0) - (sorted[i - 1] ?? 0))
  return ms / 60_000
}

/** A task's calls, from its `usage` rows, up to `now`: the call about to be made counts its gap too. */
export function callsSoFar(events: readonly TadeEvent[], task: string, now?: number): CallsSoFar {
  const times: number[] = []
  for (const e of events) {
    if (e.type !== 'usage' || e.task !== task) continue
    times.push(Date.parse(e.ts))
  }
  return { calls: times.length, minutes: worked(times, now) }
}

export type GiveUp = { cap: 'calls' | 'minutes'; reached: number; limit: number } | null

/** Which cap a task has reached, if any: the calls first, then the minutes. */
export function giveUpOf(so: CallsSoFar, caps: { calls: number; minutes: number }): GiveUp {
  if (so.calls >= caps.calls) return { cap: 'calls', reached: so.calls, limit: caps.calls }
  if (so.minutes >= caps.minutes)
    return { cap: 'minutes', reached: Math.floor(so.minutes), limit: caps.minutes }
  return null
}

/** The words a refused call is answered with, which the agent reads. */
export function giveUpSays(g: NonNullable<GiveUp>): string {
  const what =
    g.cap === 'calls'
      ? `this task has made ${g.reached} model calls, and ${g.limit} is where Tade stops one`
      : `this task has worked ${g.reached} minutes, and ${g.limit} is where Tade stops one`
  return `Tade: ${what}. Commit and push what you have, say where you got to and what is left, and stop.`
}

export interface CapReplay {
  /** Finished tasks read. */
  tasks: number
  /** Of them, how many landed: done by the `merged` rule, or their review merged (`review_settled`). */
  landed: number
  calls: { p50: number; p90: number; most: number }
  minutes: { p50: number; p90: number; most: number }
  /** Tasks that went past the call cap, and how many of those landed anyway. */
  pastCalls: { tasks: number; landed: number }
  /** Tasks that went past their kind's minutes, and how many of those landed anyway. */
  pastMinutes: { tasks: number; landed: number }
}

function pct(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q + 0.5))] ?? 0
}

/**
 * Every finished task read against `caps`: how many calls and minutes the
 * tasks took, and how many — and how many of those that landed — a cap would
 * have stopped. A cap that stops landed work is too low; one nothing reaches
 * stops nothing.
 */
export function giveUpReplay(events: readonly TadeEvent[], caps: GiveUpCaps = GIVE_UP): CapReplay {
  const kind = new Map<string, TaskKind>()
  const done = new Set<string>()
  const landed = new Set<string>()
  const by = new Map<string, number[]>()
  for (const e of events) {
    if (!e.task) continue
    if (e.type === 'task_created') {
      const k = e.detail.kind
      kind.set(e.task, typeof k === 'string' ? (k as TaskKind) : 'change')
    } else if (e.type === 'task_done') {
      done.add(e.task)
      if (e.detail.rule === 'merged') landed.add(e.task)
    } else if (e.type === 'review_settled') {
      if (e.detail.state === 'merged') landed.add(e.task)
    } else if (e.type === 'usage') {
      by.set(e.task, [...(by.get(e.task) ?? []), Date.parse(e.ts)])
    }
  }
  const read = [...done].filter((t) => by.has(t))
  const calls: number[] = []
  const minutes: number[] = []
  const pastCalls = { tasks: 0, landed: 0 }
  const pastMinutes = { tasks: 0, landed: 0 }
  for (const task of read) {
    const times = by.get(task) ?? []
    const took = worked(times)
    calls.push(times.length)
    minutes.push(took)
    const won = landed.has(task)
    if (times.length >= caps.calls) {
      pastCalls.tasks += 1
      if (won) pastCalls.landed += 1
    }
    if (took >= caps.minutes[kind.get(task) ?? 'change']) {
      pastMinutes.tasks += 1
      if (won) pastMinutes.landed += 1
    }
  }
  calls.sort((a, b) => a - b)
  minutes.sort((a, b) => a - b)
  return {
    tasks: read.length,
    landed: read.filter((t) => landed.has(t)).length,
    calls: { p50: pct(calls, 0.5), p90: pct(calls, 0.9), most: calls.at(-1) ?? 0 },
    minutes: {
      p50: Math.round(pct(minutes, 0.5)),
      p90: Math.round(pct(minutes, 0.9)),
      most: Math.round(minutes.at(-1) ?? 0),
    },
    pastCalls,
    pastMinutes,
  }
}

/** A replay in a few lines, for a person deciding whether the caps are right. */
export function capReplaySays(r: CapReplay, caps: GiveUpCaps = GIVE_UP): string {
  if (r.tasks === 0)
    return 'No finished task has model calls on record yet: nothing to tune the caps against.'
  return [
    `${r.tasks} finished task${r.tasks === 1 ? '' : 's'} with calls on record, ${r.landed} of them landed.`,
    `Model calls: half took ${r.calls.p50} or fewer, nine in ten ${r.calls.p90}, the most ${r.calls.most}. The cap of ${caps.calls} would have stopped ${r.pastCalls.tasks}, ${r.pastCalls.landed} of which landed.`,
    `Minutes worked (a gap of more than ten counted as ten): half ${r.minutes.p50} or fewer, nine in ten ${r.minutes.p90}, the most ${r.minutes.most}. The caps (${caps.minutes.change} for a change, ${caps.minutes.research} for research) would have stopped ${r.pastMinutes.tasks}, ${r.pastMinutes.landed} of which landed.`,
  ].join('\n')
}
