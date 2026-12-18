import { describe, expect, it } from 'vitest'
import { FOCUS_IN, FOCUS_OUT, focusAfter, focusBytes } from '../src/focus.ts'

describe('whether a program asked to be told it has the keyboard', () => {
  it('reads the last word about mode 1004 in its output, and a hard reset as off', () => {
    expect(focusAfter('hello', false)).toBe(false)
    expect(focusAfter('\x1b[?1004h', false)).toBe(true)
    expect(focusAfter('\x1b[?2004;1004h then \x1b[?1004l', false)).toBe(false)
    expect(focusAfter('\x1b[?1049h', true)).toBe(true)
    expect(focusAfter('\x1bc', true)).toBe(false)
    // Other modes with the same digits in them are not it.
    expect(focusAfter('\x1b[?10041h', false)).toBe(false)
  })

  it('is told the bytes a terminal sends', () => {
    expect(new TextDecoder().decode(focusBytes(true))).toBe(FOCUS_IN)
    expect(new TextDecoder().decode(focusBytes(false))).toBe(FOCUS_OUT)
  })
})
