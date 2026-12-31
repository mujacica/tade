import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, StillEvent } from '../scripts/still-dom.ts'
import { backTo, itemAt, rangeOf, spansOf, vlistOf } from '../src/assets/next/vlist.js'

// The arithmetic of the list that keeps only what is near the screen. What it
// does in a browser is `scripts/browser-desk-talk.ts`.

describe('a long list', () => {
  const heights = [10, 20, 30, 40]
  const tops = spansOf(heights)

  it('knows where each item is, and the whole height', () => {
    expect([...tops]).toEqual([0, 10, 30, 60, 100])
    expect([-5, 0, 9, 10, 59, 60, 99, 100, 999].map((y) => itemAt(tops, y))).toEqual([
      0, 0, 0, 1, 2, 3, 3, 3, 3,
    ])
    expect(itemAt(spansOf([]), 10)).toBe(0)
  })

  it('keeps what is on the screen and a little more', () => {
    expect(rangeOf(tops, 35, 10, 0)).toEqual({ first: 2, last: 2 })
    expect(rangeOf(tops, 35, 10, 20)).toEqual({ first: 1, last: 3 })
    expect(rangeOf(spansOf([]), 0, 100)).toBeNull()
  })

  it('keeps every item from the top while none has a height yet', () => {
    expect(rangeOf(spansOf([0, 0, 0]), 0, 100)).toEqual({ first: 0, last: 2 })
    expect(rangeOf(spansOf([0, 0, 10, 20]), 0, 5, 0)).toEqual({ first: 0, last: 2 })
  })

  it('finds its place again after anything came or went', () => {
    const keys = ['a', 'b', 'c']
    const now = (list: string[]) => new Map(list.map((key, at) => [key, at]))
    expect(backTo({ at: 1, off: 7 }, keys, now(['x', 'a', 'b', 'c']))).toEqual({ at: 2, off: 7 })
    // What was at the top has gone: the next one is, from its start.
    expect(backTo({ at: 1, off: 7 }, keys, now(['a', 'c']))).toEqual({ at: 1, off: 0 })
    expect(backTo({ at: 1, off: 7 }, keys, now(['x']))).toBeNull()
  })

  it('costs under 8 ms for 20,000 items, spans and range together', () => {
    const many = Array.from({ length: 20_000 }, (_, at) => 20 + (at % 90))
    const took = Array.from({ length: 15 }, (_, n) => {
      const began = performance.now()
      rangeOf(spansOf(many), 4_000 * n, 900)
      return performance.now() - began
    }).sort((a, b) => a - b)
    expect(took[7]).toBeLessThan(8)
  })
})

describe('a wheel up from the foot', () => {
  let doc: StillDocument
  beforeEach(() => {
    vi.useFakeTimers()
    doc = new StillDocument()
    doc.bounds = { '.row': { x: 0, y: 0, width: 300, height: 20 } }
    vi.stubGlobal('document', doc)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  /** Three hundred lines of 20px in a box of 200, at its foot. */
  const list = () => {
    const scroll = doc.createElement('div')
    const node = doc.createElement('div')
    let many = 300
    Object.defineProperty(scroll, 'clientHeight', { value: 200 })
    Object.defineProperty(scroll, 'scrollHeight', { get: () => many * 20 })
    const rows = vlistOf({
      scroll,
      node,
      create: () => Object.assign(doc.createElement('div'), { className: 'row' }),
      fill: () => {},
      guess: () => 20,
      keeps: () => false,
    })
    const say = (n: number) => {
      many = n
      rows.update(Array.from({ length: n }, (_, at) => ({ key: String(at) })))
    }
    say(300)
    vi.advanceTimersByTime(2_000)
    const wheel = (top: number) => {
      scroll.dispatchEvent(new StillEvent('wheel'))
      scroll.scrollTop = top
      scroll.dispatchEvent(new StillEvent('scroll'))
    }
    return { scroll, rows, say, wheel }
  }

  it('is not undone by the page being drawn again before the scroll has settled', () => {
    const { scroll, rows, say, wheel } = list()
    expect(scroll.scrollTop).toBe(5_800)
    wheel(3_300)
    say(301)
    expect(scroll.scrollTop).toBe(3_300)
    vi.advanceTimersByTime(100)
    expect([scroll.scrollTop, rows.pinned()]).toEqual([3_300, false])
  })

  it('is not undone by its box being given other room meanwhile', () => {
    const { scroll, rows, wheel } = list()
    wheel(3_300)
    rows.through(() => {})
    expect(scroll.scrollTop).toBe(3_300)
  })

  it('still follows the foot where nobody moved', () => {
    const { scroll, rows, say } = list()
    say(310)
    expect([scroll.scrollTop, rows.pinned()]).toEqual([6_000, true])
  })
})
