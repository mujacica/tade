import { AWAY_AFTER_MS } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { LAG_EVERY_MS, LAG_MS, Lag, type Stall, stalled } from '../../src/wire/lag.ts'

// The window's event loop held up, said — on beats whose times the test
// writes down, so nothing here depends on how busy the machine is.

const EVERY = 250

function lagging() {
  const said: Stall[] = []
  return { lag: new Lag((stall) => said.push(stall), EVERY), said }
}

describe('a window whose beat comes late', () => {
  it('says nothing of beats on time, or late by less than a key would feel', () => {
    const { lag, said } = lagging()
    lag.beat(0)
    lag.beat(EVERY)
    lag.beat(2 * EVERY + LAG_MS - 1)
    expect(said).toEqual([])
  })

  it('says a beat held up, from when it was due and for how long', () => {
    const { lag, said } = lagging()
    lag.beat(1_000)
    lag.beat(1_000 + EVERY + 800)
    expect(said).toEqual([{ startedAt: 1_000 + EVERY, late: 800, unsaid: 0 }])
  })

  it('says at most one a minute, counting the rest onto the next', () => {
    const { lag, said } = lagging()
    let now = 0
    lag.beat(now)
    for (let i = 0; i < 5; i++) {
      now += EVERY + LAG_MS
      lag.beat(now)
    }
    expect(said).toHaveLength(1)
    now += LAG_EVERY_MS
    lag.beat(now)
    expect(said).toHaveLength(2)
    expect(said[1]?.unsaid).toBe(4)
  })

  it('takes a machine that slept, or a clock that went back, for neither', () => {
    const { lag, said } = lagging()
    lag.beat(1_000_000)
    lag.beat(1_000_000 + AWAY_AFTER_MS)
    lag.beat(1_000)
    lag.beat(1_000 + EVERY)
    expect(said).toEqual([])
  })

  it('is reported as a span as long as the loop was held', () => {
    const spans: { op: string; startedAt?: number; end?: number }[] = []
    stalled(
      {
        report: {
          doing: (work: { op: string; startedAt?: number }) => {
            const span = { op: work.op, startedAt: work.startedAt } as {
              op: string
              startedAt?: number
              end?: number
            }
            spans.push(span)
            return {
              end: (at?: number) => {
                span.end = at
              },
            }
          },
        } as never,
      },
      { startedAt: 5_000, late: 900, unsaid: 2 },
    )
    expect(spans).toEqual([{ op: 'tade.stall', startedAt: 5_000, end: 5_900 }])
  })
})
