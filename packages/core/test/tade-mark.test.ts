import { describe, expect, it } from 'vitest'
import {
  EMPTY_PANE,
  emptyPaneIn,
  markFrames,
  markRows,
  OPENING_PACE,
  QUIET_PACE,
  restingMark,
  turnedAt,
  untilMarkTurns,
} from '../src/tade-mark.ts'

// The one drawing of the Tade mark, which the splash, the window's empty pane
// and the away view each draw: what is held here is what they share.

describe('the Tade mark', () => {
  it('rests and turns at a pace, and every pose is a moment’s', () => {
    for (const pace of [OPENING_PACE, QUIET_PACE]) {
      expect(turnedAt(0, pace)).toBe(0)
      expect(turnedAt(pace.restMs - 1, pace)).toBe(0)
      expect(turnedAt(pace.restMs + pace.turnMs / 2, pace)).toBeCloseTo(0.5)
      expect(turnedAt(pace.restMs + pace.turnMs, pace)).toBe(0)
      expect(untilMarkTurns(0, pace)).toBe(pace.restMs)
      expect(untilMarkTurns(pace.restMs + 1, pace)).toBe(0)
    }
    // The empty pane's mostly rests: it is not asking to be looked at.
    expect(QUIET_PACE.restMs).toBeGreaterThan(QUIET_PACE.turnMs)
  })

  it('plays as a loop of poses that add up to one cycle, starting at rest', () => {
    const frames = markFrames(4, QUIET_PACE)
    expect(frames.reduce((sum, one) => sum + one.ms, 0)).toBe(QUIET_PACE.restMs + QUIET_PACE.turnMs)
    expect(frames[0]?.rows).toEqual(markRows(4))
    expect(frames[0]?.ms).toBeGreaterThanOrEqual(QUIET_PACE.restMs)
    // Two poses in a row are never the same drawing: those are run together.
    for (let i = 1; i < frames.length; i++) expect(frames[i]?.rows).not.toEqual(frames[i - 1]?.rows)
    expect(restingMark(1)).toEqual(['▄▀'])
  })

  it('says the empty pane’s words once, for every surface', () => {
    expect(EMPTY_PANE.start.label).toBe('+ New agent')
    expect(EMPTY_PANE.open.label).toBe('Open project')
    expect(emptyPaneIn('checkout')).toBe('in checkout')
  })
})
