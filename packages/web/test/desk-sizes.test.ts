import { afterEach, describe, expect, it } from 'vitest'
import {
  type Dock,
  dragged,
  roomIn,
  SIZES,
  sized,
  sizesIn,
  sizesKept,
  startIn,
} from '../src/assets/next/sizes.js'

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

describe('where one starts, where nothing is kept', () => {
  it('gives the agents more of a wide window with a mouse, and a finger the least', () => {
    const at = (width: number, fine = true) => startIn('side', { width, height: 900, fine })
    expect(at(1_101)).toBe(SIZES.side.start)
    expect(at(1_544)).toBe(340)
    expect(at(1_920)).toBe(400)
    expect(at(3_000)).toBe(400)
    // A touch screen keeps its drawer's own width, however wide.
    expect(at(1_544, false)).toBe(SIZES.side.start)
  })

  it('gives the orchestrator a quarter of the height, never less than it had nor much more', () => {
    const at = (height: number) => startIn('orch', { width: 1_544, height, fine: true })
    expect(at(700)).toBe(SIZES.orch.start)
    expect(at(1_034)).toBe(248)
    expect(at(1_600)).toBe(280)
    expect(startIn('rail', { width: 1_544, height: 1_034, fine: true })).toBe(SIZES.rail.start)
  })
})

describe('the room there is for one', () => {
  const has = { width: 1_440, height: 900, rail: 64, column: 280, panel: 400 }
  const at = (name: string, dock: Dock, over = {}) => roomIn(name, { ...has, ...over, dock })

  it('leaves the pane its width, and what the strip is under its height', () => {
    expect(at('orch', 'bottom')).toBe(900 - 240 - 96)
    expect(at('side', 'bottom')).toBe(1_440 - 64 - 360)
    expect(at('rail', 'bottom')).toBe(Number.POSITIVE_INFINITY)
  })

  it('is shared with the column beside the pane, at a side', () => {
    expect(at('orchw', 'right')).toBe(1_440 - 64 - 420 - 280)
    expect(at('orchw', 'left')).toBe(at('orchw', 'right'))
    // A screen of its own has no column, and the panel has its room.
    expect(at('orchw', 'right', { column: 0 })).toBe(1_440 - 64 - 420)
    expect(at('side', 'right')).toBe(1_440 - 64 - 420 - 400)
  })

  it('takes from the panel before the column, and from neither past its least', () => {
    const small = { width: 1_101, column: 280 }
    expect(sized('orchw', 400, at('orchw', 'right', small))).toBe(337)
    expect(sized('side', 280, at('side', 'right', small))).toBe(280)
    expect(sized('orchw', 400, at('orchw', 'right', { width: 1_101, column: 400 }))).toBe(320)
    expect(at('side', 'right', { width: 1_101, column: 400 })).toBe(297)
  })
})

describe('a panel at a side', () => {
  it('is dragged by the edge toward the pane, so which way is wider is the side’s', () => {
    expect(dragged('orchw', 400, -40, undefined, true)).toBe(440)
    expect(dragged('orchw', 400, 40, undefined, false)).toBe(440)
  })
})

describe('what a device keeps', () => {
  it('has where the panel is beside its two sizes, and reads what was kept before there was one', () => {
    expect(sizesIn('{"orch":300,"dock":"left","orchw":5000}')).toEqual({
      orch: 300,
      dock: 'left',
      orchw: SIZES.orchw.max,
    })
    expect(sizesIn('{"orch":300,"side":300}')).toEqual({ orch: 300, side: 300 })
    // ⌘J folded the panel to a bar: kept as `true` alone, and its size kept beside it.
    expect(sizesIn('{"orch":300,"folded":true}')).toEqual({ orch: 300, folded: true })
    expect(sizesIn('{"folded":"yes"}')).toEqual({})
    for (const dock of ['"bottom"', '"top"', '3', 'null'])
      expect(sizesIn(`{"dock":${dock}}`)).toEqual({})
  })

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
