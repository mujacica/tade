import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { roomOn } from '../src/assets/room.js'

const NAMES = ['visualViewport', 'innerHeight', 'scrollY', 'scrollTo', 'matchMedia'] as const
const was = NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  vi.useRealTimers()
  for (const [name, kept] of was) {
    if (kept === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, kept)
  }
})

describe('the visual viewport offset above the keyboard', () => {
  it('updates height and offset on resize and scroll without moving the page', () => {
    const view = Object.assign(new EventTarget(), { height: 844, offsetTop: 0, scale: 1 })
    const scrolled: number[] = []
    Object.defineProperty(globalThis, 'visualViewport', { configurable: true, value: view })
    Object.defineProperty(globalThis, 'innerHeight', { configurable: true, value: 844 })
    Object.defineProperty(globalThis, 'scrollY', { configurable: true, value: 80, writable: true })
    Object.defineProperty(globalThis, 'scrollTo', {
      configurable: true,
      value: (_x: number, y: number) => scrolled.push(y),
    })
    Reflect.set(globalThis, 'matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
    }))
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
    roomOn(root)
    Object.assign(view, { height: 481, offsetTop: 40 })
    view.dispatchEvent(new Event('scroll'))
    vi.runAllTimers()
    expect(classes.has('keyboard-up')).toBe(true)
    expect(props.get('--room')).toBe('481px')
    expect(props.get('--room-top')).toBe('40px')
    expect(props.get('--keys')).toBe('323px')
    expect(scrolled).toEqual([80])
    expect(Reflect.get(globalThis, 'scrollY')).toBe(80)

    Object.assign(view, { height: 440, offsetTop: 96 })
    view.dispatchEvent(new Event('resize'))
    vi.runAllTimers()
    expect(props.get('--room')).toBe('440px')
    expect(props.get('--room-top')).toBe('96px')
    expect(props.get('--keys')).toBe('308px')
    expect(scrolled).toEqual([80])

    Object.assign(view, { height: 844, offsetTop: 0 })
    view.dispatchEvent(new Event('resize'))
    vi.runAllTimers()
    expect(classes.has('keyboard-up')).toBe(false)
    expect(props.has('--room')).toBe(false)
    expect(props.has('--room-top')).toBe(false)
    expect(props.has('--keys')).toBe(false)
  })
})
