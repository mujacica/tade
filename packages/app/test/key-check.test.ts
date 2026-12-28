import { describe, expect, it } from 'vitest'
import { checkKey, keyCaps } from '../src/keys.ts'

// A key of the window's is yours to choose, within what would not cost you
// something you need.

describe('choosing a key', () => {
  it('refuses a key that types a character', () => {
    for (const key of ['a', 'space', 'shift+a', '/']) expect(checkKey(key).ok).toBe(false)
  })

  it('takes a letter for a key claimed only while it means something', () => {
    expect(checkKey('a', true).ok).toBe(true)
  })

  it('refuses the keys nothing can do without', () => {
    expect(checkKey('ctrl+c').ok).toBe(false)
    expect(checkKey('enter').ok).toBe(false)
  })

  it('allows a taken key, but says what you would lose', () => {
    const check = checkKey('ctrl+r')
    expect(check.ok).toBe(true)
    expect(check.ok && check.warning).toContain('search history')
  })

  it('has nothing to say about a free key', () => {
    expect(checkKey('f5')).toEqual({ ok: true, warning: null })
    expect(checkKey('ctrl+space')).toEqual({ ok: true, warning: null })
  })

  it('draws a combination as the caps you press', () => {
    expect(keyCaps('ctrl+space')).toEqual(['ctrl', 'space'])
    expect(keyCaps('ctrl+t')).toEqual(['ctrl', 't'])
    expect(keyCaps('f5')).toEqual(['F5'])
  })
})
