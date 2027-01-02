import { describe, expect, it } from 'vitest'
import { attentionFor, DEFAULT_ATTENTION, inQuietHours, parseQuietHours } from '../src/attention.ts'

describe('quiet hours, as a person writes them', () => {
  it('reads a range', () => {
    expect(parseQuietHours('22:00-08:00')).toEqual({ from: 22, to: 8 })
    expect(parseQuietHours('22-8')).toEqual({ from: 22, to: 8 })
  })

  it('is no quiet hours when there are none', () => {
    expect(parseQuietHours(undefined)).toBeNull()
    expect(parseQuietHours('')).toBeNull()
  })

  it('ignores what it cannot read rather than refusing to start', () => {
    // A preference, not a boundary: nobody should be locked out of their own
    // window by a typo in one.
    for (const bad of ['evening', '25:00-08:00', '22:00', 'from 10 to 2']) {
      expect(parseQuietHours(bad)).toBeNull()
    }
  })

  it('treats the same hour twice as meaning nothing', () => {
    // It would otherwise mean either always or never, and neither is what
    // anybody writing it twice intended.
    expect(parseQuietHours('22:00-22:00')).toBeNull()
  })
})

describe('the surfaces', () => {
  it('has no voice row now that voice is gone', () => {
    expect(Object.keys(DEFAULT_ATTENTION).sort()).toEqual(['push', 'tui', 'watch'])
  })

  it('puts what a person wrote over a surface’s own row', () => {
    expect(attentionFor('push', { quiet: '09:00-17:00', budget: 1 })).toMatchObject({
      budget: 1,
      quiet: { from: 9, to: 17 },
    })
    expect(attentionFor('push')).toEqual(DEFAULT_ATTENTION.push)
  })

  it('leaves push with no hourly limit and changes no other surface', () => {
    expect(DEFAULT_ATTENTION.push).toEqual({
      budget: null,
      quiet: { from: 22, to: 8 },
      focusWindowMs: 120_000,
    })
    expect(DEFAULT_ATTENTION.watch.budget).toBe(12)
    expect(DEFAULT_ATTENTION.tui.budget).toBe(0)
  })

  it('wraps quiet hours over midnight', () => {
    expect(inQuietHours({ from: 22, to: 8 }, 3)).toBe(true)
    expect(inQuietHours({ from: 22, to: 8 }, 8)).toBe(false)
    expect(inQuietHours(null, 3)).toBe(false)
  })
})
