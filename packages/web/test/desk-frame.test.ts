import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { everyRow, projectsIn } from '../src/assets/next/folds.js'
import { frameOf } from '../src/assets/next/frame.js'
import { paneOf } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { screensOf } from '../src/assets/next/screens.js'
import { talkScreen } from '../src/assets/next/talk.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskTalk } from './desk-talk-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// What the Desk says to somebody who listens to it: one top heading on each
// screen, and names that are the words shown. `spoken` in `scripts/desk-harness.ts`
// asks the same of a real browser.

const KEPT = [
  'document',
  'requestAnimationFrame',
  'matchMedia',
  'EventSource',
  'addEventListener',
  'ResizeObserver',
] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)

beforeEach(() => {
  const doc = new StillDocument()
  const make = doc.createElement.bind(doc)
  Object.assign(doc, {
    createElement: (tag: string) =>
      Object.assign(make(tag), { select: () => {}, getBoundingClientRect: () => ({ height: 40 }) }),
  })
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', () => 0)
  Reflect.set(globalThis, 'addEventListener', () => {})
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: true }))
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
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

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
}

/** Its top headings: what is hidden is not found by anybody. */
function tops(node: StillElement): string[] {
  const hidden = (one: StillElement): boolean =>
    one.hidden === true || (one.parentNode !== null && one !== node && hidden(one.parentNode))
  return [...node.querySelectorAll('h1'), ...node.querySelectorAll('[aria-level="1"]')]
    .filter((one) => !hidden(one))
    .map((one) => one.textContent)
}

describe('the top heading, on a phone and beside the list', () => {
  const frame = () => {
    const made = frameOf(ctx)
    made.update({
      place: HOME,
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits: [],
      machines: [],
      projects: projectsIn(store, rows),
      now: NOW,
      bars: [],
      live: 'Live',
      outside: 0,
    })
    return made
  }

  it('is the list’s own where the list is', () => {
    expect(tops(frame().list)).toEqual(['Inbox'])
  })

  it.each([
    ['projects', 'Projects'],
    ['project', 'parcel-api'],
  ])('is the screen’s name on %s, which puts the list away at every width', (view, words) => {
    const screens = screensOf(ctx)
    const place = { ...HOME, view, project: view === 'project' ? 'parcel-api' : null }
    screens.update({ store, rows, place, now: NOW, alone: true })
    expect(tops(screens.node)).toEqual([words])
    screens.update({ store, rows, place, now: NOW, alone: false })
    expect(tops(screens.node)).toEqual([words])
  })

  it('is the agent’s name, or that it is not here', () => {
    const pane = paneOf(ctx)
    const row = rows.find((one) => one.name === 'refill-limiter')
    pane.update({ row, now: NOW, none: '', alone: true })
    expect(tops(pane.node)).toEqual(['refill-limiter'])
    pane.update({ row: null, now: NOW, none: 'It is not here now.', alone: true })
    expect(tops(pane.node)).toEqual(['It is not here now.'])
    pane.update({ row: null, now: NOW, none: 'Pick something.', alone: false })
    expect(tops(pane.node)).toEqual([])
    pane.update({ row, now: NOW, none: '', alone: false })
    expect(tops(pane.node)).toEqual([])
  })

  it('is Tade, where the conversation is the screen', () => {
    const talk = talkScreen(ctx)
    const at = (on: boolean, alone: boolean) => {
      talk.update({ store, rows, now: NOW, on, alone })
      return tops(talk.node)
    }
    expect(at(true, true)).toEqual(['Tade'])
    // Wide, it still has the screen to itself: the list is hidden, so it is the heading.
    expect(at(true, false)).toEqual(['Tade'])
    expect(at(false, true)).toEqual([])
  })

  it('has Notes and Chats beside the conversation, where it is the screen', () => {
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: false })
    const links = (talk.node as StillElement).querySelectorAll('.talk-beside-links a')
    expect(links.map((one) => [one.textContent, one.getAttribute('href')])).toEqual([
      ['Notes', '/?v=notes'],
      ['Chats', '/?v=chats'],
    ])
    talk.update({ store, rows, now: NOW, on: false, alone: false })
    expect((talk.node.querySelector('.talk-beside-links') as StillElement).hidden).toBe(true)
  })

  it('says Tade may have stopped where what came back was not its own answer', async () => {
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: true })
    const stop = talk.node.querySelector('.talk-stop')
    stop.disabled = false
    stop.click()
    await new Promise((done) => setTimeout(done, 0))
    expect(talk.node.textContent).toContain('this may have been done already')
  })

  it('is followed by names that start with what is shown', () => {
    const all = frame().side.node as StillElement
    const links = all.querySelectorAll('a.side-pick')
    expect(links.length).toBeGreaterThan(3)
    for (const link of links) {
      // Nothing speaks over the words that are there.
      expect(link.getAttribute('aria-label')).toBeNull()
    }
    const said = links.map((one) => one.textContent.trim().replace(/\s+/g, ' '))
    expect(said).toContain('parcel-api 1 needs you')
    expect(said.filter((one) => /\d (working)$/.test(one)).length).toBeGreaterThan(0)
  })
})

describe('the Inbox’s badge', () => {
  const inbox = (need: number, all = need) => {
    const made = frameOf(ctx)
    made.update({
      place: HOME,
      counts: { need, queue: 0 },
      all: { need: all, queue: 0 },
      limits: [],
      machines: [],
      projects: projectsIn(store, rows),
      now: NOW,
      bars: [],
      live: 'Live',
      outside: all - need,
    })
    const node = made.side.node as StillElement
    return node
      .querySelectorAll('a')
      .find((one) => one.textContent.startsWith('Inbox')) as StillElement
  }

  it('says all clear in Tade’s amber while nothing waits on you, as the window’s tile does', () => {
    const link = inbox(0)
    expect(link.textContent).toBe('Inbox✓')
    expect(link.classList.contains('clear')).toBe(true)
    expect(link.classList.contains('hot')).toBe(false)
  })

  it('is violet with its count the moment something does', () => {
    const link = inbox(2)
    expect(link.textContent).toBe('Inbox2')
    expect(link.classList.contains('hot')).toBe(true)
    expect(link.classList.contains('clear')).toBe(false)
  })

  it('never says all clear when a filter hides what waits', () => {
    const link = inbox(0, 3)
    expect(link.textContent).toBe('Inbox0 of 3')
    expect(link.classList.contains('clear')).toBe(false)
  })
})
