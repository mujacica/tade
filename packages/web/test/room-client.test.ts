import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { roomOn } from '../src/assets/room.js'

// The shell fitted to the room the keyboard leaves (`room.js`), held without a
// browser: a visual viewport that shrinks as iOS's does, and the root's class
// and `--room` read back. What the shell looks like in that room is
// `scripts/browser-desk.ts`'s, at the Duo's sizes.

const KEPT = {
  visualViewport: Object.getOwnPropertyDescriptor(globalThis, 'visualViewport'),
  innerHeight: Object.getOwnPropertyDescriptor(globalThis, 'innerHeight'),
  innerWidth: Object.getOwnPropertyDescriptor(globalThis, 'innerWidth'),
  screen: Object.getOwnPropertyDescriptor(globalThis, 'screen'),
  scrollY: Object.getOwnPropertyDescriptor(globalThis, 'scrollY'),
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  getComputedStyle: Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle'),
  scrollTo: Object.getOwnPropertyDescriptor(globalThis, 'scrollTo'),
}

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  vi.useRealTimers()
  for (const [name, kept] of Object.entries(KEPT)) {
    if (kept === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, kept)
  }
})

/** A phone whose window is `tall`; `shows` says how much of it is on the glass. */
function phone(tall: number) {
  const view = Object.assign(new EventTarget(), { height: tall, offsetTop: 0, scale: 1 })
  const scrolled: number[] = []
  Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: view })
  Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: tall })
  Object.defineProperty(globalThis, 'screen', {
    configurable: true,
    value: { width: 390, height: tall },
  })
  Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0, writable: true })
  Object.defineProperty(globalThis, 'scrollTo', {
    configurable: true,
    value: (_x: number, y: number) => scrolled.push(y),
  })
  const classes = new Set<string>()
  const props = new Map<string, string>()
  const root = {
    classList: {
      toggle: (name: string, on: boolean) => {
        if (on) classes.add(name)
        else classes.delete(name)
        return on
      },
    },
    style: {
      setProperty: (name: string, value: string) => void props.set(name, value),
      removeProperty: (name: string) => {
        props.delete(name)
        return ''
      },
    },
  }
  const shows = (shown: number, over: Partial<{ offsetTop: number; scale: number }> = {}) => {
    Object.assign(view, { height: shown, offsetTop: 0, scale: 1, ...over })
    view.dispatchEvent(new Event('resize'))
    vi.runAllTimers()
  }
  return { root, classes, props, shows, scrolled }
}

describe('the room the keyboard leaves', () => {
  it('is the screen until the keyboard comes up', () => {
    const at = phone(678)
    roomOn(at.root)
    expect(at.classes.has('keyboard-up')).toBe(false)
    expect(at.props.has('--room')).toBe(false)
  })

  it('is the glass above the keyboard while it is up, and the screen again once it goes', () => {
    const at = phone(678)
    roomOn(at.root)
    at.shows(342)
    expect(at.classes.has('keyboard-up')).toBe(true)
    expect(at.props.get('--room')).toBe('342px')
    expect(at.props.get('--keys')).toBe('336px')
    at.shows(678)
    expect(at.classes.has('keyboard-up')).toBe(false)
    expect(at.props.has('--room')).toBe(false)
    expect(at.props.has('--keys')).toBe(false)
  })

  // The home-screen app on the Duo (iOS 27, `interactive-widget=resizes-content`)
  // shrinks the window with the keys as well as the glass, so the window is not
  // the screen to measure them against: the tallest it was at this width is.
  it('sees the keys where the window shrinks with them, as the home-screen app does', () => {
    const at = phone(678)
    roomOn(at.root)
    Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: 342 })
    at.shows(342)
    expect(at.classes.has('keyboard-up')).toBe(true)
    expect(at.props.get('--room')).toBe('342px')
    expect(at.props.get('--keys')).toBe('336px')
    Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: 678 })
    at.shows(678)
    expect(at.classes.has('keyboard-up')).toBe(false)
  })

  // Folding a Duo leaves `screen` the display the app opened on: the big one's 951
  // against the small one's 678 read as a keyboard that never closed.
  it('is not a keyboard when the page is on another screen than the one named', () => {
    const at = phone(678)
    Object.defineProperty(globalThis, 'innerWidth', { configurable: true, value: 466 })
    Object.defineProperty(globalThis, 'screen', {
      configurable: true,
      value: { width: 669, height: 951 },
    })
    roomOn(at.root)
    expect(at.classes.has('keyboard-up')).toBe(false)
    at.shows(342)
    expect(at.classes.has('keyboard-up')).toBe(true)
    expect(at.props.get('--keys')).toBe('336px')
    at.shows(678)
    expect(at.classes.has('keyboard-up')).toBe(false)
  })

  it('puts back a page Safari slid up to show the box', () => {
    const at = phone(466)
    roomOn(at.root)
    at.shows(257, { offsetTop: 209 })
    expect(at.scrolled).toEqual([0])
  })

  it('is not a keyboard when a toolbar takes a strip, or when the page is pinched in', () => {
    const at = phone(951)
    roomOn(at.root)
    at.shows(951 - 60)
    expect(at.classes.has('keyboard-up')).toBe(false)
    at.shows(951 / 2, { scale: 2 })
    expect(at.classes.has('keyboard-up')).toBe(false)
    expect(at.scrolled).toEqual([])
  })

  // The person's iPhone (30 Dec): 956 of glass, the page 894, the tab bar 62 too high.
  describe('a home-screen app laid out short of the glass', () => {
    function app(glass: number, page: number, bar: number, standalone = true) {
      const at = phone(glass)
      // The body is as tall as iOS lays the page out, and what it was given back (`--tall`).
      const laid = { page }
      const body = {
        get offsetHeight() {
          return laid.page + Number.parseFloat(at.props.get('--short') ?? '0')
        },
      }
      Object.defineProperty(globalThis, 'document', { configurable: true, value: { body } })
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { standalone } })
      Object.defineProperty(globalThis, 'getComputedStyle', {
        configurable: true,
        value: () => ({ getPropertyValue: () => `${bar}px` }),
      })
      return { ...at, laid }
    }

    it.each([
      [844, 47],
      [874, 62],
      [956, 62],
    ])('has the status bar’s height back on a %i glass', (glass, bar) => {
      const at = app(glass, glass - bar, bar)
      roomOn(at.root)
      expect(at.props.get('--short')).toBe(`${bar}px`)
    })

    it('gives way to the keys, and lets go once iOS lays the page out whole', () => {
      const at = app(956, 894, 62)
      roomOn(at.root)
      at.shows(560)
      expect(at.props.has('--short')).toBe(false)
      expect(at.props.get('--room')).toBe('560px')
      at.shows(894)
      expect(at.props.get('--short')).toBe('62px')
      at.shows(894)
      expect(at.props.get('--short')).toBe('62px')
      at.laid.page = 956
      at.shows(956)
      expect(at.props.has('--short')).toBe(false)
    })

    it('is never Safari’s tab, a whole page, or a window smaller than the screen', () => {
      for (const at of [
        app(956, 894, 62, false),
        app(956, 956, 62),
        app(1180, 700, 24),
        app(440, 440, 0),
      ]) {
        roomOn(at.root)
        expect(at.props.has('--short')).toBe(false)
      }
    })
  })

  it('does nothing where the browser has no visual viewport', () => {
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: undefined })
    const at = {
      classList: { toggle: () => true },
      style: { setProperty: () => {}, removeProperty: () => '' },
    }
    expect(() => roomOn(at)).not.toThrow()
  })
})
