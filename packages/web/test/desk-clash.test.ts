import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { agentsSideOf, agentsView } from '../src/assets/next/agents.js'
import { everyRow } from '../src/assets/next/folds.js'
import { HOME } from '../src/assets/next/place.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// A ⇄ is put after the name by a lazy read. The row's other parts must still be
// found by what they are when that read has put a new child among them.

const AGENT = 'parcel-api/refill-limiter'
const QUEUED = 'parcel-api/nightly-export'
const CONFLICT = { with: 'parcel-api/other', files: ['src/charge.ts'] }
type Row = ReturnType<typeof everyRow>[number]
type Agent = { row: Row; tokens: string; [key: string]: unknown }
type Queued = { row: Row; when: string; [key: string]: unknown }
type View = Omit<NonNullable<ReturnType<typeof agentsView>>, 'agents' | 'queue'> & {
  agents: Agent[]
  queue: Queued[]
}
const was = Reflect.get(globalThis, 'document')

beforeEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: new StillDocument(),
    configurable: true,
    writable: true,
  })
})

afterEach(() => {
  Object.defineProperty(globalThis, 'document', { value: was, configurable: true, writable: true })
})

const settled = () => new Promise<void>((done) => setTimeout(done, 0))

async function painted() {
  const store = emptyStore()
  applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
  const rows = everyRow(store).map((row) =>
    row.id === AGENT || row.id === QUEUED
      ? { ...row, task: { ...row.task, conflicts: [CONFLICT] } }
      : row,
  )
  const base = agentsView(store, rows, 'parcel-api', HOME, NOW) as unknown as View | null
  if (base === null) throw new Error('no agents view')
  if (!base.agents.some((one) => one.row.id === AGENT)) throw new Error('no agent row')
  if (!base.queue.some((one) => one.row.id === QUEUED)) throw new Error('no queue row')

  const view = (tokens: string, when: string, conflicts: unknown = [CONFLICT]) => ({
    ...base,
    agents: base.agents.map((one) =>
      one.row.id === AGENT
        ? { ...one, tokens, row: { ...one.row, task: { ...one.row.task, conflicts } } }
        : one,
    ),
    queue: base.queue.map((one) =>
      one.row.id === QUEUED
        ? { ...one, when, row: { ...one.row, task: { ...one.row.task, conflicts } } }
        : one,
    ),
  })
  const side = agentsSideOf()
  const node = side.node as StillElement
  const row = (selector: string, name: string): StillElement => {
    const link = [...node.querySelectorAll(selector)].find((one) => one.textContent.includes(name))
    const found = link?.closest('li')
    if (!found) throw new Error(`no ${name} row`)
    return found
  }
  const agent = () => row('a.ag', 'refill-limiter')
  const queued = () => row('a.qi', 'nightly-export')
  side.update(view('5.3M tok', 'old time'))
  await expect.poll(() => agent().querySelector('.clash')?.textContent).toBe('⇄')
  await expect.poll(() => queued().querySelector('.clash')?.textContent).toBe('⇄')
  // The still document does not load stylesheets itself; answer the one the
  // lazy clash read asked for so its timeout does not outlive the test.
  for (const sheet of node.ownerDocument.querySelectorAll('.clash-sheet'))
    sheet.dispatchEvent(new StillEvent('load'))
  return { side, view, agent, queued }
}

describe('a row wearing the clash mark', () => {
  it('keeps an agent’s new tokens on .ag-t, including before the lazy read answers', async () => {
    const { side, view, agent } = await painted()
    side.update(view('5.4M tok', 'old time'))
    // Capture this synchronously: the import's then callback has not run yet.
    const before = {
      mark: agent().querySelector('.clash')?.textContent,
      tokens: agent().querySelector('.ag-t')?.textContent,
    }
    await settled()
    expect(before).toEqual({ mark: '⇄', tokens: '5.4M tok' })
    expect(agent().querySelector('.clash')?.textContent).toBe('⇄')
    expect(agent().querySelector('.ag-t')?.textContent).toBe('5.4M tok')
  })

  it('keeps a queue row’s new time on .qi-when, including before the lazy read answers', async () => {
    const { side, view, queued } = await painted()
    side.update(view('5.3M tok', 'new time'))
    // Capture this synchronously: the import's then callback has not run yet.
    const before = {
      mark: queued().querySelector('.clash')?.textContent,
      when: queued().querySelector('.qi-when')?.textContent,
    }
    await settled()
    expect(before).toEqual({ mark: '⇄', when: 'new time' })
    expect(queued().querySelector('.clash')?.textContent).toBe('⇄')
    expect(queued().querySelector('.qi-when')?.textContent).toBe('new time')
  })

  it('updates both rows when their marks go away again', async () => {
    const { side, view, agent, queued } = await painted()
    side.update(view('5.5M tok', 'newest time', null))
    const before = {
      agentMark: agent().querySelector('.clash')?.textContent,
      queueMark: queued().querySelector('.clash')?.textContent,
      tokens: agent().querySelector('.ag-t')?.textContent,
      when: queued().querySelector('.qi-when')?.textContent,
    }
    await settled()
    expect(before).toEqual({
      agentMark: '⇄',
      queueMark: '⇄',
      tokens: '5.5M tok',
      when: 'newest time',
    })
    expect(agent().querySelector('.ag-t')?.textContent).toBe('5.5M tok')
    expect(queued().querySelector('.qi-when')?.textContent).toBe('newest time')
    for (const row of [agent(), queued()]) {
      expect(row.querySelector('.clash')?.hidden).toBe(true)
      expect(row.querySelector('.clash')?.textContent).toBe('')
    }
  })
})
