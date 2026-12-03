import { afterEach, beforeEach, expect, it } from 'vitest'
import { StillDocument, type StillElement } from '../scripts/still-dom.ts'

// An agent's menu goes to the page that shows all of a hand-over.

interface Menu {
  node: object
  open(row: object): void
}
// Loaded by its address: the page's own script, which has no types of its own.
const MENU = new URL('../src/assets/next/agent-menu.js', import.meta.url).href
const { agentMenuOf } = (await import(MENU)) as {
  agentMenuOf(ctx: object, on: object): Menu
}

const was = Reflect.get(globalThis, 'document')
let doc: StillDocument
beforeEach(() => {
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
})
afterEach(() => {
  Object.defineProperty(globalThis, 'document', { value: was, configurable: true, writable: true })
})

const ROW = { key: 'app/fix', id: 'app/fix', name: 'fix', project: 'app', machine: '' }

async function menuWith(off: string | null): Promise<StillElement> {
  const act = { kind: 'page', does: 'move', to: 'vps' }
  const hand = { id: 'hand:vps', label: 'Hand to vps', note: null, danger: false, divider: false }
  const menu = agentMenuOf(
    {
      ask: async () => ({ status: 200, body: { why: null, items: [{ ...hand, off, act }] } }),
      sentence: () => 'It said no',
    },
    { done: () => {} },
  )
  const node = menu.node as StillElement & { open: boolean }
  Object.assign(node, { open: false, showModal: () => (node.open = true), close: () => {} })
  menu.open(ROW)
  await new Promise((done) => setTimeout(done, 0))
  return node
}

it('goes to all of a hand-over, for that task and that machine', async () => {
  const node = await menuWith(null)
  expect(node.querySelector('a')?.getAttribute('href')).toBe('/next?v=move&at=to/vps/app/fix')
})

it('is no way there while the machine says why not', async () => {
  const node = await menuWith('not linked now')
  expect(node.querySelector('a')).toBeNull()
  expect(node.textContent).toContain('not linked now')
})
