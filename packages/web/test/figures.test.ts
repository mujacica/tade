import {
  duration as durationHere,
  noSpend,
  onPlanOf as onPlanHere,
  runDuration as runDurationHere,
  runElapsed as runElapsedHere,
  type Spend,
  workedElapsed as workedElapsedHere,
} from '@tade/core'
import { describe, expect, it } from 'vitest'
import {
  agentCost,
  agentTokens,
  clockOf,
  duration,
  momentsIn,
  money,
  onPlan,
  onPlanOf,
  runDuration,
  runElapsed,
  shortClockOf,
  whenSaid,
  workedElapsed,
} from '../src/assets/figures.js'
import { ageSaid } from './uncalled-helpers.ts'

// Every way a figure on this page could be wrong rather than merely ugly.
//
// Half of this file is the **agreement** half: five of the rules in
// `figures.js` are `@tade/core`'s, copied because a browser cannot import a
// `.ts` file and this repository has no build step. The same table runs through
// both copies here, so neither can be changed without the other — the pattern
// `client.test.ts` already uses for the connection states.
//
// The other half is the drawing, and the assertions that matter are the ones
// about what the page must **not** say: never `$0.00` for a figure nobody
// recorded, never a total with a plan's equivalent added into it, never a
// figure made of some priced turns drawn as though it were complete, and never
// an age counting up against a snapshot that cannot be refreshed.

const NOW = Date.parse('2026-10-08T14:30:00.000Z')

const spend = (over: Partial<Spend> = {}): Spend => ({ ...noSpend(), ...over })

describe('the rules that are the domain’s', () => {
  it('says a span of time the way the window says it, in both copies', () => {
    for (const ms of [
      0, 999, 1000, 59_000, 60_000, 61_000, 3_600_000, 3_660_000, 86_400_000, 90_000_000,
      172_800_000,
    ]) {
      expect(duration(ms), String(ms)).toBe(durationHere(ms))
    }
    expect(duration(8 * 60_000)).toBe('8m')
    expect(duration(72 * 60_000)).toBe('1h 12m')
  })

  it('says a run’s elapsed time the same way in both copies', () => {
    for (const ms of [0, 4_000, 252_000, 3_660_000, 90_000_000]) {
      expect(runDuration(ms), String(ms)).toBe(runDurationHere(ms))
    }
    const run = { since: 1_000, until: null }
    expect(runElapsed(run, 253_000, null)).toBe(runElapsedHere(run, 253_000, null))
    expect(runElapsed(run, 253_000, null)).toBe(252_000)
    expect(runElapsed(run, null, 161_000)).toBe(runElapsedHere(run, null, 161_000))
    expect(runElapsed(run, null, 161_000)).toBe(160_000)
    expect(runElapsed(run, null, null)).toBeNull()
    expect(runDuration(252_000)).toBe('4m 12s')
    expect(runDuration(3_660_000)).toBe('1h 01m')
  })

  it('says what a task has worked the same way in both copies', () => {
    const ended = { ms: 2_004_000, unknown: false, since: null }
    expect(workedElapsed(ended, NOW)).toBe(workedElapsedHere(ended, NOW))
    expect(workedElapsed(ended, NOW)).toBe(2_004_000)
    const turning = { ms: 60_000, unknown: false, since: NOW - 252_000 }
    expect(workedElapsed(turning, NOW)).toBe(workedElapsedHere(turning, NOW))
    expect(workedElapsed(turning, NOW)).toBe(312_000)
    const unknown = { ms: 0, unknown: true, since: null }
    expect(workedElapsed(unknown, NOW)).toBeNull()
    expect(workedElapsed(null, NOW)).toBeNull()
  })

  it('names what a plan’s own estimate is worth, in both copies', () => {
    for (const one of [
      spend(),
      spend({ usdOnPlan: 2.8 }),
      spend({ usdOnPlan: 2.8, tokensOnPlanUnrated: 100 }),
    ]) {
      expect(onPlanOf(one)).toBe(onPlanHere(one))
    }
  })
})

describe('an agent row’s figures', () => {
  it('puts every token on the first line and worked time plus key-paid money on the second', () => {
    const billed = spend({ tokens: 3_500_000, usd: 0.05, usdExact: 0.05 })
    expect(agentTokens(billed)).toBe('3.5M tok')
    expect(agentCost(billed)).toBe('$0.05')
    const mixed = spend({
      tokens: 4_277_419,
      tokensOnPlan: 777_419,
      usd: 0.05,
      usdExact: 0.05,
    })
    expect(agentTokens(mixed)).toBe('4.3M tok')
    expect(agentCost(mixed)).toBe('$0.05')
    expect(agentCost(mixed, 252_000)).toBe('4m 12s · $0.05')
    expect(agentCost(mixed, 252_000, true)).toBe('≥4m 12s · $0.05')
    const planned = spend({ tokens: 95_600_000, tokensOnPlan: 95_600_000, usd: 0 })
    expect(agentTokens(planned)).toBe('95.6M tok')
    expect(agentCost(planned, 252_000)).toBe('4m 12s')
    expect(`${agentTokens(planned)} ${agentCost(planned, 252_000)}`).not.toMatch(/plan|\$/)
  })
})

describe('money', () => {
  it('is a dash and a word where nobody wrote anything down, never a nought', () => {
    // `UNRECORDED` and `$0.00` are different mornings: one is *nobody said*
    // and the other is *it was free*.
    const said = money(spend({ hasCost: false, usd: 0 }))
    expect(said.said).toBe('—')
    expect(said.why).toBe('not recorded')
    expect(said.said).not.toContain('0.00')
  })

  it('is a dash for no spend row at all', () => {
    expect(money(null).said).toBe('—')
    expect(money(undefined).said).toBe('—')
  })

  it('says a figure nobody recorded as that, never as not granted', () => {
    expect(money(spend({ hasCost: false })).why).toBe('not recorded')
    expect(money(spend({ hasCost: true, usd: 4.12 })).why).toBe('')
  })

  it('is marked wherever any part of it was estimated', () => {
    expect(money(spend({ hasCost: true, usd: 4.12, usdExact: 4.12 })).said).toBe('$4.12')
    expect(money(spend({ hasCost: true, usd: 4.12, usdEstimated: 0.41 })).said).toBe('~$4.12')
    expect(money(spend({ hasCost: true, usd: 4.12, usdEstimated: 0.41 })).mark).toBe('~')
  })

  it('tells free apart from unpriced, which is what `hasCost` is for', () => {
    // A harness that charges nothing reported nought and said so; one that
    // reported nothing said nothing. The first is a figure.
    expect(money(spend({ hasCost: true, usd: 0 })).said).toBe('$0.00')
    expect(money(spend({ hasCost: false, usd: 0 })).said).toBe('—')
  })
})

describe('a plan’s equivalent, which is in no total', () => {
  it('is nothing to say where no plan ran', () => {
    expect(onPlan(spend())).toBeNull()
    expect(onPlan(null)).toBeNull()
  })

  it('is a floor whenever some of those tokens had no rate', () => {
    const partly = onPlan(spend({ usdOnPlan: 2.8, tokensOnPlanUnrated: 880_000 }))
    expect(partly?.said).toBe('≥$2.80')
    expect(partly?.floor).toBe(true)
    const listed = onPlan(spend({ usdOnPlan: 2.8 }))
    expect(listed?.said).toBe('$2.80')
    expect(listed?.floor).toBe(false)
  })

  it('carries the sentence that keeps it out of the total', () => {
    // A subscription paid a flat fee, so nobody was charged these. The label
    // is the thing that stops somebody adding the two figures up.
    expect(onPlan(spend({ usdOnPlan: 1 }))?.why).toContain('not in the total')
  })
})

describe('an age', () => {
  it('is nothing at all for a moment that never happened', () => {
    // `0s` would be a claim that it moved just now.
    expect(ageSaid(null, NOW)).toBeNull()
    expect(ageSaid('', NOW)).toBeNull()
    expect(ageSaid('not a date', NOW)).toBeNull()
  })

  it('counts against the clock it is handed', () => {
    expect(ageSaid(new Date(NOW - 8 * 60_000).toISOString(), NOW)).toBe('8m')
  })

  it('freezes and says when it was last true', () => {
    // **The lie this whole rule exists to prevent**: an age counting up against
    // a snapshot nothing can refresh. Frozen, it is the age at the server's own
    // last word, and it carries that moment so the reader can see it is not now.
    const moved = new Date(NOW - 8 * 60_000).toISOString()
    const frozen = ageSaid(moved, NOW, true)
    expect(frozen).toContain('8m at ')
    expect(frozen).toMatch(/8m at \d\d:\d\d:\d\d/)
    // And the same input ten minutes later, against the same frozen clock, is
    // the same words: nothing about it moves while nothing can be asked.
    expect(ageSaid(moved, NOW, true)).toBe(frozen)
  })

  it('is never negative for a moment in the future', () => {
    expect(ageSaid(new Date(NOW + 60_000).toISOString(), NOW)).toBe('0s')
  })
})

describe('a clock', () => {
  it('is the server’s own instant, read in the reader’s own zone', () => {
    const at = '2026-10-08T14:30:00.000Z'
    const when = new Date(at)
    const two = (n: number) => String(n).padStart(2, '0')
    expect(clockOf(at)).toBe(
      `${two(when.getHours())}:${two(when.getMinutes())}:${two(when.getSeconds())}`,
    )
    expect(shortClockOf(at)).toBe(clockOf(at).slice(0, 5))
  })

  it('is a dash for something that is not a moment', () => {
    expect(clockOf('not a date')).toBe('—')
  })
})

describe('a moment, said on this device', () => {
  // Built on this machine's own clock, so the test holds in any zone.
  const local = (day: number, h: number, m: number) => new Date(2026, 11, day, h, m).toISOString()
  const now = new Date(2026, 11, 6, 16, 16).getTime()

  it('is how far off while it is within the hour', () => {
    expect(whenSaid(local(6, 16, 20), now)).toBe('in 4 min')
    expect(whenSaid(local(6, 16, 6), now)).toBe('10 min ago')
    expect(whenSaid(new Date(now - 20_000).toISOString(), now)).toBe('just now')
    expect(whenSaid(new Date(now + 20_000).toISOString(), now)).toBe('in a moment')
  })

  it('is the time on this clock past the hour, and the day as well on another', () => {
    expect(whenSaid(local(6, 9, 2), now)).toBe('09:02')
    expect(whenSaid(local(5, 17, 2), now)).toBe('17:02 on Sat 5 Dec')
    expect(whenSaid(new Date(2025, 0, 2, 7, 5).toISOString(), now)).toBe('07:05 on Thu 2 Jan 2025')
  })

  it('reads the instants out of a machine’s words, and leaves everything else as it was', () => {
    expect(momentsIn(`Checked ${local(5, 17, 2)}.`, now)).toBe('Checked 17:02 on Sat 5 Dec.')
    expect(momentsIn(`${local(6, 16, 6)}, did not run`, now)).toBe('10 min ago, did not run')
    expect(momentsIn('Every 10 min', now)).toBe('Every 10 min')
    expect(momentsIn('2026-12-06 15:10', now)).toBe('2026-12-06 15:10')
    expect(whenSaid('not a moment', now)).toBe('not a moment')
  })
})
