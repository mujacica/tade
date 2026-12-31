import type { Config } from './config.ts'
import type { TadeEvent } from './events.ts'
import { answersFor } from './groups.ts'
import { endedOnLimit } from './rate-limited.ts'
import { duration } from './runtime.ts'

// Work that goes on too long, or goes nowhere, noticed and brought to the person.
//
// An agent that works has nobody watching it: on this machine one turn ran 374 minutes, and
// nothing said so. Two limits a task, each a project's own to answer: past the first the person
// is told, past the second its agent is paused between two rounds of tool calls and waits for
// them. Beside the time, what is already written down says when work goes nowhere — turns that
// fail in a row, CI red round after round, one call failing again and again — and a wait nobody
// ends is reported as a wait, never as work.
//
// **The defaults are measured.** Of 171 tasks here over four days, half worked 17 minutes, 95 in
// 100 under two hours; 7 went past two hours and 1 past four. So a report is rare, and a pause is
// for what no ordinary task does.
//
// **Working is a turn under way with nobody waited on.** `RuntimeFold.workedByTask` counts a whole
// turn, and an agent that asks a question stays in its turn: one here read 339 minutes, nearly
// all of it waiting for an answer. So this keeps its own clock over the same lines, stopped while
// a question of the agent's or an approval is open and for the time the machine slept. It is kept
// per task, so another run or a fresh conversation goes on counting. What an agent did while Tade
// was closed was seen by nobody and is not counted.
//
// **An answer is a line in the journal, and this fold is the only reader of it**, so what was
// answered stays answered after a restart. Keeping going starts the count again from there.
//
// Pure: lines and a clock in, what to say out. The acting is the window's (`app/src/wire/overrun.ts`).

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const REPORT_AFTER_HOURS_DEFAULT = 2
export const PAUSE_AFTER_HOURS_DEFAULT = 4
/** 102 follow-ups here were one deep, 17 two, 1 three, none deeper. */
export const FOLLOW_UP_DEPTH_DEFAULT = 3

export const REPORT_AFTER_MEANS =
  'how long an agent may work on one task before you are told, in your Inbox and with a push: what it is doing and what looks wrong, to keep going or stop. Waiting on CI, on you or on a plan limit is not work. 0 is never'
export const PAUSE_AFTER_MEANS =
  'how long an agent may work on one task before it is paused, once the calls it is in have ended, until you answer. Its commits, files and conversation stay, and keeping going carries on where it was. 0 is never'
export const FOLLOW_UP_DEPTH_MEANS =
  'how many times work an agent found may start another agent, whose finds start another, before you are asked. 0 is no limit'

/** The three settings as a row says them, on the Agents page and in every project's and group's. */
export const OVERRUN_ROWS = [
  {
    key: 'report_after_hours',
    saidAs: ['tell me when work runs past', 'long running limit', 'report after'],
    means: REPORT_AFTER_MEANS,
    short: 'you are told once a task has been worked on this long',
    unit: 'hours of work, 0 for never',
    fallback: REPORT_AFTER_HOURS_DEFAULT,
  },
  {
    key: 'pause_after_hours',
    saidAs: ['pause work that runs past', 'pause limit', 'pause after'],
    means: PAUSE_AFTER_MEANS,
    short: 'its agent is paused here until you answer; nothing it made is lost',
    unit: 'hours of work, 0 for never',
    fallback: PAUSE_AFTER_HOURS_DEFAULT,
  },
  {
    key: 'follow_up_depth',
    saidAs: ['follow-ups in a row', 'follow-up depth', 'follow up limit'],
    means: FOLLOW_UP_DEPTH_MEANS,
    short: 'past this many you are asked before the next one starts',
    unit: 'follow-ups, 0 for no limit',
    fallback: FOLLOW_UP_DEPTH_DEFAULT,
  },
] as const

export const OVERRUN_WORDS: readonly string[] = [
  'long running',
  'limit',
  'stuck',
  'never ending',
  'pause',
  'overrun',
  'follow-ups',
]

/** Turns in a row that failed, not counting one a plan limit ended. */
export const FAILED_TURNS = 3
/** Times in a row CI came back red on one task's work. */
export const RED_ROUNDS = 3
/** Times one call failed with no success of the same call between. */
export const SAME_CALL_FAILS = 5

/** What an agent can wait on, and how long is far too long. */
export const WAITS_TOO_LONG = {
  // The longest wait for CI here was three hours, and 95 in 100 were an hour.
  ci: 6 * HOUR,
  task: 12 * HOUR,
  // A person's to give, and overnight is ordinary.
  review: 48 * HOUR,
  person: 24 * HOUR,
  orchestrator: 3 * HOUR,
  // By then it has been told to carry on for five hours and a quarter (`rate-limited.ts`).
  limit: 5.5 * HOUR,
} as const
export type LongWait = keyof typeof WAITS_TOO_LONG

const WAITS_FOR: Readonly<Record<LongWait, string>> = {
  ci: 'CI',
  task: 'another task',
  review: 'its review',
  person: 'an answer from you',
  orchestrator: 'an answer from the orchestrator',
  limit: 'its plan’s rate limit',
}

export interface OverrunLimits {
  /** Null is never. */
  reportMs: number | null
  pauseMs: number | null
}

/** A project's own limits, its group's, or the machine's. Asked at every look, so a change is live. */
export function overrunLimitsFor(config: Config, project: string | null): OverrunLimits {
  const own = answersFor(config, project)
  const ms = (hours: number) => (hours > 0 ? hours * HOUR : null)
  return {
    reportMs: ms(own.report_after_hours ?? config.agents.report_after_hours),
    pauseMs: ms(own.pause_after_hours ?? config.agents.pause_after_hours),
  }
}

/** How deep follow-ups go in a project before the person is asked; null is no limit. */
export function followUpDepthFor(config: Config, project: string | null): number | null {
  const own = answersFor(config, project).follow_up_depth ?? config.agents.follow_up_depth
  return own > 0 ? own : null
}

/** What this Inbox question's id begins with. No slash in it: a phone's answer names it by id. */
const OVERRUN_QUESTION = 'overrun:'
export const overrunId = (unique: string): string => `${OVERRUN_QUESTION}${unique}`

/** Whether a question is Tade's own about work gone on too long, which it acts on itself. */
export function overrunQuestion(id: string): boolean {
  return id.startsWith(OVERRUN_QUESTION)
}

export const OVERRUN_READS = [
  'run_started',
  'run_exited',
  'lane_exited',
  'turn_started',
  'turn_done',
  'question_asked',
  'question_answered',
  'question_withdrawn',
  'person_answered',
  'permission_request',
  'permission_granted',
  'permission_denied',
  'message_sent',
  'web_did',
  'agent_waiting',
  'agent_woken',
  'agent_paused',
  'ci_settled',
  'machine_slept',
  'task_done',
  'task_removed',
  'tade_opened',
  'tade_closing',
] as const

/** Something that looks wrong, kept by name so one item says which it already said. */
export type Sign = 'failed-turns' | 'red-ci' | 'same-call' | `wait-${LongWait}`

/** Whether its agent works, is pausing once its call ends, or is in no turn. */
export type AgentNow = 'working' | 'pausing' | 'still'

/** The Inbox item open about a task. */
export interface OverrunItem {
  id: string
  stage: 'report' | 'pause'
  signs: string[]
  /** How its agent stood when it was last written. */
  agent: AgentNow
  /** When it was last written, and so how fresh what it says is. */
  at: number
}

export interface OverrunTask {
  /** Work in turns, or parts of turns, that are over. */
  workedMs: number
  /** When the part under way began; null while it is not working. */
  since: number | null
  /** The last part that is over, which a sleep noticed late is taken out of. */
  last: { from: number; to: number } | null
  /** A turn is under way, whether or not anybody is waited on in it. */
  inTurn: boolean
  /** Approvals and the agent's own questions open now: what stops the clock, and since when. */
  holds: Map<string, { at: number; on: 'person' | 'orchestrator' | 'approval' }>
  wait: { kind: 'ci' | 'task' | 'review' | 'time'; since: number; open: boolean } | null
  /** Since when its plan's rate limit has held it. */
  limitedSince: number | null
  failedTurns: number
  failedWhy: string | null
  redRounds: number
  /** What `workedMs` was when the count last began again. */
  base: number
  /** Nothing before this counts as a sign or a wait: the person has answered it. */
  answeredAt: number
  /** The person was told of the time in this count. */
  told: boolean
  pausedAt: number | null
  item: OverrunItem | null
  /** They said to keep going and its agent has not been told yet, with any words of theirs. */
  resume: { words: string } | null
  /** They said to stop and it has not ended yet. */
  stop: boolean
}

export interface Overruns {
  tasks: Map<string, OverrunTask>
  /** The newest line's time: when a Tade that went without closing was last there. */
  lastAt: number
}

export const noOverruns = (): Overruns => ({ tasks: new Map(), lastAt: 0 })

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function taskIn(all: Overruns, task: string): OverrunTask {
  let one = all.tasks.get(task)
  if (!one) {
    one = {
      workedMs: 0,
      since: null,
      last: null,
      inTurn: false,
      holds: new Map(),
      wait: null,
      limitedSince: null,
      failedTurns: 0,
      failedWhy: null,
      redRounds: 0,
      base: 0,
      answeredAt: 0,
      told: false,
      pausedAt: null,
      item: null,
      resume: null,
      stop: false,
    }
    all.tasks.set(task, one)
  }
  return one
}

function halt(one: OverrunTask, at: number): void {
  if (one.since === null) return
  const to = Math.max(one.since, at)
  one.workedMs += to - one.since
  one.last = { from: one.since, to }
  one.since = null
}

function go(one: OverrunTask, at: number): void {
  if (one.inTurn && one.holds.size === 0 && one.since === null) one.since = at
}

function turnOver(one: OverrunTask, at: number): void {
  halt(one, at)
  one.inTurn = false
}

/** The count begins again from here, and what was a sign before it no longer is one. */
function restart(one: OverrunTask, at: number): void {
  one.base = workedAt(one, at)
  one.answeredAt = at
  one.told = false
  one.failedTurns = 0
  one.failedWhy = null
  one.redRounds = 0
  one.pausedAt = null
}

/** How long a task has been worked on in all, at `now`. */
export function workedAt(one: OverrunTask, now: number): number {
  return one.workedMs + (one.since === null ? 0 : Math.max(0, now - one.since))
}

/** Whether an answer in somebody's own words says to stop; anything else is words for its agent. */
const saysStop = (words: string): boolean =>
  /^(?:please\s+)?(?:stop|cancel|halt|kill|end)(?:\s+(?:it|this|that|now|please|the agent))*[.!]*$/i.test(
    words,
  )

/** Words of theirs to a paused agent let it go on, and it has them already. */
function toldByThem(one: OverrunTask, at: number): void {
  if (one.item?.stage !== 'pause') return
  restart(one, at)
  one.item = { ...one.item, stage: 'report' }
}

function answered(one: OverrunTask, event: TadeEvent, at: number): void {
  const words = text(event.detail.answer)
  const picked = event.detail.picked
  const paused = one.pausedAt !== null
  one.item = null
  if (picked === 1 || (typeof picked !== 'number' && saysStop(words))) {
    restart(one, at)
    one.stop = true
    one.resume = null
    return
  }
  restart(one, at)
  const own = picked === 0 ? '' : words
  if (paused || own) one.resume = { words: own }
}

/** The machine slept from `from` to `to`: no work was done in it, whoever's turn was open. */
export function sleptThrough(all: Overruns, from: number, to: number): void {
  for (const one of all.tasks.values()) {
    if (one.last) {
      const lost = Math.min(one.last.to, to) - Math.max(one.last.from, from)
      if (lost > 0) one.workedMs -= lost
      one.last = null
    }
    if (one.since !== null && one.since < to) {
      one.workedMs += Math.max(0, from - one.since)
      one.since = to
    }
  }
}

/** Take one line in. Anything may be handed to it: a line it does not read changes nothing. */
export function overrunStep(all: Overruns, event: TadeEvent): void {
  const at = Date.parse(event.ts)
  if (!Number.isFinite(at)) return
  const seenBefore = all.lastAt
  all.lastAt = Math.max(all.lastAt, at)
  if (event.type === 'tade_opened' || event.type === 'tade_closing') {
    // One that went without closing was last there at its last line.
    const end = event.type === 'tade_opened' ? seenBefore : at
    for (const one of all.tasks.values()) turnOver(one, end)
    return
  }
  if (event.type === 'machine_slept') {
    const from = Number(event.detail.from)
    const to = Number(event.detail.to)
    if (Number.isFinite(from) && Number.isFinite(to) && to > from) sleptThrough(all, from, to)
    return
  }
  const { task, detail } = event
  if (!task) return
  if (event.type === 'task_removed') {
    all.tasks.delete(task)
    return
  }
  const one = taskIn(all, task)
  switch (event.type) {
    case 'turn_started':
      // Paused and not let go on, it is past its limit still, and is paused again.
      one.pausedAt = null
      // It has carried on; words of theirs it was not told are still owed.
      if (one.resume?.words === '') one.resume = null
      one.limitedSince = null
      if (one.wait && !one.wait.open && one.wait.since < one.answeredAt) one.wait = null
      one.inTurn = true
      go(one, at)
      return
    case 'turn_done':
      turnOver(one, at)
      one.holds.clear()
      if (endedOnLimit(event)) one.limitedSince ??= at
      else if (detail.status === 'error') {
        one.failedTurns += 1
        one.failedWhy = text(detail.why) || one.failedWhy
      } else if (detail.status === 'ok') {
        one.failedTurns = 0
        one.failedWhy = null
      }
      return
    case 'run_started':
      // Opened again by somebody, after they stopped it; Tade's own bringing back undoes no stop.
      if (detail.back !== true) one.stop = false
      return
    case 'run_exited':
      if (detail.stopped === true) one.stop = false
      turnOver(one, at)
      one.holds.clear()
      return
    // Tade closing ends its lane too, and its agent's question is still open then.
    case 'lane_exited':
      turnOver(one, at)
      return
    case 'question_asked': {
      const id = text(detail.id)
      if (!id) return
      if (overrunQuestion(id)) {
        const stage = detail.stage === 'pause' ? 'pause' : 'report'
        const signs = Array.isArray(detail.signs) ? detail.signs.map(text) : []
        const agent =
          detail.agent === 'pausing' || detail.agent === 'still' ? detail.agent : 'working'
        one.item = { id, stage, signs, agent, at }
        if (detail.time === true) one.told = true
      } else if (detail.by === 'agent') {
        halt(one, at)
        const was = one.holds.get(id)
        const on = detail.to === 'orchestrator' ? 'orchestrator' : 'person'
        one.holds.set(id, { at: was?.on === on ? was.at : at, on })
      }
      return
    }
    case 'question_answered':
    case 'question_withdrawn': {
      const id = text(detail.id)
      if (one.item?.id === id) {
        if (event.type === 'question_answered') answered(one, event, at)
        else {
          if (one.item.stage === 'pause') restart(one, at)
          one.item = null
        }
      }
      if (one.holds.delete(id)) go(one, at)
      return
    }
    case 'person_answered': {
      const newest = [...one.holds].findLast(([, hold]) => hold.on !== 'approval')
      if (newest) one.holds.delete(newest[0])
      one.stop = false
      toldByThem(one, at)
      go(one, at)
      return
    }
    // Words sent to it from a phone are the same yes.
    case 'web_did':
      if (detail.tool === 'steer' && detail.why === 'done') toldByThem(one, at)
      return
    case 'message_sent':
      if (text(detail.said).startsWith(KEEP_GOING)) one.resume = null
      return
    case 'permission_request':
      halt(one, at)
      one.holds.set(`approval ${text(detail.requestId)}`, { at, on: 'approval' })
      return
    case 'permission_granted':
    case 'permission_denied':
      if (one.holds.delete(`approval ${text(detail.requestId)}`)) go(one, at)
      return
    case 'agent_waiting': {
      const kind = text(detail.for)
      if (kind !== 'ci' && kind !== 'task' && kind !== 'review' && kind !== 'time') return
      // Woken at its deadline and waiting for the same again is one wait.
      const since = one.wait?.kind === kind ? one.wait.since : at
      one.wait = { kind, since, open: true }
      return
    }
    case 'agent_woken':
      if (detail.by === 'deadline' && one.wait) one.wait.open = false
      else one.wait = null
      return
    case 'agent_paused':
      one.pausedAt = at
      return
    case 'ci_settled':
      if (detail.state === 'failed') one.redRounds += 1
      else if (detail.state === 'passed') one.redRounds = 0
      return
    case 'task_done':
      restart(one, at)
      one.holds.clear()
      one.wait = null
      one.limitedSince = null
      one.resume = null
      return
  }
}

export function overrunsFrom(events: readonly TadeEvent[]): Overruns {
  const all = noOverruns()
  for (const event of events) overrunStep(all, event)
  return all
}

/** The wait a task is in that has gone on far too long, or null. */
function longWait(one: OverrunTask, now: number): { on: LongWait; ms: number } | null {
  const waits: { on: LongWait; since: number }[] = []
  // A time it asked to be woken at is its own choice, and ends by itself.
  if (one.wait?.open && one.wait.kind !== 'time')
    waits.push({ on: one.wait.kind, since: one.wait.since })
  if (one.limitedSince !== null) waits.push({ on: 'limit', since: one.limitedSince })
  for (const hold of one.holds.values())
    waits.push({ on: hold.on === 'orchestrator' ? 'orchestrator' : 'person', since: hold.at })
  for (const { on, since } of waits) {
    const ms = now - Math.max(since, one.answeredAt)
    if (ms >= WAITS_TOO_LONG[on]) return { on, ms: now - since }
  }
  return null
}

/** One call an agent made, as the window watched it. */
export interface CallMade {
  at: number
  tool: string
  about: string
  ok: boolean | null
}

/** The call that failed most in a row since `since`, with no success of the same call between. */
export function failingCall(
  did: readonly CallMade[],
  since: number,
): { tool: string; about: string; times: number } | null {
  const fails = new Map<string, { tool: string; about: string; times: number }>()
  for (const call of did) {
    if (call.at < since || call.ok === null) continue
    const key = `${call.tool} ${call.about}`
    if (call.ok) fails.delete(key)
    else
      fails.set(key, {
        tool: call.tool,
        about: call.about,
        times: (fails.get(key)?.times ?? 0) + 1,
      })
  }
  const most = [...fails.values()].sort((a, b) => b.times - a.times)[0]
  return most && most.times >= SAME_CALL_FAILS ? most : null
}

export interface Overrun {
  stage: 'report' | 'pause'
  /** The time is why, or one of the signs alone. */
  time: boolean
  workedMs: number
  signs: { sign: Sign; says: string }[]
  agent: AgentNow
}

/** A turn this new may be the person's own words, whose line is written just after it began. */
const PAUSE_SETTLE_MS = 5_000

function agentNow(one: OverrunTask): AgentNow {
  if (!one.inTurn) return 'still'
  return one.pausedAt === null ? 'working' : 'pausing'
}

/** Whether its agent is past its limit with nothing having told it to stop: to be paused now. */
export function toPause(one: OverrunTask, over: Overrun, now: number): boolean {
  return (
    over.stage === 'pause' &&
    one.pausedAt === null &&
    one.since !== null &&
    now - one.since >= PAUSE_SETTLE_MS
  )
}

/** What is wrong with one task at `now`, or null for nothing. */
export function overrunOf(
  one: OverrunTask,
  limits: OverrunLimits,
  now: number,
  did: readonly CallMade[] = [],
): Overrun | null {
  const workedMs = workedAt(one, now)
  const counted = workedMs - one.base
  const signs: Overrun['signs'] = []
  const wait = longWait(one, now)
  if (wait)
    signs.push({
      sign: `wait-${wait.on}`,
      says: `it has waited ${duration(wait.ms)} on ${WAITS_FOR[wait.on]}`,
    })
  if (one.failedTurns >= FAILED_TURNS)
    signs.push({
      sign: 'failed-turns',
      says: `its last ${one.failedTurns} turns failed${one.failedWhy ? ` (${clipped(one.failedWhy, 120)})` : ''}`,
    })
  if (one.redRounds >= RED_ROUNDS)
    signs.push({ sign: 'red-ci', says: `CI failed on its work ${one.redRounds} times in a row` })
  const call = failingCall(did, one.answeredAt)
  if (call)
    signs.push({
      sign: 'same-call',
      says: `the same call failed ${call.times} times: ${clipped(`${call.tool} ${call.about}`, 120)}`,
    })
  const past =
    limits.pauseMs !== null &&
    counted >= limits.pauseMs &&
    one.since !== null &&
    now - one.since >= PAUSE_SETTLE_MS
  const pause = one.pausedAt !== null || one.item?.stage === 'pause' || past
  if (pause) return { stage: 'pause', time: true, workedMs, signs, agent: agentNow(one) }
  const time = limits.reportMs !== null && counted >= limits.reportMs
  // Told of the time once a count: answered in the agent's own lane, the next word is the pause.
  if (signs.length === 0 && (!time || (one.told && one.item === null))) return null
  return { stage: 'report', time, workedMs, signs, agent: agentNow(one) }
}

export function clipped(words: string, most: number): string {
  const flat = words.replace(/\s+/g, ' ').trim()
  return flat.length > most ? `${flat.slice(0, most - 1)}…` : flat
}

const hours = (ms: number): string => duration(ms).replace(/ 0m$/, '')

/** The two answers, in the order `answered` reads them. */
export function overrunOptions(limits: OverrunLimits): string[] {
  return [
    limits.pauseMs === null ? 'Keep going' : `Keep going, up to ${hours(limits.pauseMs)} more`,
    'Stop it',
  ]
}

/** The item's words: which task, how long, what it is doing now and what looks wrong. */
export function overrunSays(
  task: string,
  over: Overrun,
  limits: OverrunLimits,
  doing: string,
  /** Why it could not be paused, where it could not. */
  unpaused: string | null = null,
): string {
  const worked = duration(over.workedMs)
  const wrong =
    over.signs.length > 0
      ? `What looks wrong: ${over.signs.map((one) => one.says).join('; ')}.`
      : 'Nothing recorded looks wrong: it is taking long.'
  if (over.stage === 'pause') {
    const limit = limits.pauseMs === null ? '' : `, and ${hours(limits.pauseMs)} is its limit`
    if (unpaused && over.agent === 'working')
      return `${task} has worked ${worked}${limit}, and could not be paused (${unpaused}), so it is still working. Now: ${doing}. ${wrong}`
    const how =
      over.agent === 'still' ? 'is paused' : 'is being paused, once the call it is in has ended'
    return `${task} ${how}: it has worked ${worked}${limit}. Last seen: ${doing}. ${wrong} Its commits, files and conversation are kept.`
  }
  const then =
    limits.pauseMs === null || !over.time ? '' : ` It is paused at ${hours(limits.pauseMs)}.`
  const head = over.time
    ? `${task} is running long: it has worked ${worked}.`
    : `${task} may be stuck, after ${worked} of work.`
  return `${head} Now: ${doing}. ${wrong}${then}`
}

const KEEP_GOING = 'The person was asked about how long this task has run, and says to keep going.'

/** What an agent is told when the person lets it go on: carry on, with any words of theirs. */
export function keepGoingSays(words: string): string {
  const own = words ? ` They said: ${words}` : ''
  return `${KEEP_GOING} Carry on from where you are, and do not start the task over.${own}`
}

/** The question a list past the depth is put to the person with: one a list, as it stood (`LeftoverList.seq`). */
const FOLLOW_UP_QUESTION = 'follow-ups:'
export const followUpId = (seq: number): string => `${FOLLOW_UP_QUESTION}${seq}`
export const followUpQuestion = (id: string): boolean => id.startsWith(FOLLOW_UP_QUESTION)

/**
 * How many follow-ups deep a task is: 0 for work a person, the orchestrator or a schedule made, 1
 * for what an agent's finds started, and so on (`task_created`'s `by: agent:<task>`).
 */
export function followUpDepth(events: readonly TadeEvent[], task: string): number {
  const from = new Map<string, string>()
  for (const event of events) {
    const by = event.type === 'task_created' ? text(event.detail.by) : ''
    if (event.task && by.startsWith('agent:')) from.set(event.task, by.slice('agent:'.length))
  }
  const seen = new Set<string>()
  let at = task
  while (from.has(at) && !seen.has(at)) {
    seen.add(at)
    at = from.get(at) ?? at
  }
  return seen.size
}
