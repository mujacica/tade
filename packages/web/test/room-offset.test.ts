import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { roomOn } from '../src/assets/room.js'

const NAMES = [
  'visualViewport',
  'innerHeight',
  'innerWidth',
  'screen',
  'scrollY',
  'scrollTo',
  'matchMedia',
] as const
const was = NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  vi.useRealTimers()
  for (const [name, kept] of was) {
    if (kept === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, kept)
  }
})

function rootOf() {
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
  return { root, classes, props }
}

describe('the visual viewport above the keyboard', () => {
  it('uses the glass rather than a scaled layout height, and returns the scroll to nought', () => {
    const view = Object.assign(new EventTarget(), { height: 951, offsetTop: 0, scale: 1 })
    const scrolled: number[] = []
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: view })
    Object.defineProperty(globalThis, 'innerHeight', {
      configurable: true,
      value: 1394,
      writable: true,
    })
    Object.defineProperty(globalThis, 'innerWidth', {
      configurable: true,
      value: 669,
      writable: true,
    })
    Object.defineProperty(globalThis, 'screen', {
      configurable: true,
      value: { width: 669, height: 951 },
    })
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0, writable: true })
    Object.defineProperty(globalThis, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        scrolled.push(y)
        Reflect.set(globalThis, 'scrollY', y)
        view.offsetTop = y
      },
    })
    Reflect.set(globalThis, 'matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
    }))
    const { root, classes, props } = rootOf()
    const show = (height: number, offset: number, event: string) => {
      Object.assign(view, { height, offsetTop: offset })
      Reflect.set(globalThis, 'scrollY', offset)
      view.dispatchEvent(new Event(event))
      vi.runAllTimers()
    }

    roomOn(root)
    expect(classes.has('keyboard-up')).toBe(false)
    show(523, 40, 'scroll')
    expect(classes.has('keyboard-up')).toBe(true)
    expect(props.get('--room')).toBe('523px')
    expect(props.get('--keys')).toBe('428px')
    expect(props.has('--room-top')).toBe(false)
    expect(scrolled).toEqual([0])
    expect(Reflect.get(globalThis, 'scrollY')).toBe(0)

    show(440, 96, 'resize')
    expect(props.get('--room')).toBe('440px')
    expect(props.get('--keys')).toBe('511px')
    expect(scrolled).toEqual([0, 0])

    show(951, 72, 'resize')
    expect(classes.has('keyboard-up')).toBe(false)
    expect(props.has('--room')).toBe(false)
    expect(props.has('--keys')).toBe(false)
    expect(scrolled).toEqual([0, 0, 0])
    expect(Reflect.get(globalThis, 'scrollY')).toBe(0)
  })

  it('reads the short side sideways and the long side upright, even when the screen stays physical', () => {
    const view = Object.assign(new EventTarget(), { height: 951, offsetTop: 0, scale: 1 })
    let landscape = false
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: view })
    Object.defineProperty(globalThis, 'innerHeight', {
      configurable: true,
      value: 951,
      writable: true,
    })
    Object.defineProperty(globalThis, 'innerWidth', {
      configurable: true,
      value: 669,
      writable: true,
    })
    Object.defineProperty(globalThis, 'screen', {
      configurable: true,
      value: { width: 669, height: 951 },
    })
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 0, writable: true })
    Object.defineProperty(globalThis, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => {
        Reflect.set(globalThis, 'scrollY', y)
        view.offsetTop = y
      },
    })
    Reflect.set(globalThis, 'matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)' || (query === '(orientation: landscape)' && landscape),
    }))
    const { root, classes, props } = rootOf()
    roomOn(root)

    landscape = true
    Reflect.set(globalThis, 'innerWidth', 951)
    Reflect.set(globalThis, 'innerHeight', 669)
    Object.assign(view, { height: 368, offsetTop: 72 })
    Reflect.set(globalThis, 'scrollY', 72)
    view.dispatchEvent(new Event('resize'))
    vi.runAllTimers()
    expect(classes.has('keyboard-up')).toBe(true)
    expect(props.get('--room')).toBe('368px')
    expect(props.get('--keys')).toBe('301px')

    Object.assign(view, { height: 669, offsetTop: 0 })
    view.dispatchEvent(new Event('scroll'))
    vi.runAllTimers()
    expect(classes.has('keyboard-up')).toBe(false)

    landscape = false
    Reflect.set(globalThis, 'innerWidth', 669)
    Reflect.set(globalThis, 'innerHeight', 951)
    Object.assign(view, { height: 523, offsetTop: 40 })
    view.dispatchEvent(new Event('resize'))
    vi.runAllTimers()
    expect(classes.has('keyboard-up')).toBe(true)
    expect(props.get('--room')).toBe('523px')
    expect(props.get('--keys')).toBe('428px')
  })
})
