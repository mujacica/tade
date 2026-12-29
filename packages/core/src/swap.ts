import type { TadeEvent } from './events.ts'
import { type PlanChoice, type PlanStanding, planKey, planLabel } from './limits.ts'
import { duration } from './runtime.ts'

// Moving work off a plan that is about to run out, to another sign-in of the
// same harness that has room — and back once the first one's window resets.
//
// **The person's standing answer, not a rule's guess.** `planTooTight` says no
// rule moves work to a less full plan, because which sign-in agents run as is
// whose money and whose permissions. That stays true of everything but this:
// `workers.swap` is the person saying, once, "when one of my plans runs low,
// use another of mine" — decided 2026-12-16 ("I don't want to care about
// swapping accounts myself"), and off by default since 2026-12-29 ("make sure
// auto swap is off per default"), so it is a setting turned on. It moves work only among sign-ins
// they added and signed in themselves, never signs one in or adds one, and
// never onto one paid per token: a plan running out is not permission to
// start a bill.
//
// **Told, then derived.** A swap is a journal line (`account_swapped`), and
// which sign-in redirects to which is the fold of those lines (`swapsFrom`):
// nothing here holds a table, so a window opened again redirects exactly as
// the one before it did. The person's own setting — which account new agents
// run as — is never rewritten: a swap is laid over it (`swappedTo`), and
// ending it leaves the setting saying what they wrote.
//
// **Pure.** Everything here takes the standings, the lines and a clock; the
// workbench decides which agents are between turns and moves them through the
// one account-move path there is (`setAgentAccount`).

/** What `workers.swap` says, as the rule reads it. */
export interface SwapRule {
  /** How full a window may get, in percent, before the work on it moves. */
  at: number
  /** Whether work comes back once the window that moved it has started over. */
  back: boolean
}

/** One sign-in's work moved to another of its harness, as the journal says it. */
export interface AccountSwap {
  harness: string
  /** The sign-in that ran low: null for the harness's own. */
  from: string | null
  /** Where its work runs instead. */
  to: string | null
  /** When it was swapped. */
  at: number
  /** When the window that moved it starts over, as its reading said; 0 where it did not say. */
  until: number
  /**
   * The sign-in it moved from has room again and `back` was off: its work
   * stays where it went, and it may be swapped to again.
   */
  settled?: true
}

/** A sign-in's journal detail fields, as strings or null for the own sign-in. */
function signIn(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * Which sign-in each sign-in's work runs as instead, keyed by `planKey` of the
 * one that ran low: the fold of every `account_swapped` line about a sign-in
 * rather than an agent (one with no task).
 *
 * A swap onto a sign-in ends any swap away from it — it was chosen for having
 * room, so its own swap is over — which is what keeps two sign-ins from
 * pointing at each other.
 */
export function swapsFrom(
  events: readonly TadeEvent[],
  /** What an account a line names is called now (`renamesFrom`). */
  renamed: (name: string | null) => string | null = (name) => name,
): Map<string, AccountSwap> {
  const swaps = new Map<string, AccountSwap>()
  for (const event of events) {
    if (event.type !== 'account_swapped' || event.task) continue
    const harness = event.detail.harness
    if (typeof harness !== 'string' || harness === '') continue
    const from = renamed(signIn(event.detail.from))
    const to = renamed(signIn(event.detail.to))
    const key = planKey(harness, from)
    if (event.detail.back === true) {
      swaps.delete(key)
      continue
    }
    if (event.detail.settled === true) {
      const was = swaps.get(key)
      if (was) swaps.set(key, { ...was, settled: true })
      continue
    }
    const at = Date.parse(event.ts)
    const until = typeof event.detail.until === 'number' ? event.detail.until : 0
    swaps.delete(planKey(harness, to))
    swaps.set(key, {
      harness,
      from,
      to,
      at: Number.isFinite(at) ? at : 0,
      until: Number.isFinite(until) ? until : 0,
    })
  }
  return swaps
}

/**
 * The sign-in work meant for `account` runs as: itself where nothing moved it,
 * and where something did, wherever that leads. A loop — which `swapsFrom`
 * never makes — ends where it would come round again.
 */
export function swappedTo(
  swaps: ReadonlyMap<string, AccountSwap>,
  harness: string,
  account: string | null,
): string | null {
  const seen = new Set<string | null>()
  let at = account
  while (!seen.has(at)) {
    seen.add(at)
    const swap = swaps.get(planKey(harness, at))
    if (!swap) return at
    at = swap.to
  }
  return at
}

/**
 * Where each agent a swap moved came from, by task: the sign-in it was on
 * before the first swap that moved it (`home`) and the one the last put it on
 * (`on`). What brings it back once that sign-in has room: an agent somebody
 * moved since is on neither, and is left where they put it.
 */
export function swapHomesFrom(
  events: readonly TadeEvent[],
  renamed: (name: string | null) => string | null = (name) => name,
): Map<string, { home: string | null; on: string | null }> {
  const homes = new Map<string, { home: string | null; on: string | null }>()
  for (const event of events) {
    if (event.type !== 'account_swapped' || !event.task) continue
    homes.set(event.task, {
      home: renamed(signIn(event.detail.home)),
      on: renamed(signIn(event.detail.to)),
    })
  }
  return homes
}

/** The fullest of a standing's running windows, or null where it has none to say. */
function fullest(standing: PlanStanding): number | null {
  if (standing.windows.length === 0) return null
  return Math.max(...standing.windows.map((window) => window.used))
}

/** A sign-in work could go to, and what is known of its room. */
export interface SwapCandidate extends PlanChoice {
  /** The fullest of its windows, or null where it has said nothing that is still true. */
  used: number | null
  /** Its fullest window's label, where it has one. */
  window: string | null
  /** Carried for its label. */
  ownName?: string | null
}

/** Something the rule finds is due. */
export type SwapDue =
  | {
      kind: 'swap'
      harness: string
      from: string | null
      ownName?: string | null
      /** How full its fullest window is, and which. */
      used: number
      window: string
      /** When that window starts over; 0 where its reading did not say. */
      until: number
      /**
       * Where it could go, best first: the ones with room, least used first,
       * then the ones that have said nothing still true, as gathered. The
       * workbench takes the first that is signed in.
       */
      candidates: readonly SwapCandidate[]
    }
  | { kind: 'back' | 'settle'; swap: AccountSwap }

/**
 * What the rule finds due now, out of every sign-in's standing, the swaps in
 * force, and the sign-ins work runs as (`inUse`: new agents' and running ones',
 * already through `swappedTo`).
 *
 * - A sign-in in use whose fullest window is at `rule.at` or past it, and that
 *   nothing has moved yet, is due a **swap** — to another of its harness on a
 *   plan, not itself swapped away, and not as full. A remembered reading counts
 *   as at least what it said. One with nowhere to go is not listed: a plan
 *   running out with no other is the strip's and `planTooTight`'s to say.
 * - A swap whose sign-in has room again — no running window at the threshold,
 *   and either the window that moved it has started over or a reading since
 *   the swap says so — is due **back** where `rule.back` is on, and **settle**
 *   (stay where it went, and be somewhere to go again) where it is off.
 *
 * Unknown is never room, and never refused outright either: a sign-in that has
 * said nothing still true is a candidate only after every one that has said it
 * has room, because a window certain to run out is worse than one nobody can
 * see — and the line that moves work there says that it could not tell.
 */
export function swapsDue(
  standings: readonly PlanStanding[],
  swaps: ReadonlyMap<string, AccountSwap>,
  inUse: readonly PlanChoice[],
  rule: SwapRule,
  now: number,
): SwapDue[] {
  const due: SwapDue[] = []
  const standingOf = (harness: string, account: string | null) =>
    standings.find((one) => one.harness === harness && one.account === account)
  const looked = new Set<string>()
  for (const use of inUse) {
    const key = planKey(use.harness, use.account)
    if (looked.has(key) || swaps.has(key)) continue
    looked.add(key)
    const standing = standingOf(use.harness, use.account)
    if (standing?.pays !== 'plan') continue
    const full = standing.windows.filter((window) => window.used >= rule.at)
    if (full.length === 0) continue
    const worst = full.reduce((most, window) => (window.used > most.used ? window : most))
    const candidates = standings
      .filter(
        (one) =>
          one.harness === use.harness &&
          one.account !== use.account &&
          one.pays === 'plan' &&
          stillAway(swaps, one) === false,
      )
      .map((one): SwapCandidate => {
        const used = fullest(one)
        const window =
          used === null ? null : (one.windows.find((w) => w.used === used)?.label ?? null)
        return {
          harness: one.harness,
          account: one.account,
          used,
          window,
          ...(one.ownName ? { ownName: one.ownName } : {}),
        }
      })
      .filter((one) => one.used === null || one.used < rule.at)
    const known = candidates
      .filter((one) => one.used !== null)
      .sort((a, b) => (a.used ?? 0) - (b.used ?? 0))
    const unknown = candidates.filter((one) => one.used === null)
    if (known.length + unknown.length === 0) continue
    due.push({
      kind: 'swap',
      harness: use.harness,
      from: use.account,
      ...(standing.ownName ? { ownName: standing.ownName } : {}),
      used: worst.used,
      window: worst.label,
      until: full.some((window) => window.resetsAt <= 0)
        ? 0
        : Math.max(...full.map((window) => window.resetsAt)),
      candidates: [...known, ...unknown],
    })
  }
  for (const swap of swaps.values()) {
    const standing = standingOf(swap.harness, swap.from)
    if (!standing || !hasRoomAgain(standing, swap, rule, now)) continue
    if (rule.back) due.push({ kind: 'back', swap })
    else if (!swap.settled) due.push({ kind: 'settle', swap })
  }
  return due
}

/** Whether a sign-in's own work is moved off it and it has not had room since: no place to send more. */
function stillAway(swaps: ReadonlyMap<string, AccountSwap>, one: PlanChoice): boolean {
  const swap = swaps.get(planKey(one.harness, one.account))
  return swap !== undefined && swap.settled !== true
}

/** Whether the sign-in a swap moved work off has room again. */
function hasRoomAgain(
  standing: PlanStanding,
  swap: AccountSwap,
  rule: SwapRule,
  now: number,
): boolean {
  if (standing.windows.some((window) => window.used >= rule.at)) return false
  if (swap.until > 0 && now >= swap.until) return true
  // Said since the swap, and every window it named under the threshold.
  return standing.at !== null && standing.at > swap.at && standing.windows.length > 0
}

/** A sign-in as a line about a swap names it. */
function named(harness: string, account: string | null, ownName?: string | null): string {
  return planLabel({ harness, account, ...(ownName ? { ownName } : {}) })
}

/** What a swap's line says, to the journal and the orchestrator alike. */
export function swapSays(
  due: Extract<SwapDue, { kind: 'swap' }>,
  to: SwapCandidate,
  rule: SwapRule,
  now: number,
): string {
  const from = named(due.harness, due.from, due.ownName)
  const there = named(to.harness, to.account, to.ownName)
  const room =
    to.used === null
      ? 'which has not said how full its plan is, and was the only other sign-in left'
      : `at ${Math.round(to.used)}% of its ${to.window ?? 'plan'}`
  const back = !rule.back
    ? 'Its work stays there after the window resets, as workers.swap.back is off.'
    : due.until > 0
      ? `It comes back to ${from} once that window resets, in ${duration(due.until - now)}.`
      : `It comes back to ${from} once a reading says that window has room again.`
  return `${from} has used ${Math.round(due.used)}% of its ${due.window} window, past the ${rule.at}% Tade swaps at, so new agents run as ${there} (${room}), and running ones move there as each finishes its turn, their conversations carried. ${back}`
}

/** What a swap's ending says. */
export function swapEndSays(
  swap: AccountSwap,
  kind: 'back' | 'settle',
  ownNameOf: (account: string | null) => string | null,
): string {
  const from = named(swap.harness, swap.from, ownNameOf(swap.from))
  const there = named(swap.harness, swap.to, ownNameOf(swap.to))
  return kind === 'back'
    ? `${from} has room again, so its work comes back from ${there}: new agents run as it again, and the ones moved off it move back as each finishes its turn.`
    : `${from} has room again; its work stays on ${there}, as workers.swap.back is off, and it is somewhere to swap to again.`
}

/** What one agent's move says. */
export function agentSwapSays(
  task: string,
  harness: string,
  from: string | null,
  to: string | null,
  carried: boolean,
  ownNameOf: (account: string | null) => string | null,
): string {
  return `${task} moved from ${named(harness, from, ownNameOf(from))} to ${named(harness, to, ownNameOf(to))} between turns${carried ? ', its conversation carried' : ', with no conversation to carry'}.`
}
