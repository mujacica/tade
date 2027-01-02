import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import type { MenuItemIn } from '../src/agent-menu.ts'
import { positionOf } from '../src/assets/next/agent-action-list.js'
import { agentHeadRead } from '../src/assets/next/agent-head-later.js'
import { rowActions } from '../src/assets/next/agent-row-actions.js'
import { everyRow } from '../src/assets/next/folds.js'
import { UNDO_MS } from '../src/assets/next/inbox-card.js'
import { paneOf } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskWork, deskWorkOf } from './desk-work-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

await agentHeadRead()

const device = { device: 'dev_7f3a9c21' }
const store = emptyStore()
applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
function working() {
  const row = everyRow(store).find((one) => one.name === 'refill-limiter')
  if (!row) throw new Error('no working agent in the fixture')
  return row
}
const source = working()
const verb = (id: string, label: string, act: MenuItemIn['act']): MenuItemIn => ({
  id,
  label,
  act,
  note: null,
  off: null,
  danger: false,
  divider: false,
})
const removal: MenuItemIn = {
  ...verb('remove', 'Remove agent…', { kind: 'verb', verb: 'remove' }),
  danger: true,
  remove: {
    lines: [
      'Nothing has said it is finished.',
      'Takes it off the list. Its work and conversation stay.',
    ],
    anyway: true,
    resume: false,
    finish: true,
  },
}
/** A finished agent in the shared checkout: the window's `×` closes it without a word (`removeAsks`). */
const finishedRemoval: MenuItemIn = {
  ...removal,
  remove: {
    lines: ['Takes it off the list. Its work and conversation stay.'],
    anyway: false,
    resume: false,
    finish: false,
  },
}

// A pane's work asks again on intervals nothing clears, as a page that lives as long as it does
// (`agent-work.js`); on real timers they outlive the stubbed `document` and throw after teardown.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearTimeout', 'clearInterval'] })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const key = (node: StillElement, name: string) =>
  node.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: name, target: node }))

function face(
  items: MenuItemIn[],
  phone = false,
  shares: (body: Record<string, unknown>) => object = () => SHARED,
) {
  const doc = new StillDocument()
  const make = doc.createElement.bind(doc)
  doc.createElement = (tag) =>
    Object.assign(make(tag), {
      getBoundingClientRect: () => ({ height: 40, top: 50, bottom: 90, right: 620 }),
    })
  Object.defineProperties(doc.documentElement, {
    clientWidth: { value: 640 },
    clientHeight: { value: 480 },
  })
  const frames: (() => void)[] = []
  vi.stubGlobal('document', doc)
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      close() {}
    },
  )
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query.includes('720px') }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const record = deskWorkOf(() => deskWork())
  const it = paneOf({
    ask: async (method: string, path: string, body: Record<string, unknown>) => {
      if (method === 'POST') {
        sent.push({ path, body })
        if (path === '/api/shares') return { status: 200, body: shares(body) }
        return { status: 200, body: { said: 'done' } }
      }
      if (path.endsWith('/menu')) return { status: 200, body: { items } }
      if (!path.includes('/work')) return { status: 200, body: {} }
      const work = await record.page(
        source.id,
        {
          thread: null,
          record: null,
          before: null,
          after: null,
          limit: 50,
        },
        new AbortController().signal,
      )
      return { status: 200, body: JSON.parse(work) }
    },
    session: () => device,
    rows: () => [source],
    store: () => store,
    place: () => HOME,
    now: () => NOW,
    revOf: () => 7,
    sentence: () => '',
    announce: () => {},
  })
  const node = it.node as StillElement
  doc.body.append(node)
  const scroll = node.querySelector('.work-scroll') as StillElement
  Object.defineProperty(scroll, 'clientHeight', { value: 600 })
  Object.defineProperty(scroll, 'scrollHeight', { value: 600 })
  const list = node.querySelector('.tlist') as StillElement
  Object.defineProperty(list, 'clientWidth', { value: 700 })
  const settle = async () => {
    for (let n = 0; n < 40; n++) {
      await Promise.resolve()
      for (const draw of frames.splice(0)) draw()
    }
  }
  return {
    doc,
    node,
    get dialog() {
      return doc.querySelector('.wmenu[open]') as StillElement
    },
    get confirm() {
      return doc.querySelector('.over.confirm[open]') as StillElement
    },
    get dropdown() {
      return doc.querySelector('.agent-actions[open]') as StillElement
    },
    sent,
    settle,
    row(task = source.task, session: object | null = device) {
      const one = {
        row: { ...source, task },
        name: source.name,
        href: '/?t=parcel-api/refill-limiter',
      }
      const item = Object.assign(doc.createElement('li'), { tadeRow: one })
      const actions = rowActions(item, { session: () => session }, it, true)
      item.append(actions.node)
      doc.body.append(item)
      actions.update(one)
      return item
    },
    async open(row: Record<string, unknown>) {
      it.update({ row, now: NOW, none: '' })
      await settle()
    },
    async menu() {
      it.menu()
      await settle()
    },
    async pick(label: string) {
      const button = doc
        .querySelectorAll('dialog[open] button')
        .find(
          (one) => (one.querySelector('.action-label')?.textContent ?? one.textContent) === label,
        )
      if (!button) throw new Error(`no ${label} in the open actions`)
      button.click()
      await settle()
    },
  }
}

/** The machine's answer to Share: one link made, read and comment, a week left. */
const SHARED = {
  enabled: true,
  days: 7,
  comments: true,
  most: 200,
  cannot: null,
  made: { id: '0123456789abcdef', link: `https://m.local/shared#${'a'.repeat(32)}` },
  shares: [
    {
      id: '0123456789abcdef',
      comments: true,
      until: new Date(NOW + 7 * 86_400_000).toISOString(),
    },
  ],
}

describe('Away agent actions', () => {
  it('reads old work without starting the agent or showing a live composer or shell', async () => {
    const page = face([])
    await page.open({
      ...source,
      group: 'done',
      task: { ...source.task, mark: 'done', lane: 'stopped' },
    })
    expect(page.node.querySelectorAll('.ti').length).toBeGreaterThan(0)
    expect(page.node.querySelector('.dock')?.hidden).toBe(true)
    expect(page.node.querySelector('.to-shells')?.hidden).toBe(true)
    expect(page.sent).toEqual([])
    await page.open(source)
    expect(page.node.querySelector('.dock')?.hidden).toBe(false)
  })

  it('asks before removal only where the window would, names what is kept, and sends the revision confirmed', async () => {
    const page = face([removal])
    await page.open(source)
    await page.menu()
    await page.pick('Remove agent…')
    expect(page.sent).toEqual([])
    expect(page.confirm.textContent).toContain('Nothing has said it is finished.')
    expect(page.confirm.textContent).toContain('Its work and conversation stay.')
    // Its other answers beside Keep and the act, the act last.
    expect(
      page.confirm.querySelectorAll('.confirm-acts .btn').map((one) => one.textContent),
    ).toEqual(['Keep', 'Mark finished', 'Remove anyway'])
    await page.pick('Keep')
    expect(page.sent).toEqual([])
    await page.menu()
    await page.pick('Remove agent…')
    await page.open({ ...source, task: { ...source.task, rev: 'moved' } })
    await page.pick('Remove anyway')
    expect(page.sent).toEqual([
      {
        path: '/api/act/remove',
        body: expect.objectContaining({ was: source.task.rev, confirm: true }),
      },
    ])
  })

  it('removes a finished agent with nothing to lose at once, with a moment to undo it', async () => {
    const page = face([finishedRemoval])
    await page.open(source)
    await page.menu()
    await page.pick('Remove agent…')
    // No question, as the window's `×`: a toast, and nothing sent while Undo can take it back.
    expect(page.confirm).toBeNull()
    expect(page.doc.querySelector('.toast')?.textContent).toContain(`Removed ${source.name}.`)
    expect(page.sent).toEqual([])
    page.doc.querySelector('.toast-undo')?.click()
    vi.advanceTimersByTime(UNDO_MS + 1)
    await page.settle()
    expect(page.sent).toEqual([])
    await page.menu()
    await page.pick('Remove agent…')
    vi.advanceTimersByTime(UNDO_MS + 1)
    await page.settle()
    expect(page.sent).toEqual([
      { path: '/api/act/remove', body: expect.objectContaining({ was: source.task.rev }) },
    ])
  })

  it('uses the terminal’s own Mark finished and Stop agent presses, each one press as there', async () => {
    const page = face([
      verb('mark-done', 'Mark finished', { kind: 'verb', verb: 'done' }),
      verb('stop', 'Stop agent', { kind: 'verb', verb: 'stop' }),
    ])
    await page.open(source)
    await page.menu()
    await page.pick('Mark finished')
    expect(page.dropdown).toBeNull()
    expect(page.confirm).toBeNull()
    expect(page.sent.map((one) => one.path)).toEqual(['/api/act/done'])
    await page.menu()
    await page.pick('Stop agent')
    expect(page.sent.map((one) => one.path)).toEqual(['/api/act/done', '/api/act/stop'])
  })

  it('draws the one permitted shortcut for each state, and shares the same act doors', async () => {
    const page = face([removal])
    for (const [mark, lane, action, label] of [
      ['working', 'running', 'stop', 'Stop agent'],
      ['stopped', 'stopped', 'start', 'Resume agent'],
      ['stopped', 'none', 'start', 'Start agent'],
      ['needs-you', 'running', 'stop', 'Stop agent'],
      ['idle', 'running', 'stop', 'Stop agent'],
      ['done', 'stopped', 'remove', 'Close agent'],
    ] as const) {
      const task = { ...source.task, mark, lane, can: [{ verb: action, how: 'now' as const }] }
      const row = page.row(task)
      expect(row.querySelector('.side-row-quick')?.getAttribute('aria-label')).toBe(
        `${label}: ${source.name}`,
      )
      expect(page.row(task, { ...device, clear: true }).querySelector('.side-row-quick')).toBeNull()
      if (action === 'start' && lane === 'none') continue // First start has its own size flow.
      row.querySelector('.side-row-quick')?.click()
      await page.settle()
      if (action === 'remove') {
        expect(page.sent.some((one) => one.path.endsWith('/remove'))).toBe(false)
        expect(page.confirm.textContent).toContain('Its work and conversation stay.')
        await page.pick('Remove anyway')
      }
      expect(page.sent.at(-1)).toMatchObject({
        path: `/api/act/${action}`,
        body: { was: task.rev },
      })
    }
  })

  it('shares its changes in one press: the link made, copied and drawn in the menu', async () => {
    // On fake timers, as a pane's work asks again on intervals nothing clears (`agent-work.js`):
    // on real ones they outlive the stubbed `document` and throw after teardown.
    vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearTimeout', 'clearInterval'] })
    try {
      await sharesInOnePress()
    } finally {
      vi.useRealTimers()
    }
  })

  async function sharesInOnePress() {
    const page = face([verb('share', 'Share its changes', { kind: 'page', does: 'share' })])
    const copied: string[] = []
    vi.stubGlobal('location', { origin: 'https://m.local' })
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (text: string) => void copied.push(text) },
    })
    await page.open(source)
    await page.menu()
    await page.pick('Share its changes')
    // `shares.js` is read on the press: paced by the copy, never by a sleep.
    await vi.waitFor(async () => {
      await page.settle()
      expect(copied).toHaveLength(1)
    })
    expect(page.sent).toEqual([
      {
        path: '/api/shares',
        body: {
          press: 'make',
          project: 'parcel-api',
          task: source.id,
          document: null,
          changes: true,
        },
      },
    ])
    expect(copied).toEqual([SHARED.made.link])
    expect(page.dialog.querySelector('.share-said')?.textContent).toBe('Link copied · 7 days left')
    expect((page.dialog.querySelector('.share-link') as unknown as { value: string }).value).toBe(
      SHARED.made.link,
    )
    // Put away, the menu goes with it rather than staying open on nothing.
    page.dialog.querySelector('[aria-label="Put this away"]')?.click()
    expect(page.dialog).toBeNull()
  }

  it('hands what Share made to somebody on the linked server, its people asked for once it is up', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearTimeout', 'clearInterval'] })
    try {
      await handsItToSomebody()
    } finally {
      vi.useRealTimers()
    }
  })

  async function handsItToSomebody() {
    const until = new Date(NOW + 7 * 86_400_000).toISOString()
    const given: { to: string; name: string; until: string }[] = []
    const people = [
      { id: 'u_2', name: 'Ana' },
      { id: 'u_3', name: 'Bo' },
    ]
    const page = face(
      [verb('share', 'Share its changes', { kind: 'page', does: 'share' })],
      false,
      (body) => {
        if (body.press !== 'people') return { ...SHARED, picks: 'ipax', there: null }
        if (body.to === 'u_2') given.push({ to: 'u_2', name: 'Ana', until })
        const said = body.to === null ? null : 'Shared with Ana.'
        return {
          ...SHARED,
          made: null,
          picks: 'ipax',
          there: { server: 'ipax', people, more: 3, given: [...given], said },
        }
      },
    )
    vi.stubGlobal('location', { origin: 'https://m.local' })
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => {} } })
    await page.open(source)
    await page.menu()
    await page.pick('Share its changes')
    await vi.waitFor(async () => {
      await page.settle()
      expect(page.dialog.querySelector('.share-people select')).not.toBeNull()
    })
    // Asked for once the sheet is up, for the share just made: nobody has it yet.
    expect(page.sent.at(-1)).toEqual({
      path: '/api/shares',
      body: { press: 'people', id: SHARED.made.id, to: null },
    })
    const row = page.dialog.querySelector('.share-people') as StillElement
    expect(row.querySelector('.share-said')?.textContent).toBe('On ipax · 3 more on its desk')
    const pick = row.querySelector('select') as StillElement
    expect(pick.querySelectorAll('option').map((one) => one.textContent)).toEqual(['Ana', 'Bo'])
    expect(pick.getAttribute('aria-label')).toBe('Share with somebody on ipax')
    pick.value = 'u_2'
    ;(row.querySelector('button') as StillElement).click()
    await vi.waitFor(async () => {
      await page.settle()
      expect(row.querySelector('.share-said')?.textContent).toBe(
        'Shared with Ana. · 3 more on its desk',
      )
    })
    expect(page.sent.at(-1)?.body).toEqual({ press: 'people', id: SHARED.made.id, to: 'u_2' })
    // Who has it is no longer offered.
    expect(row.querySelectorAll('option').map((one) => one.textContent)).toEqual(['Bo'])
  }

  it('opens from a row with the arrow keys, wraps across sections, and dismisses without acting', async () => {
    const page = face([
      { ...verb('start', 'Start agent', { kind: 'verb', verb: 'start' }), off: 'running' },
      { ...verb('changes', 'Show changes', { kind: 'page', does: 'changes' }), note: '57 files' },
      removal,
    ])
    const button = page.row().querySelector('.side-row-more') as StillElement
    key(button, 'ArrowUp')
    await page.settle()
    const menu = page.dropdown
    expect(menu.hasAttribute('data-still-modal')).toBe(false)
    const rows = menu.querySelectorAll('[role="menuitem"]')
    expect(rows.map((row) => row.textContent)).toEqual([
      'Start agentrunning',
      'Show changes57 files',
      'Remove agent…',
    ])
    expect(page.doc.activeElement).toBe(rows[2])
    key(menu, 'ArrowDown')
    expect(page.doc.activeElement).toBe(rows[0])
    expect(rows[0]?.getAttribute('aria-disabled')).toBe('true')
    rows[0]?.click()
    expect(menu.open).toBe(true)
    key(menu, 'ArrowDown')
    expect(page.doc.activeElement).toBe(rows[1])
    expect(key(menu, 'Escape')).toBe(false)
    expect(menu.open).toBe(false)
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(page.doc.activeElement).toBe(button)
    button.click()
    await page.settle()
    page.doc.body.click()
    expect(menu.open).toBe(false)
    button.click()
    await page.settle()
    menu.querySelector('a')?.click()
    expect(menu.open).toBe(false)
    expect(page.sent).toEqual([])
  })

  it('uses the same dense rows inside a phone sheet and closes from its backdrop', async () => {
    const page = face([removal], true)
    page.row().querySelector('.side-row-more')?.click()
    await page.settle()
    const sheet = page.dropdown
    expect(sheet.classList.contains('is-sheet')).toBe(true)
    expect(sheet.hasAttribute('data-still-modal')).toBe(true)
    expect(sheet.querySelector('.action-label')?.textContent).toBe('Remove agent…')
    sheet.dispatchEvent(Object.assign(new StillEvent('click'), { target: sheet, clientY: 10 }))
    expect(sheet.open).toBe(false)
  })

  it('aligns to the trigger and flips or clamps at the viewport edges', () => {
    const screen = { width: 640, height: 480 }
    expect(positionOf({ top: 30, bottom: 60, right: 100 }, 320, 200, screen)).toEqual({
      left: 8,
      top: 64,
      maxHeight: 408,
    })
    expect(positionOf({ top: 400, bottom: 435, right: 649 }, 320, 200, screen)).toEqual({
      left: 312,
      top: 196,
      maxHeight: 388,
    })
    expect(positionOf({ top: 270, bottom: 300, right: 500 }, 320, 400, screen)).toEqual({
      left: 180,
      top: 8,
      maxHeight: 258,
    })
  })
})
