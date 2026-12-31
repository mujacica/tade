import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { dockOf, standsAt } from '../src/assets/next/dock.js'
import { landingAt, landingBox, moverOf } from '../src/assets/next/dock-move.js'
import { type Dock, sizesOn, TABLET_ORCH } from '../src/assets/next/sizes.js'

// Where the orchestrator's panel stands, where a drag of it lands, and what is
// kept of both. How it looks at each place is `scripts/browser-desk-dock.ts`'s.

const KEY = 'tade.next.sizes'
let doc: StillDocument
let stored: Map<string, string>
let fits: boolean

beforeEach(() => {
  doc = new StillDocument()
  stored = new Map()
  fits = true
  vi.stubGlobal('document', doc)
  vi.stubGlobal('matchMedia', () => ({ matches: fits }))
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('removeEventListener', () => {})
  vi.stubGlobal('innerWidth', 1440)
  vi.stubGlobal('innerHeight', 900)
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

const kept = () => JSON.parse(stored.get(KEY) ?? '{}')

describe('where a drag lands', () => {
  const room = { left: 0, right: 1_000, top: 50, bottom: 850 }
  const strip = { left: 0, right: 1_000, top: 650, bottom: 850 }
  const head = { x: 60, y: 665 }

  it('is the nearest edge, once it is off the panel', () => {
    const at = (x: number, y: number) => landingAt({ x, y }, head, room, strip, 'bottom')
    expect(at(950, 300)).toBe('right')
    expect(at(50, 300)).toBe('left')
    expect(at(500, 600)).toBe('bottom')
  })

  it('is where it was while it is still over itself, however little it was moved', () => {
    expect(landingAt({ x: 70, y: 660 }, head, room, strip, 'bottom')).toBe('bottom')
    expect(landingAt({ x: 60, y: 640 }, head, room, strip, 'bottom')).toBe('bottom')
    const right = { left: 600, right: 1_000, top: 50, bottom: 850 }
    expect(landingAt({ x: 700, y: 500 }, { x: 640, y: 70 }, room, right, 'right')).toBe('right')
  })

  it('is the end it was taken to along the strip, never the one it began at', () => {
    expect(landingAt({ x: 980, y: 700 }, head, room, strip, 'bottom')).toBe('right')
    expect(landingAt({ x: 20, y: 700 }, head, room, strip, 'bottom')).toBe('bottom')
    expect(landingAt({ x: 20, y: 700 }, { x: 400, y: 665 }, room, strip, 'bottom')).toBe('left')
  })

  it('is drawn as the box it will have', () => {
    const has = { rail: 64, height: 192, width: 400 }
    expect(landingBox('bottom', room, has)).toEqual({
      left: 0,
      top: 658,
      width: 1_000,
      height: 192,
    })
    expect(landingBox('right', room, has)).toEqual({ left: 600, top: 50, width: 400, height: 800 })
    expect(landingBox('left', room, has)).toEqual({ left: 64, top: 50, width: 400, height: 800 })
  })
})

describe('where it stands', () => {
  const classes = () => ['tade-side', 'tade-left'].filter((one) => doc.body.classList.contains(one))

  it('is where it was put, and along the bottom where there is no room for that', () => {
    expect(standsAt('left', true)).toBe('left')
    expect(standsAt('left', false)).toBe('bottom')
  })

  it('gives way to a narrow window and to its own page, and returns, with the choice kept', async () => {
    stored.set(KEY, '{"orch":300,"dock":"left"}')
    const moved = vi.fn((does: () => void) => does())
    const sizes = sizesOn(doc.body)
    const head = doc.createElement('header')
    const dock = dockOf({ paint: () => dock.update(false, false) }, sizes, { head, through: moved })
    dock.update(false, false)
    // Along the bottom until its sheet is here, which it asks for without waiting for the first visit.
    expect(classes()).toEqual([])
    await vi.waitFor(() => expect(doc.querySelector('.dock-sheet')).not.toBeNull())
    doc.querySelector('.dock-sheet')?.dispatchEvent(new StillEvent('load'))
    await vi.waitFor(() => expect(classes()).toEqual(['tade-side', 'tade-left']))
    dock.update(false, false)
    // The conversation is held at its place for a move, and for nothing else.
    expect(moved).toHaveBeenCalledTimes(1)
    fits = false
    dock.update(false, false)
    expect(classes()).toEqual([])
    fits = true
    dock.update(true, false)
    expect(classes()).toEqual([])
    dock.update(false, false)
    expect(classes()).toEqual(['tade-side', 'tade-left'])
    expect(kept()).toEqual({ orch: 300, dock: 'left' })
  })

  it('asks for nothing while the first visit is drawn, where it was left along the bottom', () => {
    const head = doc.createElement('header')
    const dock = dockOf({}, sizesOn(doc.body), { head, through: (does: () => void) => does() })
    dock.update(false, false)
    expect(doc.querySelector('.dock-sheet')).toBeNull()
  })
})

describe('a tablet’s panel', () => {
  it('fits the terminal and follows a turn while its height is automatic', () => {
    vi.stubGlobal('innerWidth', 820)
    vi.stubGlobal('innerHeight', 1180)
    const sizes = sizesOn(doc.body, true)
    expect(sizes.now('orch')).toBe(280)
    vi.stubGlobal('innerWidth', 1180)
    vi.stubGlobal('innerHeight', 820)
    sizes.tabletShape(true)
    expect(sizes.now('orch')).toBe(TABLET_ORCH)
    expect(doc.body.style.getPropertyValue('--h-orch')).toBe(`${TABLET_ORCH}px`)
    sizes.tabletShape(false)
    expect(sizes.now('orch')).toBe(197)
  })

  it('does not draw a kept height small enough to put the keys over the foot', () => {
    stored.set(KEY, '{"orch":180}')
    const sizes = sizesOn(doc.body, true)
    expect(sizes.now('orch')).toBe(TABLET_ORCH)
    sizes.tabletShape(false)
    expect(sizes.now('orch')).toBe(180)
    sizes.tabletShape(true)
    expect(sizes.now('orch')).toBe(TABLET_ORCH)
  })

  it('holds a drag to the same minimum and keeps the larger height', () => {
    const sizes = sizesOn(doc.body, true)
    expect(sizes.set('orch', 180)).toBe(TABLET_ORCH)
    expect(kept().orch).toBe(TABLET_ORCH)
  })
})

describe('moving it', () => {
  function panel() {
    const said: string[] = []
    const node = doc.createElement('section')
    const head = doc.createElement('header')
    node.className = 'tade'
    node.append(head)
    for (const name of ['rail', 'bars', 'footbar']) {
      const one = doc.createElement('div')
      one.className = name
      doc.body.append(one)
    }
    doc.body.append(node)
    doc.bounds = {
      '.tade': { x: 0, y: 650, width: 1_000, height: 200 },
      '.bars': { x: 0, y: 50, width: 1_000, height: 0 },
      '.footbar': { x: 0, y: 850, width: 1_000, height: 34 },
      '.rail': { x: 0, y: 0, width: 64, height: 650 },
    }
    const sizes = sizesOn(doc.body)
    const at = { head }
    const mover = moverOf(
      { paint: () => {}, announce: (words: string) => said.push(words) },
      { head: () => at.head, sizes, at: () => sizes.dock() as Dock },
    )
    mover.update(true)
    const point = (type: string, clientX: number, clientY: number) => {
      const event = Object.assign(new StillEvent(type), { clientX, clientY, pointerId: 1 })
      event.target = head
      head.dispatchEvent(event)
    }
    const escaped = () => {
      const event = Object.assign(new StillEvent('keydown'), { key: 'Escape' })
      doc.dispatchEvent(event)
      return event
    }
    const ghost = (): StillElement | null => doc.querySelector('.dock-ghost')
    return { sizes, mover, head, at, said, point, escaped, ghost }
  }

  it('shows where it would land, and docks it there when it is let go of', () => {
    const one = panel()
    one.point('pointerdown', 60, 665)
    one.point('pointermove', 62, 666)
    expect(one.ghost()).toBeNull()
    one.point('pointermove', 950, 300)
    expect(one.ghost()?.style.getPropertyValue('left')).toBe('600px')
    expect(one.sizes.dock()).toBe('bottom')
    one.point('pointerup', 950, 300)
    expect(one.ghost()).toBeNull()
    expect(one.sizes.dock()).toBe('right')
    expect(kept().dock).toBe('right')
    expect(one.said).toEqual(['The orchestrator is on the right.'])
  })

  it('is given up by Escape, which goes no further, and moves nothing after', () => {
    const one = panel()
    one.point('pointerdown', 60, 665)
    one.point('pointermove', 950, 300)
    const event = one.escaped()
    expect([event.defaultPrevented, event.stopped]).toEqual([true, true])
    expect(one.ghost()).toBeNull()
    one.point('pointerup', 950, 300)
    expect(one.sizes.dock()).toBe('bottom')
    // And with nothing dragged, Escape is the page's own again.
    expect(one.escaped().defaultPrevented).toBe(false)
  })

  it('is by the conversation in front, once another one is', () => {
    const one = panel()
    const next = doc.createElement('header')
    one.head.parentNode?.append(next)
    one.at.head = next
    one.mover.update(true)
    expect(next.querySelector('.dock-press')).not.toBeNull()
    expect(one.head.querySelector('.dock-press')).toBeNull()
    one.point('pointerdown', 60, 665)
    one.point('pointermove', 950, 300)
    expect(one.ghost()).toBeNull()
  })

  it('is not offered where there is nowhere to move it', () => {
    const one = panel()
    one.mover.update(false)
    expect(one.head.querySelector('.dock-press')?.hidden).toBe(true)
    one.point('pointerdown', 60, 665)
    one.point('pointermove', 950, 300)
    expect(one.ghost()).toBeNull()
  })
})
