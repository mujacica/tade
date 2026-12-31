import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'
import { everyRow } from '../src/assets/next/folds.js'
import { HOME } from '../src/assets/next/place.js'
import { chainsOf } from '../src/assets/next/queue-graph.js'
import { chainIn, queuedPart, queuedView } from '../src/assets/next/queued-page.js'
import { hostsOf, queueView } from '../src/assets/next/work.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import type { SnapshotInput } from '../src/input.ts'
import { snapshotOf } from '../src/snapshot.ts'
import { queuedInput, queuedRows, TOLD } from './desk-queued-world.ts'
import { NOW, reach } from './fixtures.ts'

// The page of queued work: its order, its count and every state it can be in, over the same
// snapshot a browser gets.

const APP = 'harbor-app'

function storeOf(over: Partial<SnapshotInput> = {}) {
  const store = emptyStore()
  applySnapshot(store, snapshotOf({ ...queuedInput(over), reach: reach() }, NOW) as never)
  return store
}

function on(name: string, over: Partial<SnapshotInput> = {}) {
  const store = storeOf(over)
  const rows = everyRow(store)
  const row = rows.find((one) => one.id === `${APP}/${name}`)
  if (row === undefined) throw new Error(`no ${name}`)
  const host = hostsOf(store, HOME).find((one) => one.project === APP)
  if (host === undefined) throw new Error('no project')
  const queue = queueView(host, rows, NOW)
  const stands = queue.items.find((one) => one.row.id === row.id)?.stands
  return { store, rows, row, queue, view: queuedView(row, rows, NOW, stands) }
}

/** The queue as it is with one wait of one piece over. */
const finished = (name: string, wait: string) =>
  queuedRows().map((one) => {
    if (one.task !== `${APP}/${name}` || one.state.kind !== 'waiting') return one
    const left = one.state.on.filter((task) => task !== `${APP}/${wait}`)
    return {
      ...one,
      state: { ...one.state, on: left },
      waitsOn: one.waitsOn.map((each) =>
        each.task === `${APP}/${wait}` ? { ...each, finishedAt: NOW } : each,
      ),
    }
  })

describe('where a queued task stands', () => {
  it.each([
    ['one-wait', 'Waits for 1 task'],
    ['six-waits', 'Waits for 4 of 6'],
    ['other-project', 'Waits for 1 task'],
    ['approval', 'Waits for your approval'],
    ['a-time', 'Starts at '],
    ['a-label', 'Held: it needs os-macos, xcode'],
    ['held', 'Held: Keyboard shortcuts on the Mac failed'],
    ['paused', 'Paused'],
    ['parked', 'Parked'],
    ['next', 'Starts next'],
    ['chain', 'Waits for 1 of 2'],
  ])('%s is said in one line: %s', (name, said) => {
    const { view } = on(name)
    expect(view.stands).toContain(said)
    // Never next while something holds it.
    if (view.open.length > 0) expect(view.stands).not.toMatch(/next/i)
  })
})

describe('what it waits for', () => {
  it('is one line a task, those still holding first, the finished ones after', () => {
    const { view } = on('six-waits')
    expect(view.open.map((one) => [one.mark, one.name])).toEqual([
      ['work', 'Threads on the Duo, closed and open'],
      ['idle', 'The page of a queued task'],
      ['need', 'Push tokens that outlive a reinstall'],
      ['fail', 'Keyboard shortcuts on the Mac'],
    ])
    expect(view.done.map((one) => [one.mark, one.name, one.now])).toEqual([
      ['done', 'One palette for both apps', expect.stringMatching(/^Finished .* ago$/)],
      ['done', 'Line icons in place of glyphs', expect.stringMatching(/^Finished .* ago$/)],
    ])
    const all = [...view.open, ...view.done]
    expect(new Set(all.map((one) => one.key)).size).toBe(6)
    // What it is doing and why it is waited for are two lines, never one.
    for (const one of all) {
      expect(one.why).not.toBe('')
      expect(one.now).not.toContain(one.why)
      expect(one.task).toBe(one.key)
    }
  })

  it('says a project only where it is not its own', () => {
    expect(on('other-project').view.open.map((one) => one.project)).toEqual(['parcel-api'])
    for (const one of on('six-waits').view.open) expect(one.project).toBe('')
  })

  it('says of an approval that it is yours to give', () => {
    const [plan] = on('approval').view.open
    expect(plan).toMatchObject({ mark: 'need', now: 'Finished, and waits for you to approve it' })
    // Its document is under it, a press away.
    expect(on('approval').view.open[1]).toMatchObject({
      name: 'plan.md',
      now: 'Read it, and approve it there',
      task: expect.stringContaining('plan.md'),
    })
  })

  it('keeps a failed one among those holding it', () => {
    const { view } = on('held')
    expect(view.open.map((one) => one.mark)).toEqual(['fail'])
    expect(view.done).toHaveLength(4)
  })

  it('says no reason where nobody wrote one, rather than that there is none', () => {
    const queue = queuedRows().map((one) => ({
      ...one,
      waitsOn: one.waitsOn.map((each) => ({ ...each, why: '' })),
    }))
    for (const one of on('six-waits', { queue }).view.open) expect(one.why).toBe('')
  })

  it('counts by the queue where an older Tade says no finish times', () => {
    const queue = queuedRows().map((one) => ({
      ...one,
      waitsOn: one.waitsOn.map(({ task, why }) => ({ task, why })),
    }))
    const { view } = on('six-waits', { queue })
    expect(view.stands).toBe('Waits for 4 of 6')
    expect(view.done.map((one) => one.now)).toEqual(['Finished', 'Finished'])
  })
})

describe('what waits on it, and the facts of it', () => {
  it('lists what waits on it, each with where that stands', () => {
    expect(on('chain').view.next.map((one) => one.now)).toEqual([
      'Waits for 1 task',
      'Waits for 3 tasks',
    ])
    expect(on('paused').view.next).toEqual([])
  })

  it('says only what means something before a start', () => {
    const { view } = on('six-waits')
    expect(view.facts.map((one) => one.name)).toEqual([
      'Asked by',
      'Model',
      'Size',
      'Needs',
      'Not before',
    ])
    expect(view.facts).toContainEqual({ name: 'Needs', said: 'macOS, Xcode' })
    expect(view.facts).toContainEqual({ name: 'Model', said: 'claude-opus-5-5' })
    for (const { view: each } of ['next', 'paused', 'a-time'].map((name) => on(name)))
      for (const one of each.facts) {
        expect(one.name).not.toMatch(/branch|checks|spen/i)
        expect(one.said).not.toMatch(/not run|not recorded|^0|\$0/)
      }
  })

  it('draws the chain only where it is more than a step each way', () => {
    const deep = on('chain')
    const drawn = chainIn(deep.row, deep.queue, chainsOf)
    expect(drawn?.chains[0]?.boxes.filter((box) => box.here).map((box) => box.id)).toEqual([
      `${APP}/chain`,
    ])
    // Another wait of a neighbour is on that one's page, not this one's picture.
    expect(drawn?.chains[0]?.boxes.map((box) => box.id)).not.toContain(`${APP}/next`)
    const flat = on('six-waits')
    expect(chainIn(flat.row, flat.queue, chainsOf)).toBeNull()
  })
})

describe('the page drawn', () => {
  const was = Reflect.get(globalThis, 'document')
  beforeEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: new StillDocument(),
      configurable: true,
      writable: true,
    })
  })
  afterEach(() => {
    Object.defineProperty(globalThis, 'document', {
      value: was,
      configurable: true,
      writable: true,
    })
  })

  const answer = (key: string, long: string) => ({
    kind: 'ok',
    status: 200,
    body: { parts: [{ rows: [{ key, long }] }] },
  })
  function page(ask: (path: string) => Promise<unknown>) {
    let now = on('six-waits')
    const part = queuedPart({
      ask,
      store: () => now.store,
      rows: () => now.rows,
      session: () => ({}),
      place: () => HOME,
    })
    return {
      node: part.node as StillElement,
      show(name: string, over: Partial<SnapshotInput> = {}) {
        now = on(name, over)
        part.update(now.row, NOW)
      },
    }
  }
  const settled = async () => {
    for (let n = 0; n < 20; n += 1) await Promise.resolve()
  }
  const lines = (node: StillElement) => node.querySelectorAll('.qp-row')
  const section = (node: StillElement, title: string) =>
    node.querySelectorAll('.set-sec').find((one) => one.firstChild?.textContent === title)

  it('is in the order it is read in, and moves a wait down as it finishes', async () => {
    const { node, show } = page(async () => answer(`${APP}/chain`, TOLD))
    show('chain')
    await settled()
    const titles = node
      .querySelectorAll('.set-sec')
      .filter((one) => !one.hidden)
      .map((one) => one.firstChild?.textContent)
    expect(titles).toEqual(['Waits for', 'What it will do', 'What waits on it', 'Before it starts'])
    expect(node.querySelector('.qp-stands')?.textContent).toContain('Waits for 1 of 2')
    expect(lines(node)[0]?.classList.contains('is-met')).toBe(false)
    show('chain', { queue: finished('chain', 'threads-on-duo') })
    expect(section(node, 'Waits for')?.querySelectorAll('.is-met')).toHaveLength(2)
  })

  it('says a drawing that did not load, and asks for it again on the next paint', async () => {
    let loads = 0
    vi.doMock('../src/assets/next/queue-graph.js', () => {
      loads += 1
      throw new Error('no signal')
    })
    try {
      const { node, show } = page(async () => answer('', ''))
      Object.defineProperty(node, 'clientWidth', { value: 1000 })
      show('six-waits')
      const chain = section(node, 'The chain it is in')
      await vi.waitFor(() => expect(chain?.textContent).toContain('Its drawing did not load'))
      expect(chain?.hidden).toBe(false)
      show('six-waits')
      await vi.waitFor(() => expect(loads).toBe(2))
    } finally {
      vi.doUnmock('../src/assets/next/queue-graph.js')
    }
  })

  it('folds the finished ones of a long list to a line that opens', () => {
    const { node, show } = page(async () => answer('', ''))
    show('six-waits')
    const fold = node.querySelector('.qp-done')
    expect(fold?.hidden).toBe(false)
    expect(fold?.querySelector('summary')?.textContent).toBe('2 finished')
    expect(fold?.querySelectorAll('.qp-row')).toHaveLength(2)
    show('chain')
    expect(fold?.hidden).toBe(true)
  })

  it('reads all it will be told once, again when that moves, and says when it could not', async () => {
    const ask = vi.fn(async (_path: string): Promise<unknown> => answer(`${APP}/six-waits`, TOLD))
    const { node, show } = page(ask)
    show('six-waits')
    await settled()
    show('six-waits')
    expect(ask).toHaveBeenCalledTimes(1)
    const told = node.querySelector('.qp-told')
    expect(told?.querySelector('strong')?.textContent).toBe('without')
    expect(told?.classList.contains('is-folded')).toBe(true)
    ask.mockResolvedValue({ kind: 'gone', status: 0, body: null })
    show('six-waits', { queue: queuedRows().map((one) => ({ ...one, rev: 'moved' })) })
    await settled()
    expect(ask).toHaveBeenCalledTimes(2)
    // What was read before stays, under the words that say it may be behind.
    expect(told?.textContent).toContain('without')
    expect(node.textContent).toContain('could not be read just now')
  })
})
