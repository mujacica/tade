import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { composerOf } from '../src/assets/next/composer.js'
import {
  ASIDE_PX,
  asideOf,
  foldScreen,
  frameOf,
  railRight,
  terminalsInDrawer,
} from '../src/assets/next/frame.js'
import { DRAWER_SWIPE, FOOT, MORE, phoneDrawerOf } from '../src/assets/next/phone-drawer.js'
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
    live: '',
    today: null,
    outside: 0,
    machine: 'laptop',
    foot: [],
    background: [],
    host: null,
  }
}

function made() {
  let opened = 0
  let closed = 0
  let screened = ''
  let chosen = ''
  let talked: unknown[] = []
  let drawer: ReturnType<typeof phoneDrawerOf>
  const ctx = {
    find: () => {},
    place: () => HOME,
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
    talkOn: (...at: unknown[]) => {
      talked = at
    },
  }
  const frame = frameOf(ctx)
  drawer = phoneDrawerOf(ctx)
  document.body.append(frame.top.node, drawer.node)
  frame.update(view())
  drawer.update(tilesOf(places(), HERE, 2, NOW, []), '', undefined, {
    count: 2,
    shown: true,
  })
  drawer.screens(frame.drawerTabs.node)
  return {
    frame,
    drawer,
    opened: () => opened,
    closed: () => closed,
    screened: () => screened,
    chosen: () => chosen,
    talked: () => talked,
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

  it('puts machines above Inbox, Threads, To-do, Agents, Tade and Terminals, then Usage and Settings at its foot, and no projects: they are along the top', () => {
    const at = made()
    const node = at.drawer.node as StillElement
    expect(node.querySelectorAll('.drawer-machine')).toHaveLength(2)
    expect(node.querySelector('.drawer-nav .tabs')).toBe(at.frame.drawerTabs.node)
    expect(node.children.map((one: StillElement) => one.className)).toEqual([
      'drawer-head',
      'drawer-body',
    ])
    const body = node.querySelector('.drawer-body')!
    expect(body.children.map((one: StillElement) => one.className)).toEqual([
      'm-rows drawer-machines',
      'drawer-nav',
      'drawer-foot',
    ])
    // Nothing under the six places but Documents, Usage, Extensions and Settings: Automations and Branches
    // are the Agents side's, Proposed work the Inbox's (asked for by the person, 30 Dec).
    expect(MORE.every((view) => FOOT.some((one) => one.view === view))).toBe(true)
    expect(node.querySelector('.drawer-more')).toBeNull()
    const foot = node.querySelectorAll('.drawer-foot a')
    expect(foot.map((one) => one.textContent)).toEqual([
      'Documents',
      'Usage',
      'Extensions',
      'Settings',
    ])
    expect(foot.map((one) => one.getAttribute('href'))).toEqual([
      '/?v=docs',
      '/?v=usage',
      '/?v=extensions',
      '/?v=settings',
    ])
    const links = (at.frame.drawerTabs.node as StillElement).querySelectorAll('a.tab')
    expect(links.map((one) => one.textContent)).toEqual([
      'Inbox 3',
      'Threads ',
      'To-do ',
      'Agents ',
      'Tade ',
      'Terminals 2',
    ])
    expect(links[0]?.querySelector('.n')?.textContent).toBe('3')
    expect(links[5]?.querySelector('.ic')?.getAttribute('class')).toContain('ic')
    expect(links[5]?.querySelector('.n')?.getAttribute('class')).toBe('n terminal-count')
  })

  it('lights Settings at the drawer’s foot on every screen that is a setting, and Usage on its own', () => {
    const at = made()
    const foot = () =>
      (at.drawer.node as StillElement)
        .querySelectorAll('.drawer-foot a')
        .map((one) => one.getAttribute('aria-current'))
    at.drawer.update([], 'settings')
    expect(foot()).toEqual([null, null, null, 'page'])
    at.drawer.update([], 'setup')
    expect(foot()).toEqual([null, null, null, 'page'])
    at.drawer.update([], 'usage')
    expect(foot()).toEqual([null, 'page', null, null])
    at.drawer.update([], 'docs')
    expect(foot()).toEqual(['page', null, null, null])
    at.drawer.update([], 'extensions')
    expect(foot()).toEqual([null, null, 'page', null])
    at.drawer.update([], 'schedules')
    expect(foot()).toEqual([null, null, null, null])
    // Groups, Projects and Accounts are Settings', with no link of their own.
    for (const own of ['groups', 'links', 'accounts']) {
      at.drawer.update([], own)
      expect(foot(), own).toEqual([null, null, null, 'page'])
    }
  })

  it('draws a machine and its orchestrators as one box, and a lone one as a press on it', () => {
    const at = made()
    const tade = (place: string, id: string | null, name: string, on = false) => ({
      id,
      name,
      place,
      tone: 1,
      mono: name[0],
      on,
      href: '/?v=tade',
    })
    const [here, server] = tilesOf(places(), HERE, 2, NOW, [])
    at.drawer.update([
      {
        ...here,
        tades: [tade(HERE, null, 'Tade'), tade(HERE, 'northwind', 'Northwind', true)],
        talk: null,
      },
      { ...server, tades: [], talk: tade('server', null, 'Tade') },
    ])
    const boxes = (at.drawer.node as StillElement).querySelector('.drawer-machines')!.children
    expect(
      boxes.map((box: StillElement) =>
        box.querySelectorAll('.m-words').map((one) => one.textContent),
      ),
    ).toEqual([
      [expect.stringContaining('laptop'), 'Tade', 'Northwind'],
      [expect.stringContaining('build-box')],
    ])
    expect(boxes.map((box: StillElement) => box.classList.contains('on'))).toEqual([true, false])
    // The open one is marked with more than its colour.
    expect(boxes[0]!.querySelectorAll('.tade-open').map((one) => one.hidden)).toEqual([true, false])
    boxes[0]!.querySelectorAll('.drawer-tade')[1]?.click()
    expect(at.talked()).toEqual([HERE, 'northwind'])
    expect(at.closed()).toBe(1)
    boxes[1]!.querySelector('.machine-talk')?.click()
    expect(at.talked()).toEqual(['server', null])
    expect(at.closed()).toBe(2)
  })

  it('never draws a 0 on a screen: only a count that is not nought', () => {
    const at = made()
    at.frame.update(view(0))
    at.drawer.update([], '', undefined, { count: 0, shown: true })
    for (const [nav, counts] of [
      [at.frame.tabs.node, 5],
      [at.frame.drawerTabs.node, 6],
    ] as const) {
      expect((nav as StillElement).querySelectorAll('.n').map((one) => one.textContent)).toEqual(
        Array(counts).fill(''),
      )
      expect((nav as StillElement).querySelectorAll('a.tab')[0]?.getAttribute('aria-label')).toBe(
        'Inbox',
      )
    }
  })

  it('opens the machine’s one Terminals list after Tade, and hides the row on a desk or tablet', () => {
    const at = made()
    const row = (at.frame.drawerTabs.node as StillElement).querySelector(
      '.drawer-terminals',
    ) as StillElement
    expect(row.hidden).toBe(false)
    expect(row.getAttribute('href')).toBe('/?v=terminals&list=1')
    expect(row.getAttribute('aria-label')).toBe('Terminals 2')
    const held = event('click', row, { metaKey: true })
    row.dispatchEvent(held)
    expect(held.defaultPrevented).toBe(false)
    expect(at.screened()).toBe('')
    row.click()
    expect(at.screened()).toBe('terminals')
    expect(at.closed()).toBe(1)
    expect((at.frame.tabs.node as StillElement).querySelector('.drawer-terminals')).toBeNull()

    at.drawer.update([], 'terminals', undefined, { count: 0, shown: true })
    expect(row.querySelector('.n')?.textContent).toBe('')
    expect((row.querySelector('.n') as StillElement).hidden).toBe(true)
    expect(row.getAttribute('aria-label')).toBe('Terminals')
    expect(row.getAttribute('aria-current')).toBe('page')

    at.drawer.update([], 'agents', undefined, { count: 2, shown: false })
    expect(row.hidden).toBe(true)
    expect(row.getAttribute('aria-current')).toBeNull()
  })

  it('keeps the same five down the right, and Groups, Projects and Accounts off it: they are Settings’', () => {
    const at = made()
    const links = (at.frame.tabs.node as StillElement).querySelectorAll('a.tab')
    expect(links.map((one) => one.textContent)).toEqual([
      'Inbox 3',
      'Threads ',
      'To-do ',
      'Agents ',
      'Tade ',
    ])
    expect(at.frame.tabs.node).not.toBe(at.frame.drawerTabs.node)
  })

  it('has Extensions then Settings at the foot bar’s end, each lit on its own pages', () => {
    const at = made()
    const foot = at.frame.foot.node as StillElement
    const gear = at.frame.foot.gear as StillElement
    const plug = at.frame.foot.plug as StillElement
    // Together at its end, Extensions then Settings: the desk's foot bar keeps this same pair.
    expect(foot.querySelectorAll('.fb-set')).toEqual([plug, gear])
    expect(foot.children.at(-1)?.children).toEqual([plug, gear])
    expect(plug.getAttribute('href')).toBe('/?v=extensions')
    expect(gear.getAttribute('href')).toBe('/?v=settings')
    expect([plug, gear].map((one) => one.getAttribute('aria-label'))).toEqual([
      'Extensions',
      'Settings',
    ])
    // Named, with nothing that pops up over the foot.
    expect([plug, gear].map((one) => one.getAttribute('title'))).toEqual([null, null])
    for (const [lit, now] of [
      ['gear', 'settings'],
      ['gear', 'groups'],
      ['gear', 'links'],
      ['gear', 'accounts'],
      ['plug', 'extensions'],
      [null, 'usage'],
      [null, 'agents'],
    ] as const) {
      at.frame.update({ ...view(), place: { ...HOME, view: now } })
      for (const [name, one] of [
        ['gear', gear],
        ['plug', plug],
      ] as const) {
        expect(one.getAttribute('aria-current'), `${name} on ${now}`).toBe(
          lit === name ? 'page' : null,
        )
        expect(one.classList.contains('on'), `${name} on ${now}`).toBe(lit === name)
      }
    }
  })

  it('sends Agents back where the agents were left, and the rest to their own screens', () => {
    const at = made()
    const left = '/?v=agents&j=parcel-api&t=parcel-api/refill-limiter'
    at.frame.update({ ...view(), agentsAt: left })
    const links = (at.frame.tabs.node as StillElement).querySelectorAll('a.tab')
    expect(links.map((one) => one.getAttribute('href'))).toEqual([
      '/',
      '/?v=threads',
      '/?v=todos&at=*',
      left,
      '/?v=tade',
    ])
    at.frame.update({ ...view(), agentsAt: null })
    expect(links[3]?.getAttribute('href')).toBe('/?v=agents')
  })

  it('closes after a screen or machine is chosen', () => {
    const at = made()
    at.drawer.open()
    ;(at.frame.drawerTabs.node.querySelectorAll('a.tab')[0] as StillElement).click()
    expect(at.screened()).toBe('you')
    expect(at.closed()).toBe(1)
    expect(at.drawer.node.hidden).toBe(true)
    at.drawer.open()
    ;(at.drawer.node.querySelectorAll('.drawer-machine')[1] as StillElement).click()
    expect(at.chosen()).toBe('server')
    expect(at.closed()).toBe(2)
  })

  it('says this machine’s free disk under its name, and nothing where it was not read', () => {
    const at = made()
    at.drawer.update(tilesOf(places(), HERE, 2, NOW, []), '', '412 GB free')
    const rows = (at.drawer.node as StillElement).querySelectorAll('.drawer-machine')
    const subs = rows.map((one) => one.querySelector('.sub')?.textContent)
    // What goes first where it does not fit is last: what the badge counts, then the kind.
    expect(subs[0]).toBe('idle · 412 GB free · 2 need you · this machine')
    // A node a part, so the stylesheet drops them whole, and all of it stays in the row's words.
    expect(rows[0]?.querySelectorAll('.line-part').map((one) => one.textContent)).toEqual([
      'idle',
      ' · 412 GB free',
      ' · 2 need you',
      ' · this machine',
    ])
    expect(rows[0]?.title).toBe('laptop · idle · 412 GB free · 2 need you · this machine')
    expect(subs[1]).not.toMatch(/free/)
    // Named by what it shows, so what is said is what is seen (axe's label-content-name-mismatch).
    expect(rows[0]?.getAttribute('aria-label')).toBeNull()
    expect(rows[0]?.textContent).toContain('412 GB free')
    at.drawer.update(tilesOf(places(), HERE, 2, NOW, []), '')
    const row = (at.drawer.node as StillElement).querySelector('.drawer-machine')
    expect(row?.querySelector('.sub')?.textContent).not.toMatch(/free/)
    expect(row?.textContent).not.toContain('free')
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

  it('draws the count beside the label with the standard button radius', () => {
    expect(rule('.phone-drawer .tab .n')).toContain('position: static')
    expect(rule('.phone-drawer .tab .n')).toContain('border-radius: var(--r)')
    expect(rule('.lh-n')).toContain('border-radius: var(--r)')
  })

  // A padding is no edge to what scrolls in it: rows passed under the home indicator.
  it('scrolls the drawer inside its padding, never the drawer itself', () => {
    expect(rule('.over.phone-drawer')).toContain('var(--sab)')
    expect(rule('.over.phone-drawer')).not.toContain('overflow')
    expect(rule('.drawer-body')).toContain('overflow-y: auto')
    expect(rule('.drawer-body')).toContain('min-height: 0')
  })

  it('has no global box on the phone Inbox and keeps the box on Tade', () => {
    // The collapsed line beside the navigation is held by desk-orchestrator-nav.test.ts.
    expect(rule('body.on-talk > .tade')).toContain('display: flex')
  })

  it('draws no second header on the phone Tade page', () => {
    expect(rule('body.on-talk > .tade > .mh')).toContain('display: none')
  })

  it('tightens the typing box and keeps its contents scrolling inside it', () => {
    expect(rule('.talk-field')).toContain('padding: 2px')
    // Centred by `.composer`'s one rule (`pane.css`), never a second one here.
    expect(rule('.talk-field textarea')).not.toContain('padding:')
    expect(rule('.talk-field textarea')).not.toContain('min-height')
    expect(rule('.talk-field textarea')).toContain('overflow-y: auto')
    expect(rule('.talk-field .chips')).toContain('overflow-y: auto')
  })

  // Amir's phone, keys up: the dock's cap left the box one line tall and three
  // lines typed drawn out of its border. The box keeps its row; the words scroll
  // inside a cap that follows the room above the keys, and start by the clip.
  it('never draws what is typed outside the box, keys up', () => {
    expect(rule('.talk-field')).toContain('flex: none')
    expect(rule('.talk-field textarea')).toContain('var(--room, 100dvh)')
    expect(rule('.talk-clip + textarea')).toContain('padding-left: 0')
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

  it('makes Newest a centred overlay a thumb high that takes no row', () => {
    const latest = rule('.tade > .latest')
    expect(latest).toContain('position: absolute')
    expect(latest).toContain('left: 50%')
    expect(latest).toContain('transform: translateX(-50%)')
    expect(latest).toContain('height: var(--tap)')
    expect(latest).toContain('bottom: calc(var(--dock-h, 64px) + var(--s2))')
    expect(rule('.tade > .latest[hidden]')).toContain('display: none !important')
  })

  it('keeps the frame at the top while the visual viewport changes', () => {
    expect(rule('.keyboard-up body')).toContain('top: 0')
    expect(rule('.keyboard-up body')).not.toContain('--room-top')
  })
})

describe('a strip down the right the screen links may stand in', () => {
  it('is a right inset wider than the left by enough to hold them', () => {
    expect(asideOf({ left: 0, right: 0 })).toBe(0)
    // A phone on its side: both insets alike, so neither is a strip.
    expect(asideOf({ left: 47, right: 47 })).toBe(0)
    expect(asideOf({ left: 0, right: ASIDE_PX - 1 })).toBe(0)
    expect(asideOf({ left: 0, right: 70 })).toBe(70)
  })

  it('is a narrow second segment beside the page, never a fold’s other half', () => {
    const page = { left: 0, top: 0, width: 360 }
    expect(asideOf({ segments: [page, { left: 360, top: 0, width: 72 }] })).toBe(72)
    expect(asideOf({ segments: [page, { left: 380, top: 0, width: 360 }] })).toBe(0)
    expect(asideOf({ segments: [page, { left: 0, top: 400, width: 72 }] })).toBe(0)
  })
})

// Amir (29 Dec): the menu on a Duo to the right, kept down on normal phones. A
// Duo closed and a large phone are the same width, so it is what the browser
// says of the screen that tells them apart, never the width.
describe('whether the screens stand down the right on a narrow screen', () => {
  it('does on a Duo closed: its strip down the right', () => {
    expect(railRight(asideOf({ left: 0, right: 80 }))).toBe(true)
  })

  it('does on a Duo held upright: its two screens one above the other', () => {
    const upright = [
      { left: 0, top: 0, width: 669 },
      { left: 0, top: 475, width: 669 },
    ]
    expect(railRight(asideOf({ segments: upright }), upright)).toBe(true)
  })

  // iOS says no segments and no inset on a Duo (27.2), and after a fold `screen` can
  // still be the other display's (30 Dec: folded, it kept a phone's bottom bar).
  it('does on a Duo by its screen’s own shape, whichever of its two the browser names', () => {
    for (const screen of [
      { width: 466, height: 678 },
      { width: 669, height: 951 },
      { width: 951, height: 669 },
    ])
      expect(railRight(0, [], screen)).toBe(true)
    for (const [width, height] of [
      [375, 667],
      [390, 844],
      [440, 956],
      [844, 390],
      [744, 1133],
      [1440, 900],
    ] as const)
      expect(foldScreen({ width, height }), `${width} × ${height}`).toBe(false)
  })

  it('does not on a phone, either way up, nor on a fold’s halves side by side', () => {
    expect(railRight(asideOf({ left: 0, right: 0 }))).toBe(false)
    expect(railRight(asideOf({ left: 47, right: 47 }))).toBe(false)
    expect(railRight(0, [{ left: 0, top: 0, width: 390 }])).toBe(false)
    const flat = [
      { left: 0, top: 0, width: 475 },
      { left: 475, top: 0, width: 475 },
    ]
    expect(railRight(asideOf({ segments: flat }), flat)).toBe(false)
  })
})

describe('where Terminals lives', () => {
  it('is in the drawer on a phone and a Duo closed, in either orientation', () => {
    // iOS can report no inset and no segments even on the Duo; the short edge still says pocket.
    for (const screen of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
      { width: 466, height: 678 },
      { width: 678, height: 466 },
      { width: 669, height: 951 },
      { width: 951, height: 669 },
    ])
      expect(terminalsInDrawer({ coarse: true, right: false, screen })).toBe(true)
  })

  it('is beside the orchestrator on an iPad in either orientation and on a wide fine-pointer desk', () => {
    for (const screen of [
      { width: 744, height: 1133 },
      { width: 820, height: 1180 },
      { width: 1180, height: 820 },
      { width: 1440, height: 900 },
    ])
      expect(terminalsInDrawer({ coarse: true, right: false, screen })).toBe(false)
    expect(
      terminalsInDrawer({
        coarse: false,
        right: false,
        screen: { width: 1440, height: 900 },
      }),
    ).toBe(false)
  })

  it('uses the drawer in a narrow fine-pointer window, including a still phone with no pointer', () => {
    for (const screen of [
      { width: 360, height: 744 },
      { width: 700, height: 900 },
      { width: 1024, height: 768 },
    ])
      expect(terminalsInDrawer({ coarse: false, right: false, screen })).toBe(true)
  })

  it('does not make a wide fine-pointer window a pocket just for its short edge', () => {
    const screen = { width: 1180, height: 670 }
    expect(terminalsInDrawer({ coarse: false, right: false, screen })).toBe(false)
    expect(terminalsInDrawer({ coarse: false, right: true, screen })).toBe(false)
  })

  it('uses the open fold’s own geometry where its short edge cannot distinguish it from a tablet', () => {
    const screen = { width: 1180, height: 820 }
    expect(terminalsInDrawer({ coarse: true, right: true, screen })).toBe(true)
    expect(terminalsInDrawer({ coarse: true, right: false, screen })).toBe(false)
  })

  it('says the ambiguous small-tablet case: a short edge of 720px or less gets the drawer', () => {
    expect(
      terminalsInDrawer({
        coarse: true,
        right: false,
        screen: { width: 600, height: 960 },
      }),
    ).toBe(true)
  })
})
