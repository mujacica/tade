import { describe, expect, it } from 'vitest'
import { SWIPE_CLOSES, swipeCloses } from '../src/assets/next/picture-view.js'

// A picture opened whole closes on a swipe down: one finger, mostly down, far
// enough. Two fingers are a pinch, which zooms it and never closes it.

describe('a picture opened whole', () => {
  it('closes on one finger pulled down far enough', () => {
    expect(swipeCloses({ down: SWIPE_CLOSES, across: 0, fingers: 1 })).toBe(true)
    expect(swipeCloses({ down: SWIPE_CLOSES - 1, across: 0, fingers: 1 })).toBe(false)
  })

  it('stays for a pinch, a swipe sideways or up', () => {
    expect(swipeCloses({ down: 300, across: 0, fingers: 2 })).toBe(false)
    expect(swipeCloses({ down: SWIPE_CLOSES, across: SWIPE_CLOSES + 1, fingers: 1 })).toBe(false)
    expect(swipeCloses({ down: -300, across: 0, fingers: 1 })).toBe(false)
  })
})
