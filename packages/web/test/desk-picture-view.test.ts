import { describe, expect, it } from 'vitest'
import {
  held,
  SWIPE_CLOSES,
  SWIPE_STEPS,
  stepTo,
  swipeCloses,
  swipeSteps,
  ZOOM_MOST,
  zoomed,
} from '../src/assets/next/picture-view.js'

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

// It zooms and pans itself, so the page under it is never zoomed: about the point under the
// fingers or the pointer, never out past fit nor in past ZOOM_MOST, and never dragged so far
// that its edge comes in past the screen's.
describe('a picture zoomed and moved', () => {
  // A picture fitted to 400 by 300 on a screen of 400 by 800.
  const room = { width: 400, height: 300, screenWidth: 400, screenHeight: 800 }
  const fit = { scale: 1, x: 0, y: 0 }

  it('zooms about the point under the fingers, which stays under them', () => {
    const at = { x: 100, y: 50 }
    const two = zoomed(fit, 2, at, room)
    expect(two.scale).toBe(2)
    // The point 100 right of the middle was at 100 and is at 100 again: the picture moved left.
    expect(two.x).toBe(-100)
  })

  it('never out past fit nor in past its most', () => {
    expect(zoomed(fit, 0.2, { x: 0, y: 0 }, room)).toEqual(fit)
    expect(zoomed(fit, 50, { x: 0, y: 0 }, room).scale).toBe(ZOOM_MOST)
  })

  it('holds a moved picture inside the screen, and in the middle where it is smaller', () => {
    // At twice, 800 wide on a 400 screen: 200 either way. 600 high on an 800 screen: none.
    expect(held({ scale: 2, x: 999, y: 999 }, room)).toEqual({ scale: 2, x: 200, y: 0 })
    expect(held({ scale: 2, x: -999, y: -5 }, room)).toEqual({ scale: 2, x: -200, y: 0 })
    expect(held({ scale: 1, x: 40, y: 40 }, room)).toEqual(fit)
  })
})

describe('one message’s pictures', () => {
  it('step on and back, never past either end', () => {
    expect(stepTo(0, 1, 3)).toBe(1)
    expect(stepTo(2, 1, 3)).toBe(2)
    expect(stepTo(0, -1, 3)).toBe(0)
    expect(stepTo(0, 1, 1)).toBe(0)
  })

  it('step on a swipe sideways at fit, and not on one mostly down or with two fingers', () => {
    expect(swipeSteps({ down: 0, across: -SWIPE_STEPS, fingers: 1 })).toBe(1)
    expect(swipeSteps({ down: 0, across: SWIPE_STEPS, fingers: 1 })).toBe(-1)
    expect(swipeSteps({ down: 0, across: SWIPE_STEPS - 1, fingers: 1 })).toBe(0)
    expect(swipeSteps({ down: 200, across: SWIPE_STEPS, fingers: 1 })).toBe(0)
    expect(swipeSteps({ down: 0, across: 200, fingers: 2 })).toBe(0)
  })
})
