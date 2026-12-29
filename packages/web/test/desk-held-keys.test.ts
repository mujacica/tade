import { describe, expect, it } from 'vitest'
import { heldKeys } from '../src/assets/next/keys.js'

// Find is read on its first open (`find.js`), so for the moment it is on its way what is typed
// is kept for it and is never a key of the page under it — and once it is here, or could not
// come, every key is the page's again. A listener left behind swallowed every key after Find.

/** A stand-in for the window: listeners in the capture phase, and keys pressed at it. */
function windowLike() {
  const listening = new Set<(event: unknown) => void>()
  return {
    addEventListener: (_type: string, fn: (event: unknown) => void, _capture: boolean) =>
      listening.add(fn),
    removeEventListener: (_type: string, fn: (event: unknown) => void, _capture: boolean) =>
      listening.delete(fn),
    listening,
    press(key: string, more: { metaKey?: boolean; ctrlKey?: boolean } = {}) {
      const event = {
        key,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        ...more,
        prevented: false,
        stopped: false,
        preventDefault() {
          this.prevented = true
        },
        stopImmediatePropagation() {
          this.stopped = true
        },
      }
      for (const fn of listening) fn(event)
      return event
    },
  }
}

describe('the keys typed while Find is on its way', () => {
  it('keeps the words and Enter for Find, and none of them reaches the page', () => {
    const on = windowLike()
    const held = heldKeys(on)
    for (const key of 'camx') on.press(key)
    on.press('Backspace')
    on.press('e')
    on.press('r')
    on.press('a')
    expect(on.press('Enter').stopped).toBe(true)
    expect(held.stop()).toEqual({ typed: 'camera', enter: true })
  })

  it('leaves a shortcut and a key that types nothing to the page', () => {
    const on = windowLike()
    const held = heldKeys(on)
    expect(on.press('k', { metaKey: true }).prevented).toBe(false)
    expect(on.press('Escape').prevented).toBe(false)
    expect(held.stop()).toEqual({ typed: '', enter: false })
  })

  it('lets go once stopped, however often, so every key after it is the page’s', () => {
    const on = windowLike()
    const held = heldKeys(on)
    held.stop()
    held.stop()
    expect(on.listening.size).toBe(0)
    expect(on.press('f').prevented).toBe(false)
  })
})
