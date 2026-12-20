import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { composerOf } from '../src/assets/next/composer.js'
import { frameOf } from '../src/assets/next/frame.js'
import { DRAWER_SWIPE, phoneDrawerOf } from '../src/assets/next/phone-drawer.js'
import { HOME } from '../src/assets/next/place.js'
import { HERE, tilesOf } from '../src/assets/next/rail.js'
import { NOW } from './fixtures.ts'

const KEPT = ['document', 'requestAnimationFrame', 'matchMedia', 'ResizeObserver'] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let document!: StillDocument
let phone = true

beforeEach(() => {
  phone = true
  document = new StillDocument()
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
    writable: true,
  })
  Reflect.set(globalThis, 'requestAnimationFrame', () => 0)
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    matches: query.includes('max-width: 720px') ? phone : query.includes('pointer: coarse'),
    addEventListener: () => {},
  }))
  Reflect.set(globalThis, 'ResizeObserver', undefined)
})

afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

function event(type: string, target: StillElement, over: object = {}) {
  return Object.assign(new StillEvent(type), { target }, over)
}

const places = () => [
  {
    id: HERE,
    name: 'laptop',
    kind: 'this',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 2,
    rev: null,
    verbs: [],
    projects: [],
  },
  {
    id: 'server',
    name: 'build-box',
    kind: 'server',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 1,
    rev: 4,
    verbs: [],
    projects: [],
  },
]

function view(need = 3) {
  return {
    place: HOME,
    counts: { need, queue: 0 },
    all: { need, queue: 0 },
    limits: [],
    now: NOW,
    bars: [],
    live: 'Live',
    today: null,
    outside: 0,
    machine: 'laptop',
    foot: [],
    host: null,
  }
}

function made() {
  let opened = 0
  let closed = 0
  let screened = ''
  let chosen = ''
  let drawer: ReturnType<typeof phoneDrawerOf>
  const ctx = {
    find: () => {},
    openSheet: () => {
      opened += 1
      drawer.open()
    },
    closeSheet: () => {
      closed += 1
      drawer.close()
    },
    screen: (name: string) => {
      screened = name
    },
    choose: (name: string) => {
      chosen = name
    },
  }
  const frame = frameOf(ctx)
  drawer = phoneDrawerOf(ctx)
  document.body.append(frame.top.node, drawer.node)
  frame.update(view())
  drawer.update(tilesOf(places(), HERE, 2, NOW, []))
  drawer.seat(frame.tabs.node, true)
  return {
    frame,
    drawer,
    opened: () => opened,
    closed: () => closed,
    screened: () => screened,
    chosen: () => chosen,
  }
}

describe('the phone drawer', () => {
  it('opens from the Tade mark and shows waiting there without opening it', () => {
    const at = made()
    const logo = at.frame.top.logo as StillElement
    expect(logo.classList.contains('hot')).toBe(true)
    expect(logo.getAttribute('aria-label')).toBe('Open machines and screens, 3 waiting')
    expect(at.drawer.node.open).toBe(false)
    logo.click()
    expect(at.opened()).toBe(1)
    expect(at.drawer.node.open).toBe(true)
  })

  it('puts machines above the one Agents, Inbox, Tade and Settings nav', () => {
    const at = made()
    const node = at.drawer.node as StillElement
    expect(node.querySelectorAll('.drawer-machine')).toHaveLength(2)
    expect(node.querySelector('.drawer-nav .tabs')).toBe(at.frame.tabs.node)
    expect(node.children.map((one: StillElement) => one.className)).toEqual([
      'drawer-head',
      'm-rows drawer-machines',
      'drawer-nav',
    ])
    const links = (at.frame.tabs.node as StillElement).querySelectorAll('a.tab')
    expect(links.map((one) => one.textContent)).toEqual(['Agents', 'Inbox3', 'Tade', 'Settings'])
    expect(links[1]?.querySelector('.n')?.textContent).toBe('3')
  })

  it('closes after a screen or machine is chosen', () => {
    const at = made()
    at.drawer.open()
    ;(at.frame.tabs.node.querySelectorAll('a.tab')[1] as StillElement).click()
    expect(at.screened()).toBe('you')
    expect(at.closed()).toBe(1)
    expect(at.drawer.node.hidden).toBe(true)
    at.drawer.open()
    ;(at.drawer.node.querySelectorAll('.drawer-machine')[1] as StillElement).click()
    expect(at.chosen()).toBe('server')
    expect(at.closed()).toBe(2)
  })

  it('closes on an outside press and Escape', () => {
    const at = made()
    at.drawer.open()
    at.drawer.node.dispatchEvent(event('click', at.drawer.node))
    expect(at.closed()).toBe(1)
    at.drawer.open()
    at.drawer.node.dispatchEvent(event('keydown', at.drawer.node, { key: 'Escape' }))
    expect(at.closed()).toBe(2)
  })

  it('opens on a right swipe from the left edge and closes on a left swipe', () => {
    const at = made()
    document.dispatchEvent(
      event('pointerdown', document.body, {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 4,
        clientY: 200,
      }),
    )
    document.dispatchEvent(
      event('pointermove', document.body, {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 4 + DRAWER_SWIPE,
        clientY: 200,
      }),
    )
    expect(at.drawer.node.open).toBe(true)
    const row = at.drawer.node.querySelector('.drawer-machine') as StillElement
    at.drawer.node.dispatchEvent(
      event('pointerdown', row, {
        pointerId: 2,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 240,
        clientY: 200,
      }),
    )
    at.drawer.node.dispatchEvent(
      event('pointermove', row, {
        pointerId: 2,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 240 - DRAWER_SWIPE,
        clientY: 200,
      }),
    )
    at.drawer.node.dispatchEvent(
      event('pointerup', row, {
        pointerId: 2,
        pointerType: 'touch',
        isPrimary: true,
        clientX: 240 - DRAWER_SWIPE,
        clientY: 200,
      }),
    )
    expect(at.drawer.node.open).toBe(false)
  })

  it('puts the nav back on the document above the phone breakpoint', () => {
    const at = made()
    phone = false
    at.drawer.seat(at.frame.tabs.node, false)
    expect(at.frame.tabs.node.parentNode).toBe(document.body)
    expect(at.drawer.node.querySelector('.tabs')).toBeNull()
  })
})

describe('the phone composer rules', () => {
  const css = readFileSync(
    new URL('../src/assets/next/phone.css', import.meta.url),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = (selector: string) =>
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((one) => (one[1] ?? '').trim() === selector)
      .map((one) => one[2] ?? '')
      .join('\n')

  it('draws the count as a pill beside the label, never over it', () => {
    expect(rule('.phone-drawer .tab .n')).toContain('position: static')
    expect(rule('.phone-drawer .tab .n')).toContain('border-radius: 999px')
    expect(rule('.lh-n')).toContain('border-radius: 999px')
  })

  it('has no global box on the phone Inbox and keeps it on Tade', () => {
    expect(rule('body:not(.on-talk) > .tade')).toContain('display: none')
    expect(rule('body.on-talk > .tade')).toContain('display: flex')
  })

  it('draws no second header on the phone Tade page', () => {
    expect(rule('body.on-talk > .tade > .mh')).toContain('display: none')
  })

  it('tightens the typing box and keeps its contents scrolling inside it', () => {
    expect(rule('.talk-field')).toContain('padding: 2px')
    expect(rule('.talk-field textarea')).toContain('padding: var(--s1) var(--s2)')
    expect(rule('.talk-field textarea')).toContain('overflow-y: auto')
    expect(rule('.talk-field .chips')).toContain('overflow-y: auto')
  })

  it('leaves Stop as an icon with a little space before Send', () => {
    expect(rule('.talk-row .talk-stop .btn-words')).toContain('display: none')
    expect(rule('.talk-row .talk-stop + .send')).toContain('margin-left: var(--s1)')
    const stop = composerOf(
      { ask: () => Promise.resolve({ status: 200, body: {} }), sentence: () => '' },
      { keep: () => true, send: () => {}, stop: () => Promise.resolve({ ok: true, said: '' }) },
    ).node.querySelector('.talk-stop') as StillElement
    expect(stop.getAttribute('aria-label')).toBe('Stop')
  })

  it('makes Newest a short centred overlay that takes no row', () => {
    const latest = rule('.tade > .latest')
    expect(latest).toContain('position: absolute')
    expect(latest).toContain('left: 50%')
    expect(latest).toContain('transform: translateX(-50%)')
    expect(latest).toContain('height: 24px')
    expect(latest).toContain('bottom: calc(var(--dock-h, 64px) + var(--s2))')
    expect(rule('.tade > .latest[hidden]')).toContain('display: none !important')
  })

  it('follows the visual viewport offset as well as its height', () => {
    expect(rule('.keyboard-up body')).toContain('top: var(--room-top, 0px)')
  })
})
