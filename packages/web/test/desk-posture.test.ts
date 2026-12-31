import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { asideOn } from '../src/assets/next/aside.js'
import { frameOf, terminalsInDrawer } from '../src/assets/next/frame.js'
import { doneSaid } from '../src/assets/next/inbox-card.js'
import { gridOf } from '../src/assets/next/shell-grid.js'
import { contrast } from './colour.ts'

// Which way a Duo stands, asked again whenever it may have changed, and where a
// head starts on a phone. What it all looks like is `scripts/browser-desk-top.ts`'s.

afterEach(() => vi.unstubAllGlobals())

const css = (name: string) =>
  readFileSync(new URL(`../src/assets/next/${name}`, import.meta.url), 'utf8')

/** A screen that can be folded: what it says of itself, and each way it can say it changed. */
function device(nav = false) {
  const now = { screen: { width: 390, height: 844 }, top: 0, right: 0, segments: [] as object[] }
  const heard = new Map<string, Set<() => void>>()
  const hears = (from: string) => ({
    addEventListener: (name: string, does: () => void) => {
      const key = `${from} ${name}`
      heard.set(key, (heard.get(key) ?? new Set()).add(does))
    },
  })
  const window = hears('window')
  vi.stubGlobal('document', {
    ...hears('document'),
    createElement: () => ({ setAttribute: () => {} }),
    body: { append: () => {} },
  })
  vi.stubGlobal('addEventListener', window.addEventListener)
  vi.stubGlobal('navigator', { devicePosture: hears('posture') })
  vi.stubGlobal('visualViewport', hears('viewport'))
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: nav && (query.includes('max-width: 1100px') || query.includes('pointer: coarse')),
    ...hears(`(${query})`),
  }))
  vi.stubGlobal('getComputedStyle', () => ({
    paddingTop: `${now.top}px`,
    paddingLeft: '0px',
    paddingRight: `${now.right}px`,
  }))
  const say = () => {
    vi.stubGlobal('screen', now.screen)
    vi.stubGlobal('viewport', { segments: now.segments })
  }
  say()
  const classes = new Set<string>()
  const root = {
    classList: {
      toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)),
      contains: (name: string) => classes.has(name),
    },
    style: { setProperty: () => {}, removeProperty: () => {} },
  }
  return {
    now,
    classes,
    root,
    heard,
    tell: (event: string) => {
      say()
      for (const does of heard.get(event) ?? []) does()
    },
  }
}

describe('a Duo folded and opened under the page', () => {
  it.each([
    'window resize',
    'window orientationchange',
    'viewport resize',
    'posture change',
    'document visibilitychange',
  ])('is looked at again on %s, both ways', (event) => {
    const at = device()
    let changed = 0
    asideOn(at.root, () => {
      changed += 1
    })
    expect(at.classes.has('rail-right')).toBe(false)
    const first = changed
    at.now.screen = { width: 466, height: 678 }
    at.now.top = 84
    at.tell(event)
    expect([...at.classes].sort()).toEqual(['has-brow', 'rail-right'])
    expect(changed).toBe(first + 1)
    // The same shape said again paints nothing.
    at.tell(event)
    expect(changed).toBe(first + 1)
    at.now.screen = { width: 390, height: 844 }
    at.now.top = 59
    at.tell(event)
    expect([...at.classes]).toEqual([])
  })

  it('is looked at again when either query of a fold’s halves changes', () => {
    const at = device()
    asideOn(at.root)
    const halves = [...at.heard.keys()].filter((one) => one.includes('viewport-segments: 2'))
    expect(halves).toHaveLength(2)
    at.now.segments = [
      { left: 0, top: 0, width: 669 },
      { left: 0, top: 475, width: 669 },
    ]
    at.tell(halves[1] as string)
    expect(at.classes.has('rail-right')).toBe(true)
  })

  it('keeps nav-tade on an open Duo both ways up, where the navigation still has Tade', () => {
    const side = device(true)
    side.now.screen = { width: 951, height: 669 }
    side.now.segments = [
      { left: 0, top: 0, width: 475 },
      { left: 476, top: 0, width: 475 },
    ]
    side.tell('window resize')
    asideOn(side.root)
    expect(side.classes.has('rail-right')).toBe(true)
    expect(side.classes.has('nav-tade')).toBe(true)

    const upright = device(true)
    upright.now.screen = { width: 669, height: 951 }
    upright.now.segments = [
      { left: 0, top: 0, width: 669 },
      { left: 0, top: 476, width: 669 },
    ]
    upright.tell('window resize')
    asideOn(upright.root)
    expect(upright.classes.has('rail-right')).toBe(true)
    expect(upright.classes.has('nav-tade')).toBe(true)
    expect(terminalsInDrawer({ coarse: true, right: true, screen: side.now.screen })).toBe(true)
  })

  it('keeps terminals beside a tablet, but in a phone’s drawer on its side', () => {
    const tablet = device(true)
    tablet.now.screen = { width: 820, height: 1180 }
    tablet.tell('window resize')
    asideOn(tablet.root)
    expect(tablet.classes.has('nav-tade')).toBe(true)
    expect(
      terminalsInDrawer({
        coarse: true,
        right: tablet.classes.has('rail-right'),
        screen: tablet.now.screen,
      }),
    ).toBe(false)

    const phone = device(true)
    phone.now.screen = { width: 844, height: 390 }
    phone.tell('window resize')
    asideOn(phone.root)
    expect(phone.classes.has('nav-tade')).toBe(true)
    expect(
      terminalsInDrawer({
        coarse: true,
        right: phone.classes.has('rail-right'),
        screen: phone.now.screen,
      }),
    ).toBe(true)
  })

  it('never takes a phone’s own top inset for a Duo’s strip', () => {
    const at = device()
    at.now.top = 62
    asideOn(at.root)
    expect(at.classes.has('has-brow')).toBe(false)
  })
})

describe('where a head starts on a phone', () => {
  // iOS keeps every tap in the inset to itself: 27.2 gave the page none above it (31 Dec).
  it('is at the inset, never inside it, and never with more over it', () => {
    expect(css('desk.css')).toMatch(/--head: var\(--sat\);/)
    for (const [name, rule] of [
      ['side.css', 'padding: max(var(--s1), var(--head)) var(--s3) var(--s1);'],
      ['pane.css', 'padding-top: max(var(--s1), var(--head));'],
      ['agent-head.css', 'padding: var(--head) var(--s2) 0;'],
    ] as const)
      expect(css(name), name).toContain(rule)
  })

  it('stands inside the strip only on a Duo, clear of its pill', () => {
    const phone = css('phone.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const inside = [...phone.matchAll(/([^{}]*)\{[^{}]*--head: calc\(var\(--sat\) \/ 2/g)]
    expect(inside.map((one) => one[1]?.trim())).toEqual([':root.has-brow'])
    expect(phone).toContain('padding-right: max(var(--s2), calc(var(--brow) - var(--w-nav)))')
  })

  it('is the bar’s to keep where one is over a head with no top bar', () => {
    expect(css('phone.css')).toMatch(/> \.bars \{\s*padding-top: var\(--head\);/)
  })
})

describe('what a press is called, and its size under a thumb', () => {
  it('names Find by its own words, with no label over them', () => {
    vi.stubGlobal('document', new StillDocument())
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    const find = (frameOf({}).top.node as StillElement).querySelector('.find-press')
    expect(find?.getAttribute('aria-label')).toBeNull()
    expect(find?.querySelector('.btn-words')?.textContent).toBe('Find or do anything')
    // An icon alone on an open Duo, its words are clipped and never taken away.
    expect(css('frame.css')).not.toMatch(/find-press :is\(\.btn-words, kbd\)/)
  })

  it('gives a bar’s Hide this 44px on a touch screen', () => {
    expect(css('list.css')).toMatch(/pointer: coarse\) \{\s*\.note-shut \{\s*min-width: 44px;/)
  })
})

describe('dim text in a terminal', () => {
  it('is the panel’s own dim, which passes on it, and a colour a program chose is kept', () => {
    vi.stubGlobal('document', new StillDocument())
    vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '18px' }))
    const grid = gridOf({ follows: () => {}, back: () => {} })
    grid.draw(
      {
        lines: () => ['\x1b[2mdim\x1b[0m\x1b[31mred\x1b[0m'],
        first: () => 0,
        frame: () => ({ cursor: { line: 0, column: 0 }, cols: 80 }),
      },
      null,
    )
    const [dim, red] = (grid.node as StillElement).querySelectorAll('.term-row span')
    expect(dim?.getAttribute('style')).toContain('var(--term-dim)')
    expect(red?.getAttribute('style')).not.toContain('var(--term-dim)')
    const value = (name: string) =>
      css('desk.css').match(new RegExp(`${name}: (#\\w+);`))?.[1] ?? ''
    expect(contrast(value('--term-dim'), value('--term-bg'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('what an Inbox answer did, in one line', () => {
  const approval = { task: { approval: {} } }
  it('is the first thing the machine said, and always where it is for good', () => {
    const said = 'allowed bash. Tools that never ask: unset → bash.'
    expect(doneSaid({ row: approval, word: 'Always allow bash', said })).toBe(
      'Allowed bash · always',
    )
    expect(doneSaid({ row: approval, word: 'Allow once', said: 'allowed bash.' })).toBe(
      'Allowed bash',
    )
    expect(
      doneSaid({
        row: {},
        word: 'Hold',
        said: 'Answered: Hold them · Approvals: bypass → policy.',
      }),
    ).toBe('Answered: Hold them')
    expect(doneSaid({ row: {}, word: 'Left for later', said: '' })).toBe('Left for later')
  })
})
