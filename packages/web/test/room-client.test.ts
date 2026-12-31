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
  addEventListener: Object.getOwnPropertyDescriptor(globalThis, 'addEventListener'),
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
    clientHeight: tall,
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
  // And Kenan's (31 Dec), where giving it back moved what it was judged by: the page
  // jumped several times a second and never stood still.
  describe('a home-screen app laid out short of the glass', () => {
    /**
     * A page that answers `--glass` as iOS 27.2 did in a simulator: once the document reaches the
     * glass's foot the page has the whole glass, and when it shrinks the status bar's height is
     * taken off again, each a frame later and with a resize of its own. `clientHeight` is the
     * page iOS laid out at first, whatever it answers. `answers: false` is one that never does.
     */
    function app(
      glass: number,
      page: number,
      bar: number,
      { standalone = true, answers = true, width = 390 } = {},
    ) {
      const at = phone(glass)
      const laid = { glass, page, bar, view: page, keys: 0, width }
      /** The document's height, as `desk.css` makes it. */
      const tall = () => Number.parseFloat(at.props.get('--glass') ?? `${laid.view}`)
      const { visualViewport: view } = globalThis as unknown as {
        visualViewport: { height: number } & EventTarget
      }
      const moves: string[] = []
      const window = new EventTarget()
      const settle = () => {
        const whole = answers && at.props.has('--glass') && tall() >= laid.glass
        const next = (whole ? laid.glass : laid.page) - laid.keys
        if (next === laid.view) return
        laid.view = next
        resized()
      }
      const resized = () => {
        view.height = laid.view
        view.dispatchEvent(new Event('resize'))
        window.dispatchEvent(new Event('resize'))
      }
      const { setProperty, removeProperty } = at.root.style
      at.root.style.setProperty = (name, value) => {
        setProperty(name, value)
        if (name !== '--glass') return
        moves.push(value)
        setTimeout(settle, 25)
      }
      at.root.style.removeProperty = (name) => {
        if (name === '--glass' && at.props.has(name)) {
          moves.push('none')
          setTimeout(settle, 25)
        }
        return removeProperty(name)
      }
      Object.defineProperty(at.root, 'clientHeight', { get: () => laid.page })
      const define = (name: string, value: PropertyDescriptor) =>
        Object.defineProperty(globalThis, name, { configurable: true, ...value })
      view.height = laid.view
      define('innerHeight', { get: () => laid.view })
      define('innerWidth', { get: () => laid.width })
      define('screen', { value: { width, height: glass } })
      const doc = Object.assign(new EventTarget(), {
        visibilityState: 'visible',
        body: {
          get offsetHeight() {
            return tall()
          },
        },
      })
      define('document', { value: doc })
      define('navigator', { value: { standalone } })
      define('addEventListener', { value: window.addEventListener.bind(window) })
      define('getComputedStyle', {
        value: () => ({ getPropertyValue: () => `${laid.bar}px` }),
      })
      return {
        ...at,
        laid,
        moves,
        /** Two seconds of it: thirty times what one round of the loop took. */
        stands: () => vi.advanceTimersByTime(2_000),
        /** iOS lays the page out again: the keys, a turn. */
        lays: (over: Partial<typeof laid>) => {
          Object.assign(laid, over)
          laid.view = -1
          settle()
          vi.advanceTimersByTime(2_000)
        },
        back: () => {
          doc.dispatchEvent(new Event('visibilitychange'))
          vi.advanceTimersByTime(2_000)
        },
        tall,
      }
    }

    it.each([
      [844, 47, true],
      [874, 62, true],
      [956, 62, true],
      [844, 47, false],
      [874, 62, false],
      [956, 62, false],
    ])('has the bar’s height back once on a %i glass, and stands still', (glass, bar, answers) => {
      const at = app(glass, glass - bar, bar, { answers })
      roomOn(at.root)
      at.stands()
      expect(at.moves).toEqual([`${glass}px`])
      expect(at.tall()).toBe(glass)
      expect(at.laid.view).toBe(answers ? glass : glass - bar)
    })

    it('gives way to the keys and has it back after them, once each', () => {
      const at = app(956, 894, 62)
      roomOn(at.root)
      at.stands()
      for (let round = 0; round < 3; round += 1) {
        at.moves.length = 0
        at.lays({ keys: 336 })
        expect(at.classes.has('keyboard-up')).toBe(true)
        expect(at.props.get('--room')).toBe(`${894 - 336}px`)
        at.lays({ keys: 0 })
        expect(at.classes.has('keyboard-up')).toBe(false)
        expect(at.moves).toEqual(['none', '956px'])
        expect(at.tall()).toBe(956)
      }
    })

    it('has nothing to give back on its side, and has it again upright', () => {
      const at = app(956, 894, 62, { width: 440 })
      roomOn(at.root)
      at.stands()
      for (let round = 0; round < 3; round += 1) {
        at.lays({ glass: 440, page: 440, bar: 0, width: 956 })
        expect(at.props.has('--glass')).toBe(false)
        at.lays({ glass: 956, page: 894, bar: 62, width: 440 })
        expect(at.tall()).toBe(956)
      }
      expect(at.moves).toHaveLength(7)
    })

    it('is as it was after the background, and lets go once iOS lays the page out whole', () => {
      const at = app(956, 894, 62)
      roomOn(at.root)
      at.stands()
      at.back()
      expect(at.moves).toEqual(['956px'])
      at.lays({ page: 956 })
      expect(at.props.has('--glass')).toBe(false)
      expect(at.tall()).toBe(956)
    })

    // The guard, for a phone whose every height answers: `clientHeight` too.
    it('ends a loop it was never told of, with the page as iOS lays it out', () => {
      const at = app(956, 894, 62)
      Object.defineProperty(at.root, 'clientHeight', { get: () => at.laid.view })
      roomOn(at.root)
      at.stands()
      expect(at.moves).toEqual(['956px', 'none'])
    })

    it('is never Safari’s tab, a whole page, or a window smaller than the screen', () => {
      for (const at of [
        app(956, 894, 62, { standalone: false }),
        app(956, 956, 62),
        app(1180, 700, 24),
        app(440, 440, 0),
      ]) {
        roomOn(at.root)
        at.stands()
        expect(at.props.has('--glass')).toBe(false)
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
