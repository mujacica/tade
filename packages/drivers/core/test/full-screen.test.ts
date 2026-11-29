import { describe, expect, it } from 'vitest'
import { fullScreenAfter } from '../src/full-screen.ts'

describe('fullScreenAfter', () => {
  it('reads the last word the program said about the alternate screen, in any of its three modes', () => {
    expect(fullScreenAfter('\x1b[?1049h\x1b[2J', false)).toBe(true)
    expect(fullScreenAfter('\x1b[?1047h', false)).toBe(true)
    expect(fullScreenAfter('\x1b[?47h', false)).toBe(true)
    expect(fullScreenAfter('\x1b[?1000;1049h', false)).toBe(true)
    expect(fullScreenAfter('\x1b[?1049h…\x1b[?1049l$ ', false)).toBe(false)
    expect(fullScreenAfter('\x1b[?47l', true)).toBe(false)
  })

  it('leaves it where it was for output that says nothing about it', () => {
    expect(fullScreenAfter('$ ls\r\n', true)).toBe(true)
    expect(fullScreenAfter('\x1b[?2004h$ ', false)).toBe(false)
    // Neither a mode that only starts with one of the numbers, nor a public one.
    expect(fullScreenAfter('\x1b[?10490h\x1b[47h', false)).toBe(false)
  })

  it('takes a hard reset as the normal screen', () => {
    expect(fullScreenAfter('\x1b[?1049h\x1bc', false)).toBe(false)
  })
})
