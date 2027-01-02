import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { frameOf } from '../src/assets/next/frame.js'
import { draftToTade, handTo } from '../src/assets/next/hand.js'
import { HOME } from '../src/assets/next/place.js'
import { besideOf } from '../src/assets/next/shell-beside.js'
import { askedOf, isNew, tadesOf, talkOfProject, talksIn } from '../src/assets/next/talks.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import type { TalkListed } from '../src/talks.ts'
import { deskTalk, manyLines } from './desk-talk-world.ts'
import { deskInput } from './desk-world.ts'
import { noTade } from './fake-tade.ts'
import { NOW, reach } from './fixtures.ts'

// Several orchestrators on the Desk (`talks.js`): listed by name, the open project's in front,
// and words typed in one staying with it. Every company here is made up.

const KEPT = ['document', 'requestAnimationFrame', 'matchMedia', 'addEventListener'] as const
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
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: false }))
})

afterEach(async () => {
  // What a conversation reads once it is drawn is made in this document.
  await vi.dynamicImportSettled()
  noTade()
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const TALKS: TalkListed[] = [
  { id: null, name: 'Tade', busy: false, last: 10, fresh: false, projects: ['notebook'] },
  { id: 'northwind', name: 'Northwind', busy: false, last: 20, fresh: true, projects: ['ledger'] },
  { id: 'bluefin', name: 'Bluefin', busy: true, last: null, fresh: false, projects: ['tides'] },
]

function page(talks: TalkListed[] | null = TALKS, lines = manyLines(0)) {
  const store = emptyStore()
  const input = deskInput({ reach: reach(), talk: deskTalk({ lines }) })
  applySnapshot(store, projector({ ...input, ...(talks ? { talks } : {}) }, NOW).snapshot())
  const asked: { path: string; body: any }[] = []
  const followed: string[] = []
  const closed: string[] = []
  const ctx = {
    ask: async (_method: string, path: string, body: unknown) => {
      asked.push({ path, body })
      return { status: 200, body: { did: true, rev: 'b1', said: '' } }
    },
    session: () => ({ device: 'dev_7f3a9c21' }),
    store: () => store,
    revOf: () => 7,
    sentence: () => '',
    announce: () => {},
    place: () => HOME,
    paint: () => {},
    now: () => NOW,
    screen: vi.fn(),
    talkWith: vi.fn(),
    foldTade: vi.fn(),
  }
  const one = talksIn(ctx, {
    held: { own: store, store },
    follow: (_store, on) => ({
      open: () => followed.push(on.talk),
      close: () => closed.push(on.talk),
      now: () => {},
    }),
  })
  const view = (over: object = {}) => ({
    store,
    rows: [],
    now: NOW,
    on: true,
    alone: false,
    open: null,
    ...over,
  })
  return { one, ctx, view, asked, followed, closed }
}

describe('which conversation is in front', () => {
  it('is the open project’s, followed only while it is', () => {
    const { one, view, followed, closed } = page()
    one.update(view({ open: { project: 'ledger' } }))
    expect(one.chosen()).toBe('northwind')
    expect(one.front().node.querySelector('h2').textContent).toBe('Northwind')
    one.update(view({ open: { project: 'notebook' } }))
    expect(one.chosen()).toBeNull()
    expect(followed).toEqual(['northwind'])
    expect(closed).toEqual(['northwind'])
  })

  it('stays the one chosen by name until another project is opened', () => {
    const { one, view } = page()
    one.update(view({ open: { project: 'notebook' } }))
    one.choose('bluefin')
    one.update(view({ open: { project: 'notebook' } }))
    expect(one.chosen()).toBe('bluefin')
    one.update(view({ open: { project: 'ledger' } }))
    expect(one.chosen()).toBe('northwind')
  })

  it('is the one there is, named as it always was, where there is one', () => {
    const { one, view, followed } = page(null)
    one.update(view({ open: { project: 'ledger' } }))
    expect(one.chosen()).toBeNull()
    expect(one.shown()).toEqual([])
    expect(one.front().node.querySelector('h2').textContent).toBe('orchestrator')
    expect(followed).toEqual([])
  })
})

describe('what is typed and sent', () => {
  it('stays in the box it was typed in', () => {
    const { one, view } = page()
    one.update(view({ open: { project: 'ledger' } }))
    const box = () => one.front().node.querySelector('textarea') as { value: string }
    box().value = 'half a sentence'
    one.choose('bluefin')
    expect(box().value).toBe('')
    one.choose('northwind')
    expect(box().value).toBe('half a sentence')
  })

  it('goes to whoever’s the project is', async () => {
    const { asked, one, view } = page()
    one.update(view())
    expect(handTo('From the Desk, in ledger: do it', 'ledger').ok).toBe(true)
    await expect.poll(() => asked.length).toBeGreaterThan(0)
    expect(asked[0]).toMatchObject({ path: '/api/ask/ask', body: { to: 'northwind' } })
    expect(handTo('From the Desk: do it').ok).toBe(true)
    await expect.poll(() => asked.length).toBeGreaterThan(1)
    expect(asked[1]?.body).not.toHaveProperty('to')
    draftToTade('about the tides', [], 'tides')
    expect(one.chosen()).toBe('bluefin')
  })

  it('sends an Inbox hand-over at once and keeps the unsent composer', async () => {
    const { asked, one, view } = page()
    one.update(view({ open: { project: 'ledger' } }))
    const box = () => one.front().node.querySelector('textarea') as { value: string }
    box().value = 'half a sentence'
    expect(handTo('About ledger › old-sdk: settle it', 'ledger', ['asked:q1'], true).ok).toBe(true)
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0]).toMatchObject({
      path: '/api/ask/ask',
      body: { to: 'northwind', inbox: ['asked:q1'], said: 'About ledger › old-sdk: settle it' },
    })
    expect(asked[0]?.body.said).not.toContain('half a sentence')
    expect(box().value).toBe('half a sentence')
  })

  it('says whom it is to in what the page asks, and nothing else', () => {
    expect(askedOf('northwind', 'POST', '/api/ask/stop', { was: 'b1' })).toEqual([
      '/api/ask/stop',
      { was: 'b1', to: 'northwind' },
    ])
    expect(askedOf('northwind', 'GET', '/api/chat?before=9')).toEqual([
      '/api/chat?before=9&o=northwind',
      undefined,
    ])
    expect(askedOf('northwind', 'GET', '/api/talk/skills')[0]).toBe('/api/talk/skills?o=northwind')
    expect(askedOf('northwind', 'POST', '/api/ask/file', { name: 'a' })[1]).toEqual({ name: 'a' })
  })
})

describe('the tabs of them', () => {
  it('has a mark for something said since it was looked at', () => {
    const [, northwind] = TALKS as [TalkListed, TalkListed]
    expect(isNew(northwind, new Map(), false)).toBe(true)
    expect(isNew(northwind, new Map([['northwind', 20]]), false)).toBe(false)
    expect(isNew({ ...northwind, last: 30 }, new Map([['northwind', 20]]), false)).toBe(true)
    expect(talkOfProject(TALKS, 'nobody-has-it')).toBeNull()
  })

  it('has every orchestrator tab while docked, and a press keeps the page behind', () => {
    const { ctx, one, view } = page()
    one.update(view({ on: false }))
    const tabs = () => (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    // The mark's glyph, its word for whoever cannot see it, then the name.
    expect(tabs().map((each) => each.textContent)).toEqual([
      '●idleTade',
      '●idleNorthwind',
      '⠿workingBluefin',
    ])
    expect(tabs().map((each) => each.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
    ])
    expect(tabs().map((each) => each.title)).toEqual([
      'Tade, idle',
      'Northwind, idle, something new',
      'Bluefin, thinking',
    ])
    tabs()[1]?.click()
    expect(one.chosen()).toBe('northwind')
    expect(ctx.screen).not.toHaveBeenCalled()
    expect(ctx.talkWith).not.toHaveBeenCalled()
    one.update(view({ on: false }))
    expect(tabs().map((each) => each.getAttribute('aria-selected'))).toEqual([
      'false',
      'true',
      'false',
    ])
  })

  it('has every orchestrator tab while folded, and a press opens that one over the same page', () => {
    const { ctx, one, view } = page()
    ;(Reflect.get(globalThis, 'document') as StillDocument).body.classList.add('tade-folded')
    one.update(view({ on: false }))
    const tabs = () => (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs().map((each) => each.textContent)).toEqual([
      '●idleTade',
      '●idleNorthwind',
      '⠿workingBluefin',
    ])
    tabs()[2]?.click()
    expect(one.chosen()).toBe('bluefin')
    expect(ctx.foldTade).toHaveBeenCalledOnce()
    expect(ctx.screen).not.toHaveBeenCalled()
    expect(ctx.talkWith).not.toHaveBeenCalled()
    one.update(view({ on: false }))
    expect(tabs().map((each) => each.getAttribute('aria-selected'))).toEqual([
      'false',
      'false',
      'true',
    ])
  })

  it('keeps only the chosen tab on the whole page, where the top bar switches', () => {
    const { ctx, one, view } = page()
    one.update(view({ on: true }))
    const tabs = () => (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs().map((each) => each.textContent)).toEqual(['●idleTade'])
    one.choose('northwind')
    one.update(view({ on: true }))
    expect(tabs().map((each) => each.textContent)).toEqual(['●idleNorthwind'])
    expect(tabs().map((each) => each.getAttribute('aria-selected'))).toEqual(['true'])
    // The screens down the right and the drawer list none of them.
    const frame = frameOf(ctx)
    frame.update({
      place: { ...HOME, view: 'tade' },
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits: [],
      now: NOW,
      bars: [],
      live: '',
      today: null,
      outside: 0,
      talks: tadesOf(one.shown(), []),
    })
    for (const nav of [frame.tabs.node, frame.drawerTabs.node] as StillElement[]) {
      expect(nav.querySelector('.talks')).toBeNull()
      expect(nav.textContent).not.toContain('Northwind')
    }
  })

  it('keeps only the chosen tab in a phone or closed Duo layout', () => {
    const { one, view } = page()
    Reflect.set(globalThis, 'matchMedia', () => ({ matches: true }))
    one.update(view({ on: false }))
    const tabs = (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs.map((each) => each.textContent)).toEqual(['●idleTade'])
    expect(tabs.map((each) => each.getAttribute('aria-selected'))).toEqual(['true'])
  })

  it('keeps every tab, none lit, when a terminal is in front', () => {
    const { one, view } = page()
    ;(one as unknown as { beside(value: unknown): void }).beside({
      on: () => true,
      leave: () => {},
      type: () => {},
    })
    one.choose('northwind')
    one.update(view({ on: false }))
    const tabs = (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs.map((each) => each.textContent)).toEqual([
      '●idleTade',
      '●idleNorthwind',
      '⠿workingBluefin',
    ])
    expect(tabs.map((each) => each.getAttribute('aria-selected'))).toEqual([
      'false',
      'false',
      'false',
    ])
  })

  it('orders the orchestrator tabs, terminals and `+`, with or without terminals', () => {
    const { ctx, one, view } = page()
    const held = {
      shells: [] as object[],
      acts: true,
      opens: true,
      read: true,
    }
    let beside: ReturnType<typeof besideOf> | null = null
    ctx.paint = () => {
      beside?.update({ project: 'ledger', now: NOW })
      one.update(view({ on: false }))
    }
    beside = besideOf(ctx, {
      talk: one,
      terminals: { now: () => held, took: () => {}, reads: () => 1, again: () => 2 },
      read: async () => () => ({
        type: () => {},
        make: () => {},
        shut: () => {},
        close: () => {},
        update: () => {},
      }),
    })
    ;(one as unknown as { beside(value: unknown): void }).beside(beside)
    one.choose('northwind')
    held.shells = [
      {
        id: 'ledger/terminals/1',
        since: 1,
        project: 'ledger',
        task: '',
        name: 'terminal 1',
        agent: false,
      },
      {
        id: 'ledger/terminals/2',
        since: 2,
        project: 'ledger',
        task: '',
        name: 'watch',
        agent: false,
      },
    ]
    ctx.paint()
    const labels = () =>
      ((one.front().node as StillElement).querySelector('.talk-tabs-at') as StillElement)
        .querySelectorAll('.talk-tab-h, .term-add')
        .map((each) => each.textContent)
    expect(labels()).toEqual([
      '●idleTade',
      '●idleNorthwind',
      '⠿workingBluefin',
      'terminal 1',
      'watch',
      '+',
    ])
    held.shells = []
    ctx.paint()
    expect(labels()).toEqual(['●idleTade', '●idleNorthwind', '⠿workingBluefin', '+'])
    one.choose(null)
    ctx.paint()
    expect(labels()).toEqual(['●idleTade', '●idleNorthwind', '⠿workingBluefin', '+'])
  })

  it('counts what waits on each only where something does, never a 0', () => {
    const { one, view } = page()
    const rows = [
      { kind: 'task', project: 'ledger', task: { mark: 'needs-you' } },
      { kind: 'task', project: 'ledger', task: { mark: 'needs-you' } },
    ]
    one.choose('northwind')
    one.update(view({ rows, on: false }))
    const tabs = () => (one.front().head as StillElement).querySelectorAll('.talk-tab-h b')
    expect(tabs().map((each) => each.textContent)).toEqual(['', '2', ''])
    one.choose(null)
    one.update(view({ rows, on: false }))
    expect(tabs().map((each) => each.textContent)).toEqual(['', '2', ''])
  })

  it('is one tab named `orchestrator`, as the window’s, where the machine has one', () => {
    const { one, view } = page(null)
    one.update(view({ on: false }))
    const tabs = (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs.map((each) => each.textContent)).toEqual(['●idleorchestrator'])
  })

  it('lets terminals yield before the orchestrator names, without a fraction cap or losing `+`', () => {
    const css = readFileSync(new URL('../src/assets/next/talk.css', import.meta.url), 'utf8')
    const rule = css.match(/\.talk-tabs:has\(\+ \.talk-terms\)\s*\{([^}]*)\}/)?.[1] ?? ''
    const terms = css.match(/^\.talk-terms\s*\{([^}]*)\}/m)?.[1] ?? ''
    const tabs = css.match(/^\.talk-tabs\s*\{([^}]*)\}/m)?.[1] ?? ''
    const tab = css.match(/^\.talk-tab-h\s*\{([^}]*)\}/m)?.[1] ?? ''
    const shrink = (declarations: string) =>
      Number(declarations.match(/flex:\s*0\s+(\d+)/)?.[1] ?? 0)
    expect(rule).not.toContain('max-width')
    expect(shrink(rule)).toBeGreaterThan(0)
    expect(shrink(terms)).toBeGreaterThan(shrink(rule))
    expect(terms).toContain('min-width: 20px')
    expect(tabs).toContain('overflow-x: auto')
    expect(tab).toContain('flex: none')
    expect(tab).toContain('white-space: nowrap')
    // On touch `+` is 44px wide, and so is the room kept for it.
    expect(css).toMatch(/\n {2}\.talk-terms \{\n {4}min-width: 44px;/)
  })
})

describe('opening a conversation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // A region a browser laid out: 400 px of room over 5 000 of conversation.
    Object.assign(Reflect.get(globalThis, 'document') as StillDocument, {
      bounds: { '.talk-scroll': { x: 0, y: 0, width: 600, height: 400, scrollHeight: 5_000 } },
    })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const FOOT = 5_000 - 400
  const scrollOf = (one: ReturnType<typeof page>['one']) =>
    (one.front().node as StillElement).querySelector('.talk-scroll') as StillElement
  /** Somebody scrolls up to read further back. */
  function readUp(region: StillElement) {
    region.dispatchEvent(new StillEvent('wheel'))
    region.scrollTop = 1_000
    region.dispatchEvent(new StillEvent('scroll'))
    vi.runOnlyPendingTimers()
  }

  it('lands at the newest line when its page is opened, wherever it was left', () => {
    const { one, view } = page(null, manyLines(40))
    one.update(view({ on: false }))
    const region = scrollOf(one)
    expect(region.scrollTop).toBe(FOOT)
    readUp(region)
    one.update(view({ on: false }))
    expect(region.scrollTop).toBeLessThan(FOOT)
    // Opened: on its own page, from the rail, its tab or ⌘1…9.
    one.update(view({ on: true }))
    expect(region.scrollTop).toBe(FOOT)
    // Already open, a reader scrolled back is left where they are.
    readUp(region)
    one.update(view({ on: true }))
    expect(region.scrollTop).toBeLessThan(FOOT)
  })

  it('lands at the newest line when its tab is pressed', () => {
    const { ctx, one, view } = page(TALKS, manyLines(40))
    ctx.paint = () => one.update(view({ on: false }))
    one.update(view({ on: false }))
    const tabs = () => (one.front().head as StillElement).querySelectorAll('.talk-tab-h')
    expect(tabs()).toHaveLength(3)
    readUp(scrollOf(one))
    tabs()[1]?.click()
    expect(one.chosen()).toBe('northwind')
    expect(ctx.screen).not.toHaveBeenCalled()
    expect(ctx.talkWith).not.toHaveBeenCalled()
    expect(scrollOf(one).scrollTop).toBe(FOOT)
    expect(tabs()).toHaveLength(3)
    // The chosen tab can be pressed again while it is in front: taken to the newest too.
    readUp(scrollOf(one))
    tabs()
      .find((each) => each.getAttribute('aria-selected') === 'true')
      ?.click()
    expect(scrollOf(one).scrollTop).toBe(FOOT)
  })
})

describe('the line it folds to', () => {
  it('says the prose of what was said last, never a table’s rows or markdown’s marks', async () => {
    const { lineOf } = await import('../src/assets/next/talk.js')
    expect(
      lineOf(
        'Told it. **On limits:**\n\n| Plan | Used |\n|---|---|\n| 5 hours | 62% |\n\nNothing is close.',
      ),
    ).toBe('Told it. On limits: Nothing is close.')
    expect(lineOf('```\npnpm test\n```\nran `pnpm test`')).toBe('pnpm test ran pnpm test')
  })
})
