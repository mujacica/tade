import { describe, expect, it } from 'vitest'
import {
  HISTORY_HELD_MOST,
  type HistoryPage,
  heldOf,
  joined,
  olderQuery,
  pageOf,
  withNewest,
  withOlder,
} from '../src/server-history.ts'

// The pages of an agent's history on a server, put together by their events'
// numbers: read back at the top, the newest put on at the bottom, and never a
// gap drawn as if the two touched.

const event = (n: number) => ({ n, kind: 'reply', text: { words: `said ${n}`, more: 0 } })

/** The page of `record` holding events `from` to `to`, with what is before it. */
function page(from: number, to: number, record = 'R'): HistoryPage {
  const events = Array.from({ length: to - from + 1 }, (_, at) => event(from + at))
  return { record, events, earlier: from > 1 ? from : null }
}

const numbers = (held: { events: readonly { n: number }[] }) => held.events.map((one) => one.n)

describe('an agent’s history on a server, page by page', () => {
  it('reads a page and asks for the one before by its record and number', () => {
    const body = JSON.stringify({
      v: 1,
      record: 'R',
      events: [event(5), { kind: 'x' }],
      earlier: 5,
    })
    expect(pageOf(body)).toEqual({ record: 'R', events: [event(5)], earlier: 5 })
    expect(pageOf('not json')).toBeNull()
    expect(pageOf(JSON.stringify({ events: [] }))).toBeNull()
    expect(pageOf(null)).toBeNull()
    expect(new URLSearchParams(olderQuery('R', 5)).get('before')).toBe('5')
    expect(new URLSearchParams(olderQuery('R', 5)).get('record')).toBe('R')
  })

  it('puts older pages in front until the start, where nothing is before', () => {
    let held = heldOf(page(21, 30))
    held = withOlder(held, page(11, 20))
    held = withOlder(held, page(1, 10))
    expect(numbers(held)).toEqual(Array.from({ length: 30 }, (_, at) => at + 1))
    expect(held.earlier).toBeNull()
    // A page of another record is not this history's.
    expect(withOlder(held, page(1, 5, 'other'))).toBe(held)
  })

  it('puts the newest on after what is held, the same page again changing nothing', () => {
    const held = heldOf(page(1, 10))
    const again = withNewest(held, page(1, 10))
    expect(again).toEqual({ held, gap: null })
    // The same page read again, as new objects, is still the same history.
    expect(withNewest(held, JSON.parse(JSON.stringify(page(1, 10)))).held).toBe(held)
    const on = withNewest(held, page(5, 14))
    expect(on.gap).toBeNull()
    expect(numbers(on.held)).toEqual(Array.from({ length: 14 }, (_, at) => at + 1))
    expect(on.held.earlier).toBeNull()
  })

  it('says where a gap is when the newest has moved past a page, and fills it page by page', () => {
    const held = heldOf(page(1, 10))
    const newest = page(26, 35)
    const first = withNewest(held, newest)
    expect(first).toEqual({ held, gap: 26 })
    const nearer = joined(page(16, 25), newest)
    expect(withNewest(held, nearer).gap).toBe(16)
    const met = withNewest(held, joined(page(6, 15), nearer))
    expect(met.gap).toBeNull()
    expect(numbers(met.held)).toEqual(Array.from({ length: 35 }, (_, at) => at + 1))
  })

  it('starts again from a page of another record', () => {
    const held = heldOf(page(1, 10))
    const other = withNewest(held, page(1, 3, 'S'))
    expect(other.gap).toBeNull()
    expect(other.held.record).toBe('S')
    expect(numbers(other.held)).toEqual([1, 2, 3])
  })

  it('holds no more than it keeps: older pages stop, and the oldest go as the newest come', () => {
    const most = HISTORY_HELD_MOST
    const full = heldOf(page(101, 100 + most))
    expect(withOlder(full, page(1, 100))).toBe(full)
    expect(JSON.parse(full.read.body ?? '').full).toBe(true)
    const grown = withNewest(full, page(most, most + 150))
    expect(grown.held.events.length).toBe(most)
    expect(grown.held.events.at(-1)?.n).toBe(most + 150)
    expect(grown.held.earlier).toBe(grown.held.events[0]?.n)
  })
})
