import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { agentsSideOf, agentsView } from '../src/assets/next/agents.js'
import { everyRow, runningAgentCount } from '../src/assets/next/folds.js'
import { frameOf } from '../src/assets/next/frame.js'
import { paneOf } from '../src/assets/next/pane.js'
import { HOME, placeOf } from '../src/assets/next/place.js'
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
  'getComputedStyle',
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
  Reflect.set(globalThis, 'getComputedStyle', (node: StillElement) => node.style)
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
  const frame = (place = HOME) => {
    const made = frameOf(ctx)
    made.update({
      place,
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits: [],
      now: NOW,
      bars: [],
      live: '',
      today: null,
      outside: 0,
    })
    return made
  }

  it('is the list’s own where the list is', () => {
    expect(tops(frame().list)).toEqual(['Inbox'])
  })

  it('puts only the place’s name in a cross-project top head', () => {
    for (const [view, words] of [
      ['you', 'Inbox'],
      ['threads', 'Threads'],
      ['tade', 'Tade'],
      ['docs', 'Documents'],
      ['machine', 'This machine'],
      ['projects', 'Projects'],
      ['terminals', 'Terminals'],
      ['settings', 'Settings'],
      ['usage', 'Usage and money'],
      ['notes', 'Notes'],
    ] as const) {
      const head = frame({ ...HOME, view }).top.node.querySelector('.top-inbox') as StillElement
      expect(head.textContent, view).toBe(words)
    }
  })

  it('does not repeat project wording in the Projects head subtitle', () => {
    const screens = screensOf(ctx)
    screens.update({ store, rows, place: { ...HOME, view: 'projects' }, now: NOW, alone: true })
    const screen = screens.node.querySelector('.projects-screen') as StillElement
    expect(screen.querySelector('.sub')?.textContent).not.toMatch(/\bprojects?\b/i)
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

  it('is the orchestrator, as the window’s tab names it, where the conversation is the screen', () => {
    const talk = talkScreen(ctx)
    const at = (on: boolean, alone: boolean) => {
      talk.update({ store, rows, now: NOW, on, alone })
      return tops(talk.node)
    }
    // No model or harness beside it: the window says neither over its conversation.
    expect(at(true, true)).toEqual(['orchestrator'])
    // Wide, it still has the screen to itself: the list is hidden, so it is the heading.
    expect(at(true, false)).toEqual(['orchestrator'])
    expect(talk.node.querySelector('.sub')).toBeNull()
    expect(at(false, true)).toEqual([])
  })

  it('keeps the orchestrator heading when navigation hides a wide conversation head', () => {
    const doc = (globalThis as unknown as { document: StillDocument }).document
    doc.documentElement.classList.add('nav-tade')
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: false })
    expect(talk.node.querySelector('.talk-phone-heading [aria-level="1"]')?.textContent).toBe(
      'orchestrator',
    )
    expect(talk.node.querySelector('.mh [aria-level="1"]')).toBeNull()
  })

  it('keeps the visible heading on the shape that keeps its terminal row', () => {
    const doc = (globalThis as unknown as { document: StillDocument }).document
    doc.documentElement.classList.add('nav-tade', 'terminal-row')
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: false })
    expect(talk.node.querySelector('.talk-phone-heading [aria-level="1"]')).toBeNull()
    expect(talk.node.querySelector('.mh [aria-level="1"]')?.textContent).toBe('orchestrator')
  })

  it('says over its box how many jobs it left in the background, each with its age, and nothing with none', () => {
    const talk = talkScreen(ctx)
    const line = () => talk.node.querySelector('.talk-bg') as StillElement
    talk.update({ store, rows, now: NOW, on: true, alone: true })
    expect(line().hidden).toBe(true)
    const running = {
      ...store,
      background: [
        {
          id: 'j-aaaaaa',
          what: 'pnpm test',
          kind: 'command',
          at: new Date(NOW - 360_000).toISOString(),
        },
        {
          id: 'j-bbbbbb',
          what: 'Find the disk hog',
          kind: 'helper',
          at: new Date(NOW - 95_000).toISOString(),
        },
      ],
    }
    talk.update({ store: running, rows, now: NOW, on: true, alone: true })
    expect(line().hidden).toBe(false)
    expect(line().textContent).toBe('⧗ 2 in background · pnpm test 6m · Find the disk hog 1m')
    // The strip along a desk's foot says the count in its one-line head, its words in its name.
    const head = talk.node.querySelector('.mh .talk-bg-n') as StillElement
    expect(head.hidden).toBe(false)
    expect(head.textContent).toBe('⧗ 2')
    expect(head.getAttribute('aria-label')).toBe('⧗ 2 in background')
    // Another orchestrator's conversation: the machine's jobs are Tade's, never said there.
    const other = talkScreen(ctx, { id: 'acme', name: () => 'Acme' })
    other.update({ store: running, rows, now: NOW, on: true, alone: true })
    expect((other.node.querySelector('.talk-bg') as StillElement).hidden).toBe(true)
  })

  it('draws nothing beside its heading: Notes and Chats are the sidebar’s Work links', () => {
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: false })
    expect((talk.node as StillElement).querySelectorAll('.mh a')).toHaveLength(0)
    expect(talk.node.querySelector('.talk-beside-links')).toBeNull()
  })

  it('puts what it runs on in its box, beside the microphone', async () => {
    const talk = talkScreen(ctx)
    talk.update({ store, rows, now: NOW, on: true, alone: true })
    // Read with its first box (`talk-model.js`), never with the page.
    const chip = () => (talk.node as StillElement).querySelector('[title="What it runs on"]')
    await expect.poll(chip).not.toBeNull()
    // Its spoken name is the model it shows: a label would be said in its place.
    expect(chip()?.getAttribute('aria-label')).toBeNull()
    expect(chip()?.textContent).toMatch(/\S ▾$/)
    // No microphone where the browser cannot listen: before Stop then.
    expect(chip()?.nextSibling).toBe(talk.node.querySelector('.talk-stop'))
    expect(talk.node.textContent).not.toContain('TypeError')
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

  it('starts an agent in the project the side is of, and follows the tab', () => {
    const side = agentsSideOf()
    const add = (side.node as StillElement).querySelector('.side-add')
    for (const name of ['parcel-api', 'storefront']) {
      side.update(agentsView(store, rows, name, HOME, NOW))
      const href = add?.getAttribute('href') ?? ''
      expect(placeOf(href.slice(href.indexOf('?')))).toMatchObject({ view: 'start', at: name })
    }
  })

  it('puts Terminals directly under the project name, above Agents, with no nought', () => {
    const side = agentsSideOf()
    const node = side.node as StillElement
    side.update(agentsView(store, rows, 'parcel-api', HOME, NOW, false, 'all', 2))
    const terminals = node.querySelector('.side-terminals') as StillElement
    const count = terminals.querySelector('.side-terminal-count') as StillElement
    expect(node.children[0]?.className).toBe('side-title')
    expect(node.children[1]).toBe(terminals)
    expect(node.children[2]?.className).toContain('sb')
    expect(terminals.getAttribute('href')).toBe('/?v=terminals&list=1&j=parcel-api')
    expect(terminals.getAttribute('aria-label')).toBe('Terminals 2')
    expect(count.textContent).toBe('2')
    expect(count.hidden).toBe(false)
    side.update(agentsView(store, rows, 'parcel-api', HOME, NOW, false, 'all', 0))
    expect(terminals.getAttribute('aria-label')).toBe('Terminals')
    expect(count.textContent).toBe('')
    expect(count.hidden).toBe(true)
  })

  it('draws parked queue and agent rows with the tab’s pause sign', () => {
    const side = agentsSideOf()
    side.update(agentsView(store, rows, 'parcel-api', HOME, NOW))
    const node = side.node as StillElement
    const glyph = (selector: string, name: string) => {
      const row = [...node.querySelectorAll(selector)].find((one) =>
        one.textContent?.includes(name),
      )
      return row?.querySelector('.mk-g')?.textContent ?? row?.querySelector('.mk')?.textContent
    }
    expect(glyph('a.qi', 'old-sdk')).toBe('‖')
    expect(glyph('a.qi', 'rate-limit-headers')).toBe('◌')
    expect(glyph('a.ag', 'audit-log-export')).toBe('‖')
  })

  it('names each agent down the side by the words shown, nothing spoken over them', () => {
    const side = agentsSideOf()
    side.update(agentsView(store, rows, 'parcel-api', HOME, NOW))
    const links = (side.node as StillElement).querySelectorAll('a.ag')
    expect(links.length).toBeGreaterThan(0)
    const refill = links.find((one) => one.textContent?.includes('refill-limiter'))
    expect(refill?.querySelector('.ag-t')?.textContent).toBe('4.1M tok')
    expect(refill?.querySelector('.ag-r')?.textContent).toBe('15m 34s · $0.62')
    expect(refill?.querySelector('.ag-r')?.textContent).not.toContain('tok')
    expect(refill?.querySelector('.ag-w')?.textContent).not.toBe('')
    expect(refill?.textContent).not.toMatch(/plan/)
    expect(refill?.querySelectorAll('.ag-1, .ag-s')).toHaveLength(2)
    for (const link of links) expect(link.getAttribute('aria-label')).toBeNull()
    // The project's name is the page's one top heading where the sidebar is
    // shown: the Inbox's list, which has the other, is never beside it.
    expect(tops(side.node)).toEqual(['parcel-api'])
  })
})

describe('the navigation counts', () => {
  const view = (over: Record<string, unknown> = {}) => ({
    place: HOME,
    counts: { need: 0, queue: 0 },
    all: { need: 0, queue: 0 },
    limits: [],
    now: NOW,
    bars: [],
    live: '',
    today: null,
    outside: 0,
    ...over,
  })
  const inbox = (need: number, all = need, live = '') => {
    const made = frameOf(ctx)
    made.update(
      view({
        counts: { need, queue: 0 },
        all: { need: all, queue: 0 },
        live,
        outside: all - need,
      }),
    )
    return made
  }
  const BUSY = {
    limits: [
      {
        key: 'personal',
        name: '@personal',
        why: null,
        remembered: false,
        pays: 'plan',
        windows: [{ label: '7d', used: 99, resetsAt: NOW + 86_400_000 }],
        reset: [],
      },
    ],
    foot: [{ extension: 'jev', text: 'jev 113 read · 28 flagged $0.13', tone: 'quiet' }],
    host: { cpu: 55, memory: { used: 83, total: 100 } },
    today: {
      floor: false,
      spend: {
        usdAtList: 790.03,
        tokensAtListUnrated: 0,
        hasCost: true,
        tokens: 100,
        usd: 1.95,
        usdExact: 1.95,
        usdEstimated: 0,
        usdListed: 0,
        tokensUnpriced: 0,
        tokensOnPlan: 0,
      },
      apiKeys: [],
    },
    background: [
      { id: 'j-abc123', what: 'du', kind: 'command', at: new Date(NOW - 125_000).toISOString() },
    ],
  }

  it('is beside its heading while anything waits, and nothing while nothing does', () => {
    expect((inbox(2).list.querySelector('.lh-n') as StillElement).textContent).toBe('2')
    expect((inbox(0).list.querySelector('.lh-n') as StillElement).textContent).toBe('')
  })

  it('is on the phone’s Inbox tab, in violet, with its count', () => {
    const tab = (inbox(3).tabs.node as StillElement)
      .querySelectorAll('a.tab')
      .find((one) => one.textContent.startsWith('Inbox')) as StillElement
    expect(tab.textContent).toBe('Inbox 3')
    expect(tab.getAttribute('aria-label')).toBe('Inbox 3')
    expect(tab.classList.contains('hot')).toBe(true)
  })

  it('sums running agents across every project, and never turns an unknown into nought', () => {
    expect(
      runningAgentCount([
        { counts: { working: 4 } },
        { counts: { working: 2 } },
        { counts: { working: 0 } },
      ]),
    ).toBe(6)
    expect(runningAgentCount([{ counts: { working: 0 } }])).toBe(0)
    expect(runningAgentCount([{ counts: {} }])).toBeNull()
  })

  it('puts that total on Agents in the same neutral badge, hidden at nought', () => {
    const made = frameOf(ctx)
    const update = (agents: number) => made.update(view({ agents }))
    update(6)
    for (const nav of [made.tabs.node, made.drawerTabs.node] as StillElement[]) {
      const tab = [...nav.querySelectorAll('a.tab')].find((one) =>
        one.textContent.startsWith('Agents'),
      ) as StillElement
      const badge = tab.querySelector('.n') as StillElement
      expect(tab.getAttribute('aria-label')).toBe('Agents 6')
      expect(badge.textContent).toBe('6')
      expect(badge.hidden).toBe(false)
      expect(badge.classList.contains('terminal-count')).toBe(true)
    }
    update(0)
    for (const nav of [made.tabs.node, made.drawerTabs.node] as StillElement[]) {
      const tab = [...nav.querySelectorAll('a.tab')].find((one) =>
        one.textContent.startsWith('Agents'),
      ) as StillElement
      const badge = tab.querySelector('.n') as StillElement
      expect(tab.getAttribute('aria-label')).toBe('Agents')
      expect(badge.textContent).toBe('')
      expect(badge.hidden).toBe(true)
    }
  })

  it('says the plan windows and the day in one line, never a nought, and keeps the page pair at its end', () => {
    const foot = inbox(0).foot.node as StillElement
    expect(foot.textContent).not.toContain('$0.00')
    // The usage's presses are ‹ › and the account, which opens its card over the foot.
    // A background job's count and Stops are acts on the jobs, never pages; none runs here.
    const presses = foot.querySelectorAll('button:not(.fb-bg *)')
    expect(presses.map((one) => one.className)).toEqual(['fb-step', 'fb-acct', 'fb-step'])
    expect(presses[1]?.getAttribute('aria-haspopup')).toBe('dialog')
    // Extensions and Settings are this foot bar's pair, not duplicates on the desk rail.
    const pages = foot.querySelectorAll('.fb-tools a')
    expect(pages.map((one) => one.className)).toEqual([
      'fb-set fb-extensions',
      'fb-set fb-settings',
    ])
    expect(pages.map((one) => one.getAttribute('aria-label'))).toEqual(['Extensions', 'Settings'])
    expect(pages.map((one) => one.getAttribute('href'))).toEqual(['/?v=extensions', '/?v=settings'])
    expect(foot.children.at(-1)?.className).toBe('fb-tools')
    expect(foot.textContent).not.toMatch(/Extensions|Settings|Usage/)
  })

  it('has a Stop for each background job, sent as every press is, and says what came of it', async () => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    const said: string[] = []
    let answer: { status: number; body: unknown } = { status: 200, body: { said: 'Stopped du.' } }
    const made = frameOf({
      ...ctx,
      ask: async (_method: string, path: string, body: Record<string, unknown>) => {
        sent.push({ path, body })
        return answer
      },
      sentence: () => 'j-abc123 is not running any more.',
      announce: (words: string) => said.push(words),
    })
    made.update({
      place: HOME,
      counts: { need: 0, queue: 0 },
      all: { need: 0, queue: 0 },
      limits: [],
      now: NOW,
      bars: [],
      live: '',
      today: null,
      outside: 0,
      background: [
        { id: 'j-abc123', what: 'du', kind: 'command', at: new Date(NOW - 125_000).toISOString() },
      ],
    })
    // Counted as the window's strip counts it, each job's age on its card.
    const count = (made.foot.node as StillElement).querySelector('.fb-bg-n') as StillElement
    expect(count.textContent).toBe('⧗ 1 in background')
    expect(count.getAttribute('title')).toContain('du · command · 2m')
    // Still in the foot, beside the usage's own presses.
    const stop = (made.foot.node as StillElement).querySelector('.fb-stop') as StillElement
    expect(stop.textContent).toBe('■')
    expect(stop.getAttribute('aria-label')).toBe('Stop du')
    stop.click()
    await expect.poll(() => said).toEqual(['Stopped du.'])
    expect(sent[0]).toMatchObject({
      path: '/api/act/quit',
      body: { machine: 'here', job: 'j-abc123', was: 'running', rev: 7 },
    })
    // One the machine refuses is said too, never a press that did nothing.
    answer = { status: 409, body: { error: 'stale' } }
    stop.click()
    await expect.poll(() => said.length).toBe(2)
    expect(said[1]).toContain('not running any more')
  })

  it('hides the connection word while live, and warns where the snapshot is not fresh', () => {
    const word = (live: string) =>
      (inbox(0, 0, live).foot.node as StillElement).querySelector('.fb-live') as StillElement
    const connected = word('')
    expect(connected.hidden).toBe(true)
    expect(connected.textContent).toBe('')
    const stale = word('Old snapshot, as of 21:08')
    expect(stale.hidden).toBe(false)
    expect(stale.textContent).toBe('Old snapshot, as of 21:08')
  })

  it('puts every connected figure away when not connected, and brings it back on return', () => {
    const made = frameOf(ctx)
    const foot = made.foot.node as StillElement
    made.update(view({ ...BUSY, connected: false, live: 'Not connected since 16:50' }))
    expect((foot.querySelector('.fb-plan') as StillElement).hidden).toBe(true)
    for (const selector of ['.fb-plan', '.fb-bg', '.fb-ext', '.fb-machine', '.fb-money']) {
      expect(
        (foot.querySelector(selector) as StillElement).classList.contains('fb-cut'),
        selector,
      ).toBe(true)
    }
    expect((foot.querySelector('.fb-live') as StillElement).classList.contains('fb-cut')).toBe(
      false,
    )
    expect((foot.querySelector('.fb-tools') as StillElement).classList.contains('fb-cut')).toBe(
      false,
    )
    made.update(view({ ...BUSY, connected: true }))
    expect((foot.querySelector('.fb-plan') as StillElement).hidden).toBe(false)
    for (const selector of ['.fb-plan', '.fb-bg', '.fb-ext', '.fb-machine', '.fb-money']) {
      expect(
        (foot.querySelector(selector) as StillElement).classList.contains('fb-cut'),
        selector,
      ).toBe(false)
    }
  })

  it('fits whole pieces with a gap between them at every width, connected and not', () => {
    const made = frameOf(ctx)
    const foot = made.foot.node as StillElement
    const widths: Record<string, number> = {
      'fb-plan': 240,
      'fb-grow': 0,
      'fb-bg': 150,
      'fb-ext': 280,
      'fb-machine': 180,
      'fb-money': 220,
      'fb-live': 100,
      'fb-tools': 50,
    }
    for (const piece of foot.children) {
      const width = widths[piece.className] ?? 0
      Object.defineProperty(piece, 'getBoundingClientRect', {
        value: () => ({ width }),
        configurable: true,
      })
    }
    Object.assign(foot.style, { paddingLeft: '0px', paddingRight: '0px', columnGap: '10px' })
    for (const connected of [true, false]) {
      for (const room of [0, 80, 120, 200, 400, 800, 1200, 2000]) {
        Object.defineProperty(foot, 'clientWidth', { value: room, configurable: true })
        made.update(
          view({ ...BUSY, connected, live: connected ? '' : 'Not connected since 16:50' }),
        )
        const visible = foot.children.filter(
          (piece) => !piece.hidden && !piece.classList.contains('fb-cut'),
        )
        const needed =
          visible.reduce((sum, piece) => sum + (widths[piece.className] ?? 0), 0) +
          Math.max(0, visible.length - 1) * 10
        expect(needed, `${connected ? 'connected' : 'offline'} at ${room}`).toBeLessThanOrEqual(
          room,
        )
      }
    }
  })
})
