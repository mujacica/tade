import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import { type PlanStanding, planKey } from '../src/limits.ts'
import {
  type AccountSwap,
  swapHomesFrom,
  swappedTo,
  swapSays,
  swapsDue,
  swapsFrom,
} from '../src/swap.ts'

// `workers.swap`'s rule, pure: which sign-in is due a swap and to where, which
// swap is over, and what the journal's lines fold to.

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const RULE = { at: 90, back: true }

/** A Claude Code sign-in's standing: `used` null for one that has said nothing still true. */
function standing(
  account: string | null,
  used: number | null,
  extra: Partial<PlanStanding> = {},
): PlanStanding {
  return {
    harness: 'claude-code',
    account,
    pays: 'plan',
    windows: used === null ? [] : [{ label: '5h', used, resetsAt: NOW + HOUR }],
    at: used === null ? null : NOW - 60_000,
    cannotTell: used === null ? 'has not said how much of the plan is used yet' : null,
    ...extra,
  }
}

const work = { harness: 'claude-code', account: 'work' }

let seq = 0
function line(detail: Record<string, unknown>, task: string | null = null, at = NOW): TadeEvent {
  seq += 1
  return {
    seq,
    ts: new Date(at).toISOString(),
    type: 'account_swapped',
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  } as unknown as TadeEvent
}

function swapOf(from: string | null, to: string | null, extra: Partial<AccountSwap> = {}) {
  return new Map([
    [
      planKey('claude-code', from),
      { harness: 'claude-code', from, to, at: NOW - HOUR, until: NOW + HOUR, ...extra },
    ],
  ])
}

describe('swapsDue', () => {
  it('moves a sign-in at the threshold to the least used other one, and says when it comes back', () => {
    const due = swapsDue(
      [standing('work', 93), standing('personal', 40), standing(null, 12)],
      new Map(),
      [work],
      RULE,
      NOW,
    )
    expect(due).toHaveLength(1)
    const swap = due[0]
    if (swap?.kind !== 'swap') throw new Error('expected a swap')
    expect(swap).toMatchObject({ from: 'work', used: 93, window: '5h', until: NOW + HOUR })
    expect(swap.candidates.map((one) => one.account)).toEqual([null, 'personal'])
    const says = swapSays(swap, swap.candidates[0] as never, RULE, NOW)
    expect(says).toContain('claude-code @work has used 93% of its 5h window, past the 90%')
    expect(says).toContain('new claude-code agents run as claude-code (at 12% of its 5h)')
    expect(says).toContain('once that window resets, in 1h 0m')
  })

  it('leaves a sign-in under the threshold, one nobody uses, and one already moved', () => {
    const plans = [standing('work', 89), standing('spare', 99), standing('personal', 10)]
    expect(swapsDue(plans, new Map(), [work], RULE, NOW)).toEqual([])
    // Already swapped: nothing more to do with it until it has room again.
    const full = [standing('work', 95), standing('personal', 10)]
    expect(swapsDue(full, swapOf('work', 'personal'), [work], RULE, NOW)).toEqual([])
  })

  it('never sends work to a sign-in paid per token, as full, or itself swapped away', () => {
    const due = swapsDue(
      [
        standing('work', 95),
        standing('key', null, { pays: 'per-token' }),
        standing('busy', 91),
        standing('away', 5),
      ],
      swapOf('away', 'busy'),
      [work],
      RULE,
      NOW,
    )
    expect(due.filter((one) => one.kind === 'swap')).toEqual([])
  })

  it('goes to one that has said nothing only after every one that has room, since unknown is not room', () => {
    const due = swapsDue(
      [standing('work', 95), standing('quiet', null), standing('personal', 70)],
      new Map(),
      [work],
      RULE,
      NOW,
    )
    const swap = due[0]
    if (swap?.kind !== 'swap') throw new Error('expected a swap')
    expect(swap.candidates.map((one) => [one.account, one.used])).toEqual([
      ['personal', 70],
      ['quiet', null],
    ])
    expect(swapSays(swap, swap.candidates[1] as never, RULE, NOW)).toContain(
      'which has not said how full its plan is',
    )
  })

  it('takes a remembered reading as at least what it said', () => {
    const due = swapsDue(
      [standing('work', 92, { remembered: true }), standing('personal', 3)],
      new Map(),
      [work],
      RULE,
      NOW,
    )
    expect(due.map((one) => one.kind)).toEqual(['swap'])
  })

  it('brings work back once the window that moved it has reset, and not before', () => {
    const swaps = swapOf('work', 'personal')
    const reset = standing('work', null, {
      cannotTell: 'every window it named has started over',
      reset: [{ label: '5h', resetAt: NOW + HOUR }],
    })
    expect(
      swapsDue([standing('work', 95), standing('personal', 20)], swaps, [], RULE, NOW),
    ).toEqual([])
    expect(swapsDue([reset, standing('personal', 20)], swaps, [], RULE, NOW + HOUR)).toEqual([
      { kind: 'back', swap: swaps.get(planKey('claude-code', 'work')) },
    ])
    // A reading since the swap that says it has room is as good as the reset.
    const roomy = standing('work', 30, { at: NOW - 60_000 })
    expect(swapsDue([roomy], swaps, [], RULE, NOW).map((one) => one.kind)).toEqual(['back'])
    // A reading from before the swap says nothing about now.
    const old = standing('work', 30, { at: NOW - 2 * HOUR })
    expect(swapsDue([old], swaps, [], RULE, NOW)).toEqual([])
  })

  it('settles rather than coming back where back is off, once', () => {
    const swaps = swapOf('work', 'personal')
    const roomy = standing('work', 30)
    const rule = { at: 90, back: false }
    expect(swapsDue([roomy], swaps, [], rule, NOW).map((one) => one.kind)).toEqual(['settle'])
    const settled = swapOf('work', 'personal', { settled: true })
    expect(swapsDue([roomy], settled, [], rule, NOW)).toEqual([])
    // A settled sign-in is somewhere to go again.
    const due = swapsDue(
      [standing('work', 30), standing('personal', 96)],
      settled,
      [{ harness: 'claude-code', account: 'personal' }],
      rule,
      NOW,
    )
    const swap = due[0]
    if (swap?.kind !== 'swap') throw new Error('expected a swap')
    expect(swap.candidates.map((one) => one.account)).toEqual(['work'])
  })
})

describe('swapsFrom', () => {
  it('folds the lines into what redirects where, ending one on back', () => {
    const lines = [
      line({ harness: 'claude-code', from: 'work', to: 'personal', until: NOW + HOUR }),
      line({ harness: 'codex', from: null, to: 'spare', until: 0 }),
    ]
    const swaps = swapsFrom(lines)
    expect(swappedTo(swaps, 'claude-code', 'work')).toBe('personal')
    expect(swappedTo(swaps, 'codex', null)).toBe('spare')
    expect(swappedTo(swaps, 'claude-code', null)).toBeNull()
    const back = swapsFrom([
      ...lines,
      line({ harness: 'claude-code', from: 'work', to: 'personal', back: true }),
    ])
    expect(swappedTo(back, 'claude-code', 'work')).toBe('work')
    expect(back.size).toBe(1)
  })

  it('follows a chain, and a swap onto a sign-in ends the swap away from it, so no loop is made', () => {
    const chain = swapsFrom([
      line({ harness: 'claude-code', from: 'work', to: 'personal' }),
      line({ harness: 'claude-code', from: 'personal', to: null }),
    ])
    expect(swappedTo(chain, 'claude-code', 'work')).toBeNull()
    const settled = swapsFrom([
      line({ harness: 'claude-code', from: 'work', to: 'personal' }),
      line({ harness: 'claude-code', from: 'work', to: 'personal', settled: true }),
      line({ harness: 'claude-code', from: 'personal', to: 'work' }),
    ])
    expect(swappedTo(settled, 'claude-code', 'personal')).toBe('work')
    expect(swappedTo(settled, 'claude-code', 'work')).toBe('work')
  })

  it('reads an agent’s move apart from a sign-in’s, keeping where it came from', () => {
    const lines = [
      line({ harness: 'claude-code', from: 'work', to: 'personal' }),
      line({ harness: 'claude-code', from: 'work', to: 'personal', home: 'work' }, 'app/refunds'),
    ]
    expect(swapsFrom(lines).size).toBe(1)
    expect(swapHomesFrom(lines).get('app/refunds')).toEqual({ home: 'work', on: 'personal' })
  })
})
