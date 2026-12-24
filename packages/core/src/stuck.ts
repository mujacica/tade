import type { TadeEvent } from './events.ts'
import { GIVE_UP } from './give-up.ts'

// A durable agent whose saved conversation cannot be resumed, told apart from one Tade itself
// stopped.
//
// On ipax, 24 Dec 2026, `tade/roam-search`'s turns each ended in an error milliseconds after they
// began — "continue" typed, its box stopped and started again — and the journal said only
// `turn_done status: error`, so the orchestrator guessed its saved conversation was broken. It
// was not: the task had made 400 model calls, the give-up cap (`GIVE_UP`), and its box's way out
// refused every call after with words telling it to stop. A fresh conversation would have failed
// the same way, since the cap counts the task's calls and not its conversation's.
//
// So two questions, kept apart:
//
//   - **Is Tade refusing it?** Its own way out wrote `egress_refused` for a cap (`give up`) or a
//     budget since the agent last got a call through. That is never a broken conversation, never
//     healed by starting fresh, and said with what lifts it (`capOf`).
//   - **Is its conversation unusable?** Its last `STUCK_TURNS` turns each ended in an error within
//     `INSTANT_MS` of beginning, with nothing said (no `usage` between), and Tade refused nothing.
//     Then Tade starts it fresh by itself, once, and says so; a fresh start that fails the same
//     way stops and asks a person (`stuckFrom`).
//
// Pure: lines of one task's journal in, an answer out. The acting is the window's
// (`app/src/wire/stuck.ts`).

/** How many turns in a row must fail at once before a conversation is called unresumable. */
export const STUCK_TURNS = 3
/** How long after it began a turn's error counts as "at once": nothing was asked of a model. */
export const INSTANT_MS = 2_000

/** What this is decided from: a task's turns, what it spent, Tade's refusals, and its starts. */
export const STUCK_READS = [
  'turn_started',
  'turn_done',
  'usage',
  'egress_refused',
  'egress_mended',
  'calls_raised',
  'run_started',
  'box_started',
  'conversation_unresumable',
  'task_removed',
] as const

/** A refusal Tade's own way out made, that no fresh conversation lifts. */
export interface Cap {
  kind: 'calls' | 'minutes' | 'budget'
  /** What it said, in a sentence: the cap and how far it got. */
  says: string
  /** What lifts it, in a clause a person can act on. */
  fix: string
}

/** One task's answer. */
export type Stuck =
  | { kind: 'fine' }
  /** Tade is refusing its calls: said with what lifts it, never healed by starting fresh. */
  | { kind: 'capped'; cap: Cap }
  /**
   * Its conversation will not resume. `healed`: Tade already started it fresh once since it last
   * worked, so this is the fresh one failing too — a person is asked, nothing is started again.
   */
  | { kind: 'unresumable'; why: string | null; turns: number; healed: boolean }

/** The cap an `egress_refused` line is, or null for any other refusal. */
export function capOf(event: TadeEvent): Cap | null {
  if (event.type !== 'egress_refused') return null
  const d = event.detail
  if (d.why === 'give up') {
    const reached = typeof d.reached === 'number' ? d.reached : null
    const limit = typeof d.limit === 'number' ? d.limit : null
    if (d.cap === 'minutes') {
      return {
        kind: 'minutes',
        says: `this task has worked ${reached ?? 'its'} minutes${limit === null ? '' : `, and ${limit} is where Tade stops one`}`,
        fix: 'start a new task for what is left',
      }
    }
    return {
      kind: 'calls',
      says: `this task has made ${reached ?? limit ?? GIVE_UP.calls} model calls${limit === null ? '' : `, and ${limit} is where Tade stops one`}`,
      fix: 'raise its cap, or start a new task for what is left',
    }
  }
  if (d.why === 'budget') {
    const spent = typeof d.spentUsd === 'number' ? `$${d.spentUsd.toFixed(2)}` : 'its budget'
    const limit = typeof d.limitUsd === 'number' ? ` of $${d.limitUsd.toFixed(2)}` : ''
    return {
      kind: 'budget',
      says: `${String(d.level ?? 'its') === 'task' ? "this task's" : `the ${String(d.level ?? '')}`} budget${limit} is spent (${spent})`,
      fix: 'let it spend more, or start a new task for what is left',
    }
  }
  return null
}

/** A cap in one sentence, for its pane, the status, Away and the orchestrator. */
export function capSays(cap: Cap): string {
  return `Tade stopped its model calls: ${cap.says}. To go on, ${cap.fix}.`
}

/** An unresumable conversation in one sentence, with the error where there was one. */
export function stuckSays(stuck: Extract<Stuck, { kind: 'unresumable' }>): string {
  const error = stuck.why ? ` (${stuck.why})` : ''
  return `its saved conversation can't be resumed: its last ${stuck.turns} turns each failed at once${error}`
}

/**
 * Where one task stands, from its journal lines in order. A turn is "at once" where its
 * `turn_done` came within `INSTANT_MS` of its `turn_started` with no `usage` between; the newest
 * run of them, unbroken by a turn that worked, is what counts. A Tade refusal since the last call
 * that went through wins over everything: it is a cap, whatever the turns look like.
 */
export function stuckFrom(events: readonly TadeEvent[]): Stuck {
  let cap: Cap | null = null
  let began: number | null = null
  let spent = false
  let instant = 0
  let why: string | null = null
  let healed = false
  for (const event of events) {
    const at = Date.parse(event.ts)
    switch (event.type) {
      case 'usage':
      case 'egress_mended':
      case 'calls_raised':
        // A call went through, or a person lifted the cap: whatever refused it is over.
        cap = null
        spent = true
        if (event.type === 'usage') {
          instant = 0
          healed = false
        }
        break
      case 'egress_refused':
        cap = capOf(event) ?? cap
        break
      case 'turn_started':
        began = Number.isFinite(at) ? at : null
        spent = false
        break
      case 'turn_done': {
        const fast = began !== null && Number.isFinite(at) && at - began <= INSTANT_MS
        if (event.detail.status === 'error' && fast && !spent) {
          instant += 1
          const said = typeof event.detail.why === 'string' ? event.detail.why : null
          why = said ?? why
        } else if (event.detail.status !== 'aborted') {
          instant = 0
          why = null
        }
        began = null
        break
      }
      case 'conversation_unresumable':
        if (event.detail.fresh === 'started') {
          // Started fresh: its turns are counted afresh, and a second run of them is the fresh
          // one failing too.
          healed = true
          instant = 0
        }
        break
      case 'task_removed':
        return { kind: 'fine' }
    }
  }
  if (cap) return { kind: 'capped', cap }
  if (instant >= STUCK_TURNS) return { kind: 'unresumable', why, turns: instant, healed }
  return { kind: 'fine' }
}

/** How much of the last summary it can still read goes in a fresh start's brief. */
export const BRIEF_SUMMARY_MOST = 2_000

/**
 * What a fresh conversation for the same task is told first ("Start fresh"): that it is one,
 * why, what the task was for in the person's words, what is committed on its branch already, and
 * the last summary the old conversation can still give. Its context file and branch are where
 * they were, so it is pointed at them rather than told them again.
 */
export function freshBrief(facts: {
  intent: string
  why: string
  /** `git log --oneline` of the branch past its base, newest first; empty for nothing yet. */
  commits: readonly string[]
  /** The last thing the old conversation said or summarised, or null where nothing could be read. */
  summary: string | null
}): string {
  const committed =
    facts.commits.length === 0
      ? 'Nothing is committed on its branch yet.'
      : `Already committed on its branch, newest first:\n${facts.commits.map((one) => `- ${one}`).join('\n')}`
  const said = facts.summary?.trim()
  const last = said
    ? `The last thing the old conversation said:\n${said.length > BRIEF_SUMMARY_MOST ? `${said.slice(0, BRIEF_SUMMARY_MOST - 1)}…` : said}`
    : 'Nothing could be read back of what the old conversation last said.'
  return [
    `This is a fresh conversation for a task whose earlier one could not go on: ${facts.why}. The earlier conversation is kept, not lost; you start without it.`,
    `What the task is for, in the person's words: ${facts.intent}`,
    committed,
    last,
    'Read your context file and what is on your branch, work out what is left, and carry on from there. Do not start the task over.',
  ].join('\n\n')
}
