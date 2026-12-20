import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument } from '../scripts/still-dom.ts'
import { everyRow } from '../src/assets/next/folds.js'
import { paneOf } from '../src/assets/next/pane.js'
import { HOME } from '../src/assets/next/place.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { deskInput } from './desk-world.ts'
import { NOW } from './fixtures.ts'

// `agent-head.js` is read when an agent is first opened, never with the page
// (`agent-head-later.js`): a pane with nothing open in it does not read it, or
// a phone pays for it on its first visit (`scripts/browser-desk.ts`'s weight).

const read = vi.hoisted(() => ({ times: 0 }))
vi.mock('../src/assets/next/agent-head.js', async (original) => {
  read.times += 1
  return await original()
})

const KEPT = [
  'document',
  'requestAnimationFrame',
  'matchMedia',
  'EventSource',
  'addEventListener',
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
applySnapshot(store, projector(deskInput(), NOW).snapshot())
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

describe('the pane, before an agent is opened', () => {
  it('does not read what draws an agent until one is opened', async () => {
    const pane = paneOf(ctx)
    pane.update({ row: null, now: NOW, none: 'Pick something.', alone: false })
    pane.update({ row: null, now: NOW, none: 'It is not here now.', alone: true })
    await vi.dynamicImportSettled()
    expect(read.times).toBe(0)
    const row = rows.find((one) => one.name === 'refill-limiter')
    pane.update({ row, now: NOW, none: '', alone: true })
    await vi.dynamicImportSettled()
    expect(read.times).toBe(1)
  })
})
