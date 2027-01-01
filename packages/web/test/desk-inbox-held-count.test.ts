import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import type { Row } from '../src/assets/next/folds.js'
import { UNDO_MS } from '../src/assets/next/inbox-card.js'
import { inboxHeldOf } from '../src/assets/next/inbox-held.js'
import { HOME } from '../src/assets/next/place.js'
import { NOW } from './fixtures.ts'

// The count is one projection of the rows the card is turning through. These
// tests drive the real held card, with the machine's snapshot deliberately
// left stale: an answer is visible here before the machine catches up.

let document!: StillDocument

const keyOf = (id: string) => `\u001f${id}`

const asked = (n: number, project = 'app'): Row =>
  ({
    kind: 'asked',
    key: keyOf(`asked:q${n}`),
    id: null,
    project,
    name: `Question ${n}?`,
    group: 'need',
    task: null,
    queued: null,
    at: NOW - n,
    what: '',
    folded: 'asks',
    waiting: {
      key: `asked:q${n}`,
      rev: `person:q${n}`,
      asked: `q${n}`,
      options: ['A', 'B'],
      recommended: 0,
      says: { words: `Question ${n}?` },
      owner: 'person',
      seen: false,
      later: null,
      returned: false,
    },
  }) as Row

const activeRows = (view: { sections: { rows?: unknown[] }[] }) =>
  view.sections.flatMap((section) => section.rows ?? [])

function heldWith(rows: Row[], status = 200) {
  let place = { ...HOME }
  const store = { inbox: { waiting: [], answered: [], left: null }, had: true }
  const badge = {
    setAppBadge: vi.fn(() => Promise.resolve()),
    clearAppBadge: vi.fn(() => Promise.resolve()),
  }
  vi.stubGlobal('navigator', badge)
  const paint = vi.fn(() => draw())
  const ctx = {
    ask: async () => ({ status, body: { said: status === 200 ? 'Done.' : 'Refused.' } }),
    sentence: () => 'Done.',
    announce: () => {},
    session: () => ({ device: 'one' }),
    store: () => store,
    rows: () => rows,
    revOf: () => 'r1',
    back: () => {},
    screen: () => {},
    paint,
  }
  const held = inboxHeldOf(ctx, {
    place: () => place,
    go: (next: typeof place) => {
      place = next
    },
    replace: (next: typeof place) => {
      place = next
    },
    keyOf,
    monogramOf: String,
  })
  function draw() {
    held.rows(rows, [], NOW)
    const sections = held.sections(store, NOW)
    const front = held.front(sections, NOW, false)
    held.card.update({ row: front.row, queue: front.queue, now: NOW, machine: '', alone: false })
    held.heed(true, false)
    return { ...front, sections }
  }
  draw()
  return { held, badge, paint, draw, ctx }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  document = new StillDocument()
  vi.stubGlobal('document', document)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the Inbox count while an answer is held', () => {
  it('drops one of six from the card and every count made from the same rows', async () => {
    const rows = [
      ...Array.from({ length: 3 }, (_, n) => asked(n + 1)),
      ...Array.from({ length: 3 }, (_, n) => asked(n + 4, 'shop')),
    ]
    const at = heldWith(rows)
    expect(at.held.need()).toBe(6)
    expect(at.held.waiting()).toHaveLength(6)
    expect(document.title).toBe('(6) Tade')

    const before = at.draw()
    expect(activeRows(before)).toHaveLength(6)
    const first = before.row
    await at.held.card.pick(0)
    const after = at.draw()

    expect(activeRows(after)).toHaveLength(5)
    expect(at.held.need()).toBe(5)
    expect(at.held.waiting()).toHaveLength(5)
    // The project and machine projections use these same effective rows.
    expect(
      at.held.need(
        null,
        rows.filter((row) => row.project === first?.project),
      ),
    ).toBe(2)
    expect(
      at.held.need(
        null,
        rows.filter((row) => row.project !== first?.project),
      ),
    ).toBe(3)
    expect(document.title).toBe('(5) Tade')
    expect(at.badge.setAppBadge).toHaveBeenLastCalledWith(5)
    expect(at.held.card.node.textContent).toContain('1 of 5')
    expect(at.held.card.node.textContent).not.toContain('1 of 6')
  })

  it('puts an answer taken back by Undo into every count again', async () => {
    const at = heldWith(Array.from({ length: 6 }, (_, n) => asked(n + 1)))
    await at.held.card.pick(0)
    at.draw()
    expect(at.held.need()).toBe(5)

    at.held.card.undo()
    const restored = at.draw()

    expect(activeRows(restored)).toHaveLength(6)
    expect(at.held.need()).toBe(6)
    expect(at.held.waiting()).toHaveLength(6)
    expect(document.title).toBe('(6) Tade')
    expect(at.badge.setAppBadge).toHaveBeenLastCalledWith(6)
    expect(at.held.card.node.textContent).toContain('1 of 6')
  })

  it('puts a refused answer back and asks for a repaint', async () => {
    const at = heldWith(
      Array.from({ length: 6 }, (_, n) => asked(n + 1)),
      409,
    )
    await at.held.card.pick(0)
    at.draw()
    expect(at.held.need()).toBe(5)

    await vi.advanceTimersByTimeAsync(UNDO_MS)
    await Promise.resolve()
    const restored = at.draw()

    expect(activeRows(restored)).toHaveLength(6)
    expect(at.held.need()).toBe(6)
    expect(at.held.waiting()).toHaveLength(6)
    expect(document.title).toBe('(6) Tade')
    expect(at.paint).toHaveBeenCalled()
  })

  it('shows no number when the last item is answered', async () => {
    const at = heldWith([asked(1)])
    await at.held.card.pick(0)
    const after = at.draw()

    expect(activeRows(after)).toHaveLength(0)
    expect(at.held.need()).toBe(0)
    expect(at.held.waiting()).toEqual([])
    expect(document.title).toBe('Tade')
    expect(at.badge.clearAppBadge).toHaveBeenCalled()
    expect(at.held.card.node.textContent).not.toContain('1 of 0')
  })
})
