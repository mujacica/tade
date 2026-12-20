import type { EventInput, TadeEvent } from '@tade/core'
import { ORG_MONTH_USD, PERSON_DAY_USD } from '@tade/core/boxes'
import { priceFor } from '@tade/core/prices'
import { modelIn, spendFrom } from '@tade/core/spend'

// Whether a box may make one more model call, as a fold over the journal's
// `usage` rows — never a tally the proxy keeps (design §12.4).
//
// Four ceilings, any one of which refuses: a task's whole life, one turn, a
// person's day and the organisation's month. A day and a month are UTC: the
// node and the master agree on them without agreeing on a time zone. A turn
// is folded from the usage rows since the task's latest `turn_started` that
// has no later `turn_done` for its run; with no open turn recorded there is
// no turn to count, never a tally kept beside the journal.
//
// **What a row costs** is what `spendFrom` makes of it — the provider's own
// bill where it sent one (OpenRouter's, which the proxy writes as the row's
// exact `usd`), and otherwise its tokens with `priced: 'none'`, so the money is
// Tade's own figure at list (`listed`). A row written before the proxy did
// that carries the bill only as `providerUsd`, and where nothing here has a
// rate for its model that is what the budget counts instead: never added to a
// priced figure — only here, because a budget that cannot see a call is no
// budget. A call neither could price is counted as unknown, and the answer
// says `≥`.

export interface BudgetLimits {
  /** A task's whole life, in dollars. Hard: past it the task's calls are refused. */
  taskUsd: number
  /** One person's tasks in a UTC day. */
  personDayUsd: number
  /** Everything in a UTC month. */
  orgMonthUsd: number
  /** One turn, in dollars. Null or absent is off. */
  turnUsd?: number | null
}

/**
 * $10 a task, a person's day and the month as `boxes.budgets` says, and no
 * turn ceiling until somebody wrote one: what a node holds until its server
 * says (`limiting`).
 */
export const DEFAULT_LIMITS: BudgetLimits = {
  taskUsd: 10,
  personDayUsd: PERSON_DAY_USD,
  orgMonthUsd: ORG_MONTH_USD,
  turnUsd: null,
}

/** What a server says of its budgets (`boxes.budgets`), handed to each node's proxy. */
export type SaidLimits = Pick<BudgetLimits, 'personDayUsd' | 'orgMonthUsd' | 'turnUsd'>

export interface Spent {
  usd: number
  /** Calls whose money nothing could say: the figure is at least `usd`. */
  unpriced: number
}

export type BudgetAnswer =
  | { ok: true }
  | {
      ok: false
      level: 'task' | 'turn' | 'person' | 'org'
      spentUsd: number
      limitUsd: number
      message: string
    }

/** What these rows cost, by the rules above. */
export function spentIn(rows: readonly TadeEvent[]): Spent {
  let total = 0
  let unpriced = 0
  for (const row of rows) {
    if (row.type !== 'usage') continue
    const usd = spendFrom([row]).total.usd
    const counts = ['input', 'output', 'cacheRead', 'cacheWrite'].map((k) => row.detail[k])
    const used = counts.some((n) => typeof n === 'number' && n > 0)
    // Money, or nothing used (a response-cache hit), or a model with a rate
    // here that came to nought: what spendFrom says is the answer.
    if (usd > 0 || !used || priceFor(modelIn(row).name) !== null) {
      total += usd
      continue
    }
    const said = row.detail.providerUsd
    if (typeof said === 'number' && Number.isFinite(said)) total += said
    else unpriced += 1
  }
  return { usd: total, unpriced }
}

export function dayStart(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

export function monthStart(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

/**
 * Whether `task`, `person`'s, may spend more at `now`, given every usage row
 * there is here — and, where the master said, what every other node spent
 * (`elsewhere`, `ledger.ts`), added to the person's day and the month so
 * neither is spent once per node. A task lives in one box on one node, so
 * its own budget is this node's rows alone.
 */
export function budgetFor(
  events: readonly TadeEvent[],
  who: { task: string; person: string | null },
  now: number,
  limits: BudgetLimits = DEFAULT_LIMITS,
  elsewhere?: Elsewhere | null,
): BudgetAnswer {
  const away = elsewhereAt(elsewhere, who.person, now)
  const usage = events.filter((e) => e.type === 'usage')
  const at = (e: TadeEvent) => Date.parse(e.ts)
  const task = spentIn(usage.filter((e) => e.task === who.task))
  if (task.usd >= limits.taskUsd) return refused('task', task, limits.taskUsd)
  if (limits.turnUsd !== null && limits.turnUsd !== undefined) {
    // A plan pays a flat fee, not per call: its rows are not money and never
    // trip this ceiling, even where a provider attached a figure of its own.
    const turn = spentIn(inCurrentTurn(events, who.task).filter((row) => row.detail.plan !== true))
    if (turn.usd >= limits.turnUsd) return refused('turn', turn, limits.turnUsd)
  }
  if (who.person !== null) {
    const day = dayStart(now)
    const person = plus(
      spentIn(usage.filter((e) => (e.for ?? null) === who.person && at(e) >= day)),
      away.person,
    )
    if (person.usd >= limits.personDayUsd) return refused('person', person, limits.personDayUsd)
  }
  const month = monthStart(now)
  const org = plus(spentIn(usage.filter((e) => at(e) >= month)), away.org)
  if (org.usd >= limits.orgMonthUsd) return refused('org', org, limits.orgMonthUsd)
  return { ok: true }
}

/**
 * The usage rows of the task's open turn, folded from the journal rather
 * than kept by the proxy. A repeated `turn_started` for the open run is the
 * same turn and keeps its first beginning; a `turn_done` closes only its own
 * run, so an old run ending cannot close a newer run's turn. No open turn
 * means no rows: the journal cannot say what a turn cost, and nought would be
 * a lie.
 */
function inCurrentTurn(events: readonly TadeEvent[], task: string): TadeEvent[] {
  let open: { run: string | null; at: number } | null = null
  for (const event of events) {
    if (event.task !== task) continue
    if (event.type === 'turn_started') {
      if (open === null || open.run !== event.run)
        open = { run: event.run, at: Date.parse(event.ts) }
    } else if (event.type === 'turn_done' && open !== null && open.run === event.run) open = null
  }
  const current = open
  if (current === null) return []
  return events.filter(
    (event) => event.type === 'usage' && event.task === task && Date.parse(event.ts) >= current.at,
  )
}

/** What every other node spent (`ledger.ts`'s `Ledger`), as the master hands it a node. */
export interface Elsewhere {
  /** The UTC day `persons` is about (`dayStart`). */
  day: number
  /** The UTC month `org` is about (`monthStart`). */
  month: number
  persons: Record<string, Spent>
  org: Spent
}

/** What `elsewhere` adds to a person's day and the month at `now`; nothing where it is about another day or month. */
export function elsewhereAt(
  elsewhere: Elsewhere | null | undefined,
  person: string | null,
  now: number,
): { person: Spent; org: Spent } {
  const NOTHING: Spent = { usd: 0, unpriced: 0 }
  if (!elsewhere) return { person: NOTHING, org: NOTHING }
  const org = elsewhere.month === monthStart(now) ? elsewhere.org : NOTHING
  const someone =
    person !== null && elsewhere.day === dayStart(now)
      ? (elsewhere.persons[person] ?? NOTHING)
      : NOTHING
  return { person: someone, org }
}

const plus = (a: Spent, b: Spent): Spent => ({
  usd: a.usd + b.usd,
  unpriced: a.unpriced + b.unpriced,
})

const WHOSE = {
  task: "this task's budget",
  turn: "this turn's budget",
  person: "today's budget for the person this task is for",
  org: "this month's budget",
}

function refused(
  level: 'task' | 'turn' | 'person' | 'org',
  spent: Spent,
  limit: number,
): BudgetAnswer {
  const figure = `${spent.unpriced > 0 ? '≥' : ''}$${spent.usd.toFixed(2)}`
  return {
    ok: false,
    level,
    spentUsd: spent.usd,
    limitUsd: limit,
    message: `Tade: ${WHOSE[level]} of $${limit.toFixed(2)} is spent (${figure}). Commit and push what you have, say where you got to, and stop.`,
  }
}

/**
 * The body a refused call is answered with: a 400 `invalid_request_error`,
 * which is what the APIs answer an exhausted credit balance with (egress spike,
 * correction 4). Claude Code prints its message and stops; a 403 it reads as a
 * login problem and a 429 or 5xx it retries.
 */
export function refusalBody(shape: 'anthropic' | 'openai', message: string): string {
  if (shape === 'anthropic') {
    return JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } })
  }
  return JSON.stringify({
    error: { message, type: 'invalid_request_error', param: null, code: 'budget_exhausted' },
  })
}

/** The journal line a refusal is, bounded where the proxy writes it. */
export function refusedLine(
  task: string,
  person: string | null,
  answer: BudgetAnswer & { ok: false },
): EventInput {
  return {
    type: 'egress_refused',
    task,
    actor: `agent:${task}`,
    for: person,
    detail: {
      why: 'budget',
      level: answer.level,
      spentUsd: Number(answer.spentUsd.toFixed(6)),
      limitUsd: answer.limitUsd,
    },
  }
}
