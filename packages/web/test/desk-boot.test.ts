import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Listening, StillDocument, StillElement, StillEvent, SVG } from '../scripts/still-dom.ts'
import { copyFrame, type Starts } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The Desk's own page, started in the stand-in document as a browser starts it:
// what it reads only once it needs it (`boot.js`'s `readAsked`), asked for once
// there is some, and asked for again on a later paint where that failed. How it
// looks and how long it takes is a real browser's (`scripts/browser-desk.ts`).

const ASKED = '../src/assets/next/asked-rows.js'

const GLOBALS = [
  'document',
  'self',
  'location',
  'history',
  'navigator',
  'localStorage',
  'matchMedia',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setInterval',
  'fetch',
  'EventSource',
  'addEventListener',
  'removeEventListener',
  'Element',
  'HTMLElement',
] as const
const was = GLOBALS.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
)

let doc: StillDocument
let frames: (() => void)[]
let streams: Listening[]
/** How often the module was read, and how many of those fail first. */
let reads: number
let failing: number

beforeEach(() => {
  vi.resetModules()
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  reads = 0
  failing = 0
  vi.doMock(ASKED, async (real) => {
    reads += 1
    if (reads <= failing) throw new Error('the connection was lost')
    return await real()
  })
  frames = []
  streams = []
  doc = new StillDocument()
  const sprite = doc.createElementNS(SVG, 'svg')
  sprite.setAttribute('class', 'sprite')
  doc.body.append(sprite)
  // What a field is asked for that a drawing has no use for.
  const make = doc.createElement.bind(doc)
  Object.assign(doc, {
    createElement: (tag: string) =>
      Object.assign(make(tag), { select() {}, getBoundingClientRect: () => ({ height: 40 }) }),
  })
  const win = new Listening()
  const page = {
    document: doc,
    self: globalThis,
    location: {
      href: 'http://still.invalid/',
      origin: 'http://still.invalid',
      pathname: '/',
      search: '',
      hash: '',
      reload() {},
      replace() {},
    },
    history: { state: null, pushState() {}, replaceState() {}, back() {} },
    navigator: { userAgent: 'still', language: 'en-US', languages: ['en-US'] },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (run: () => void) => frames.push(run),
    cancelAnimationFrame() {},
    setInterval: () => 0,
    fetch: (path: string) =>
      Promise.resolve(
        path === '/api/devices'
          ? { status: 200, json: () => Promise.resolve({ you: { device: 'one' }, shell: null }) }
          : { status: 404, json: () => Promise.resolve(null) },
      ),
    EventSource: class extends Listening {
      readyState = 1
      constructor() {
        super()
        streams.push(this)
      }
      close() {}
    },
    addEventListener: win.addEventListener.bind(win),
    removeEventListener: win.removeEventListener.bind(win),
    Element: StillElement,
    HTMLElement: StillElement,
  }
  for (const [name, value] of Object.entries(page))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

afterEach(() => {
  vi.doUnmock(ASKED)
  vi.restoreAllMocks()
  for (const [name, one] of was) {
    if (one === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, one)
  }
})

/** Every answer and every paint until `ok`. */
async function until(ok: () => boolean) {
  await vi.waitFor(() => {
    for (const run of frames.splice(0)) run()
    if (!ok()) throw new Error(`it says: ${doc.body.textContent.slice(0, 200)}`)
  })
}

/** The page open, with the world and the other machines' copies in it. */
async function opened() {
  await import('../src/assets/next/boot.js')
  await until(() => streams.length > 0)
  const stream = streams[0] as Listening
  const told = (kind: string, data: object) =>
    stream.dispatchEvent(new StillEvent(kind, JSON.stringify(data)))
  stream.dispatchEvent(new StillEvent('open'))
  told('snapshot', projector(deskInput({ reach: reach() }), NOW).snapshot())
  for (const { machine, snapshot } of deskCopies())
    told('machine', { v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot })
  await until(() => doc.querySelectorAll('a.row').length > 0)
  return (tasks: Starts | null) =>
    told(
      'machine',
      copyFrame({ v: PROTOCOL_VERSION, machine: 'cellar', kind: 'starting', tasks }).data as object,
    )
}

/** A row by its name, with the Inbox's folded Running group opened, where it is. */
const row = (name: string) => {
  for (const fold of doc.querySelectorAll('.grp-fold'))
    if (fold.getAttribute('aria-expanded') === 'false') fold.click()
  return doc.querySelectorAll('a.row').find((one) => one.textContent.includes(name))
}
const one: Starts = { 'parcel-api/brand-new': { said: 'starting', how: 'asked' } }

it('reads the rows of what another machine was asked to start once there are some, and once', async () => {
  const starting = await opened()
  expect(reads).toBe(0)

  starting(one)
  await until(() => row('brand-new') !== undefined)
  expect(row('brand-new')?.textContent).toContain('Starting')
  expect(row('brand-new')?.getAttribute('href')).toBeNull()
  expect(reads).toBe(1)

  starting({ 'parcel-api/another': { said: 'starting', how: 'asked' } })
  await until(() => row('another') !== undefined)
  expect(row('brand-new')).toBeUndefined()
  expect(reads).toBe(1)

  starting(null)
  await until(() => row('another') === undefined)
})

it('reads them again where that failed: on a later paint, and never at once', async () => {
  failing = 1
  const starting = await opened()
  starting(one)
  await until(() => reads === 1)
  for (let n = 0; n < 20; n += 1) await Promise.resolve()
  // Its own failing asks for no paint, so it is not asked for again in every frame.
  expect(frames).toHaveLength(0)
  expect(reads).toBe(1)

  starting(one)
  await until(() => row('brand-new') !== undefined)
  expect(reads).toBe(2)
})
