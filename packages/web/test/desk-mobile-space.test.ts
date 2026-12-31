import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { everyRow } from '../src/assets/next/folds.js'
import { SHEET_SWIPE, sheetGestures } from '../src/assets/next/make.js'
import { dialogOf } from '../src/assets/next/over.js'
import { paneOf } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { HERE, tilesOf } from '../src/assets/next/rail.js'
import { sheetFace, sheetOf } from '../src/assets/next/rail-sheet.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskTalk } from './desk-talk-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

const read = (name: string) =>
  readFileSync(new URL(`../src/assets/next/${name}`, import.meta.url), 'utf8')

const KEPT = [
  'document',
  'requestAnimationFrame',
  'matchMedia',
  'EventSource',
  'addEventListener',
  'ResizeObserver',
] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let phone = true
let document!: StillDocument

beforeEach(() => {
  // An agent's pane looks again every second (`agent-work.js`), past the test that opened it.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  phone = true
  document = new StillDocument()
  const doc = document
  const make = doc.createElement.bind(doc)
  Object.assign(doc, {
    createElement: (tag: string) =>
      Object.assign(make(tag), { select: () => {}, getBoundingClientRect: () => ({ height: 40 }) }),
  })
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', () => 0)
  Reflect.set(globalThis, 'addEventListener', () => {})
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    matches: query === '(max-width: 720px)' ? phone : false,
    addEventListener: () => {},
  }))
  Reflect.set(
    globalThis,
    'EventSource',
    class {
      addEventListener() {}
      close() {}
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

function event(type: string, target: StillElement, over: object = {}) {
  return Object.assign(new StillEvent(type), { target }, over)
}

function swipe(node: StillElement, target: StillElement, from: number, to: number) {
  node.dispatchEvent(
    event('pointerdown', target, { pointerId: 1, clientX: 20, clientY: from, isPrimary: true }),
  )
  node.dispatchEvent(event('pointermove', target, { pointerId: 1, clientX: 20, clientY: to }))
  node.dispatchEvent(event('pointerup', target, { pointerId: 1, clientX: 20, clientY: to }))
}

const places = () => [
  {
    id: HERE,
    name: 'laptop',
    kind: 'this',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 1,
    rev: null,
    verbs: [],
    projects: [],
  },
  {
    id: 'tade',
    name: 'tade',
    kind: 'server',
    state: 'live',
    asOf: null,
    said: null,
    inbox: 1,
    rev: 4,
    verbs: [],
    projects: [
      {
        name: 'tade',
        title: 'tade',
        rev: 'p',
        can: [],
        cannot: [],
        agents: [
          {
            task: 'tade/a',
            title: null,
            mark: 'needs-you',
            reason: 'asks which branch',
            movedAt: null,
            rev: 'a',
            queued: false,
            parked: false,
            can: [],
            cannot: [],
          },
        ],
      },
    ],
  },
]

function sheetContext() {
  const waiting = [
    { owner: 'person', seen: false },
    { owner: 'person', seen: true },
    { owner: 'orchestrator', seen: false },
  ]
  const rows = [{ kind: 'task', group: 'need', project: 'tade', task: {} }]
  let closed = 0
  let opened = 0
  const ctx = {
    store: () => ({ places: places(), inbox: { waiting } }),
    rows: () => rows,
    place: () => HOME,
    closeSheet: () => {
      closed += 1
    },
    inbox: () => {
      opened += 1
    },
    choose: () => {},
  }
  return { ctx, closed: () => closed, opened: () => opened }
}

describe('the Machines sheet', () => {
  it('puts the same Inbox face and count above the machines', () => {
    const { ctx } = sheetContext()
    const face = sheetFace(ctx)
    expect(face.label).toBe('2')
    expect(face.line).toBe('2 questions')
    const sheet = sheetOf(ctx)
    sheet.update(tilesOf(places(), HERE, 1, NOW, []))
    const row = sheet.node.querySelector('.inbox-row') as StillElement
    expect(row.hidden).toBe(false)
    // Named by its visible words, as every machine's row is, and titled with all of it.
    expect(row.getAttribute('aria-label')).toBeNull()
    expect(row.querySelector('.m-words')?.textContent).toBe('Inbox2 questions')
    expect(row.title).toContain('2 waiting')
    expect(row.querySelector('.rail-letter')?.getAttribute('data-drawn')).toBe('2')
    expect(sheet.node.querySelectorAll('.m-row')[0]).toBe(row)
    expect(sheet.node.querySelector('.sheet-close')).toBeNull()
  })

  it('opens the Inbox from the sheet and keeps native modal open and close', () => {
    const { ctx, closed, opened } = sheetContext()
    const sheet = sheetOf(ctx)
    sheet.update(tilesOf(places(), HERE, 1, NOW, []))
    sheet.open()
    expect(sheet.node.open).toBe(true)
    ;(sheet.node.querySelector('.inbox-row') as StillElement).click()
    expect(closed()).toBe(1)
    expect(opened()).toBe(1)
    sheet.close()
    expect(sheet.node.hidden).toBe(true)
  })
})

describe('one gesture for every sheet', () => {
  it('closes on an outside press and Escape', () => {
    const node = document.createElement('div') as StillElement
    document.body.append(node)
    let closed = 0
    sheetGestures(node, () => {
      closed += 1
    })
    node.dispatchEvent(event('click', node))
    node.dispatchEvent(event('keydown', node, { key: 'Escape' }))
    expect(closed).toBe(2)
  })

  it('closes on a downward swipe, but not on a scroll in its body', () => {
    const node = document.createElement('div') as StillElement
    const body = document.createElement('div') as StillElement
    node.append(body)
    document.body.append(node)
    let closed = 0
    sheetGestures(node, () => {
      closed += 1
    })
    body.scrollTop = 10
    swipe(node, body, 100, 100 + SHEET_SWIPE)
    expect(closed).toBe(0)
    body.scrollTop = 0
    swipe(node, body, 100, 100 + SHEET_SWIPE)
    expect(closed).toBe(1)
  })

  it('leaves Find full-screen, with its own Close and no swipe grip', () => {
    const find = dialogOf('find', 'Find', { swipe: false }) as StillElement
    expect(find.querySelector('.sheet-grip')).toBeNull()
    find.showModal()
    find.dispatchEvent(event('click', find))
    expect(find.open).toBe(false)
  })
})

async function agentPane(queued = false) {
  const store = emptyStore()
  applySnapshot(
    store,
    projector(deskInput({ reach: reach(), talk: deskTalk({ lines: [] }) }), NOW).snapshot(),
  )
  const rows = everyRow(store)
  const ctx = {
    ask: async () => ({ status: 404, body: null }),
    session: () => ({ device: 'dev_7f3a9c21' }),
    store: () => store,
    revOf: () => 7,
    sentence: () => '',
    announce: () => {},
    place: () => HOME,
    paint: () => {},
    now: () => NOW,
    back: () => {},
  }
  const pane = paneOf(ctx)
  const row = queued
    ? rows.find((one) => one.kind === 'task' && one.queued != null)
    : (rows.find((one) => one.kind === 'task' && one.group === 'work' && one.task != null) ??
      rows.find((one) => one.kind === 'task' && one.task != null))
  expect(row).toBeDefined()
  pane.update({ row, now: NOW, none: '', alone: true })
  for (let at = 0; at < 100; at += 1) {
    const link = document.querySelector('.agent-head-sheet')
    if (link !== null) {
      link.dispatchEvent(new StillEvent('load'))
      break
    }
    await new Promise((done) => setTimeout(done, 0))
  }
  for (let at = 0; at < 100 && pane.node.querySelector('.agent-bar') === null; at += 1)
    await new Promise((done) => setTimeout(done, 0))
  pane.update({ row, now: NOW, none: '', alone: true })
  return pane
}

describe('the compact agent header', () => {
  it('holds the head, actions, tabs and About toggle in one bar', async () => {
    const pane = await agentPane()
    const bar = pane.node.querySelector('.agent-bar') as StillElement
    expect(bar).not.toBeNull()
    expect(bar.querySelector('.mh')).not.toBeNull()
    expect(bar.querySelector('.mh > .mtabs')).not.toBeNull()
    expect(bar.querySelector('.about-toggle')).not.toBeNull()
    expect(pane.node.querySelector('.head-primary')).not.toBeNull()
    expect(document.body.classList.contains('on-agent')).toBe(true)
  })

  it.each([true, false])(
    'is one row over the work, with no Working strip under it (phone %s)',
    async (small) => {
      phone = small
      const pane = await agentPane()
      const head = pane.node.querySelector('.mh') as StillElement
      // Its tabs and its model, thinking and context are on the head's own line.
      expect(head.querySelector('.mh > .mtabs')).not.toBeNull()
      expect(head.querySelector('.mh > .mruns')).not.toBeNull()
      const over = pane.node.querySelector('.wtop') as StillElement
      const rows = over.children.filter(
        (one) =>
          !one.hidden && !one.classList.contains('about') && !one.classList.contains('head-came'),
      )
      // The bar holds the head alone (on a laptop it is `display: contents`).
      expect(rows.map((one) => one.className)).toEqual(['agent-bar is-compact'])
      expect(rows[0]?.children.map((one) => one.className)).toEqual(['mh'])
      // What the strip opened opens from its state instead, and closes again.
      const about = pane.node.querySelector('.about') as StillElement
      const state = head.querySelector('.head-state') as StillElement
      expect(state.tagName.toLowerCase()).toBe('button')
      state.click()
      expect(about.open).toBe(true)
      about.dispatchEvent(new StillEvent('toggle'))
      expect(state.getAttribute('aria-expanded')).toBe('true')
    },
  )

  it('hides the Working strip and keeps the name to one line in the sheets', () => {
    const agent = read('agent.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(agent).toMatch(/\.wtop:not\(\.is-line\) > \.about > summary \{\s*display: none/)
    // What does not fit beside the name wraps under it, never squeezes it (`mobile-layout.test.ts`).
    expect(agent).toMatch(/\.wtop \.mh \{[^}]*flex-wrap: wrap/)
    expect(agent).toMatch(/\.wtop \.mh h2 \{[^}]*white-space: nowrap/)
    expect(agent).toMatch(/\.wtop \.mh h2 \{[^}]*text-overflow: ellipsis/)
    const phoneSheet = read('agent-head.css')
    expect(phoneSheet).not.toContain('> .mtabs {')
    expect(phoneSheet).toMatch(/\.agent-bar\.is-compact \.mtabs,/)
  })

  it('is the head of a queued agent too, so the page draws no second bar over it', async () => {
    const pane = await agentPane(true)
    expect(pane.node.querySelector('.agent-bar .agent-machine')).not.toBeNull()
    expect(document.body.classList.contains('on-agent')).toBe(true)
    // Its press is in words, so it is not squeezed into the icon presses' square.
    const sheet = read('agent-head.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(sheet).toContain('.mtools > .btn, .acts > .is-stop) {')
    expect(sheet).not.toContain('.acts > .btn) {')
  })

  it('puts what does not fit beside a long fact name under it', () => {
    const agent = read('agent.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(agent).toMatch(/\.facts dl > div \{[^}]*flex-wrap: wrap/)
    expect(agent).not.toMatch(/\.facts dt \{[^}]*flex: none/)
  })

  it('folds Machines into the strip without a scroll listener', async () => {
    const pane = await agentPane()
    expect(pane.node.querySelector('.agent-machine')).not.toBeNull()
    pane.node.scrollTop = 40
    pane.node.dispatchEvent(event('scroll', pane.node))
    expect(document.body.classList.contains('agent-top-hidden')).toBe(false)
    pane.rest()
    expect(document.body.classList.contains('on-agent')).toBe(false)
  })

  it('does not hide the top bar at a desktop width', async () => {
    phone = false
    const pane = await agentPane()
    pane.node.scrollTop = 40
    pane.node.dispatchEvent(event('scroll', pane.node))
    expect(document.body.classList.contains('agent-top-hidden')).toBe(false)
  })
})
