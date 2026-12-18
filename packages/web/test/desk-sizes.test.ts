import { afterEach, describe, expect, it } from 'vitest'
import { dragged, SIZES, sized, sizesIn, sizesKept } from '../src/assets/next/sizes.js'

// How far each pane may be dragged, and what is kept of it on a device: only
// sizes, each held to its bounds, so a kept value a later version tightened
// never draws a pane out of the window.

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'localStorage')
})

describe('a size', () => {
  it('is held to its bounds, and to the room the window has', () => {
    expect(sized('side', 10)).toBe(SIZES.side.min)
    expect(sized('side', 10_000)).toBe(SIZES.side.max)
    expect(sized('side', 333.4)).toBe(333)
    expect(sized('orch', 900, 400)).toBe(400)
    // Room smaller than its least is the least: a pane never goes to nothing.
    expect(sized('orch', 900, 10)).toBe(SIZES.orch.min)
    expect(sized('side', Number.NaN)).toBe(SIZES.side.start)
  })

  it('follows the pointer, and the strip the other way: up is taller', () => {
    expect(dragged('side', 280, 40)).toBe(320)
    expect(dragged('orch', 184, -40)).toBe(224)
    expect(dragged('orch', 184, 40)).toBe(144)
  })
})

describe('what a device keeps', () => {
  it('reads back only the sizes it names, each held to its bounds', () => {
    expect(sizesIn('{"side":300,"list":5,"orch":"tall","what":1}')).toEqual({
      side: 300,
      list: SIZES.list.min,
    })
    expect(sizesIn('not json')).toEqual({})
    expect(sizesIn('[1,2]')).toEqual({})
    expect(sizesIn(null)).toEqual({})
  })

  it('is nothing where the browser keeps nothing', () => {
    Reflect.set(globalThis, 'localStorage', {
      getItem: () => {
        throw new Error('private window')
      },
    })
    expect(sizesKept()).toEqual({})
  })

  it('is read from its one key', () => {
    const asked: string[] = []
    Reflect.set(globalThis, 'localStorage', {
      getItem: (key: string) => {
        asked.push(key)
        return '{"rail":80}'
      },
    })
    expect(sizesKept()).toEqual({ rail: 80 })
    expect(asked).toEqual(['tade.next.sizes'])
  })
})
