import { afterEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import type { MenuItemIn } from '../src/agent-menu.ts'
import { agentHeadRead } from '../src/assets/next/agent-head-later.js'
import { everyRow } from '../src/assets/next/folds.js'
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
  remove: {
    lines: [
      'Nothing has said it is finished.',
      'Its work is in the project’s checkout, which stays.',
      'Takes it off the list; the checkout and the conversation stay.',
    ],
    anyway: true,
    resume: false,
    finish: true,
  },
}

afterEach(() => vi.unstubAllGlobals())

function face(items: MenuItemIn[]) {
  const doc = new StillDocument()
  const make = doc.createElement.bind(doc)
  doc.createElement = (tag) =>
    Object.assign(make(tag), { getBoundingClientRect: () => ({ height: 40 }) })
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
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
  const sent: { path: string; body: Record<string, unknown> }[] = []
  const record = deskWorkOf(() => deskWork())
  const it = paneOf({
    ask: async (method: string, path: string, body: Record<string, unknown>) => {
      if (method === 'POST') {
        sent.push({ path, body })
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
  const dialog = node.querySelector('.wmenu') as StillElement
  const settle = async () => {
    for (let n = 0; n < 40; n++) {
      await Promise.resolve()
      for (const draw of frames.splice(0)) draw()
    }
  }
  return {
    node,
    dialog,
    sent,
    async open(row: Record<string, unknown>) {
      it.update({ row, now: NOW, none: '' })
      await settle()
    },
    async menu() {
      it.menu()
      await settle()
    },
    async pick(label: string) {
      const button = dialog.querySelectorAll('button').find((one) => one.textContent === label)
      if (!button) throw new Error(`no ${label} in ${dialog.textContent}`)
      button.dispatchEvent(new StillEvent('click'))
      await settle()
    },
  }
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

  it('asks before removal, names what is kept, and sends the revision that was confirmed', async () => {
    const page = face([removal])
    await page.open(source)
    await page.menu()
    await page.pick('Remove agent…')
    expect(page.sent).toEqual([])
    expect(page.dialog.textContent).toContain('Nothing has said it is finished.')
    expect(page.dialog.textContent).toContain('the checkout and the conversation stay.')
    await page.pick('Keep it')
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

  it('uses the terminal’s own Mark finished and Stop agent presses once the menu is read', async () => {
    const page = face([
      verb('mark-done', 'Mark finished', { kind: 'verb', verb: 'done' }),
      verb('stop', 'Stop agent', { kind: 'verb', verb: 'stop' }),
    ])
    await page.open(source)
    await page.menu()
    await page.pick('Mark finished')
    expect(page.sent.map((one) => one.path)).toEqual(['/api/act/done'])
    await page.menu()
    await page.pick('Stop agent')
    expect(page.sent.map((one) => one.path)).toEqual(['/api/act/done', '/api/act/stop'])
  })
})
