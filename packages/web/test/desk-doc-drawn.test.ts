import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { previewOf } from '../src/assets/next/doc-preview.js'
import { tilesOf } from '../src/assets/next/doc-tile.js'

// What a film and a page are drawn as, small in the gallery and opened: the nodes, in the
// stand-in document. That one plays is `scripts/browser-desk-docs.ts`'s.

type Seen = { target: StillElement; isIntersecting: boolean }
let see: (all: Seen[]) => void = () => {}
beforeEach(() => {
  vi.stubGlobal('document', new StillDocument())
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(does: typeof see) {
        see = does
      }
      observe() {}
      unobserve() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

/** A document's tile, its box, and the way to bring it into view or out of it. */
function tile(name: string, words = '') {
  const ask = vi.fn(async () => ({ status: 200, body: { why: null, words, pictures: [] } }))
  const tiles = tilesOf({ ask }, null)
  const node = tiles.make()
  const doc = {
    ...{ task: 'app/x', name, at: '2026-12-31T09:00:00.000Z' },
    ...{ state: 'written', bytes: 900, title: null },
  }
  tiles.fill(node, doc, { at: '', waits: false })
  const box: StillElement = node.firstChild
  const near = (isIntersecting: boolean) => see([{ target: node, isIntersecting }])
  return { box, near, ask }
}

it('draws a film small as its own start, and lets it go out of sight', () => {
  const { box, near, ask } = tile('tour.mp4')
  expect(box.firstChild).toBeNull()
  near(true)
  const film = box.querySelector('video')
  expect(film?.getAttribute('src')).toBe('/api/document/film?task=app%2Fx&name=tour.mp4#t=1.5')
  expect(film?.getAttribute('preload')).toBe('metadata')
  expect(box.querySelector('.dt-play')).not.toBeNull()
  expect(ask).not.toHaveBeenCalled()
  near(false)
  expect(box.firstChild).toBeNull()
  near(true)
  expect(box.querySelector('video')).not.toBeNull()
})

it('asks the machine the page is on for a film, whose address no ask of the page makes', () => {
  const tiles = tilesOf({ ask: vi.fn(), place: () => ({ machine: 'ipax' }) }, null)
  const node = tiles.make()
  const doc = { task: 'app/x', name: 'tour.mp4', at: '2026-12-31T09:00:00.000Z', bytes: 9 }
  tiles.fill(node, { ...doc, state: 'written', title: null }, { at: '', waits: false })
  see([{ target: node, isIntersecting: true }])
  const film = node.firstChild.querySelector('video')
  expect(film?.getAttribute('src')).toContain('task=app%2Fx&name=tour.mp4&m=ipax')
})

it('draws a film that cannot be read as its type', () => {
  const { box, near } = tile('tour.mp4')
  near(true)
  box.querySelector('video')?.dispatchEvent(new StillEvent('error'))
  expect(box.querySelector('video')).toBeNull()
  expect(box.textContent).toBe('mp4')
})

it('draws a page small in a frame that may do nothing, and lets it go out of sight', async () => {
  const { box, near } = tile('report.html', 'What was found')
  near(true)
  await vi.waitUntil(() => box.querySelector('iframe') !== null)
  const frame = box.querySelector('iframe')
  expect(frame?.getAttribute('sandbox')).toBe('')
  expect(frame?.getAttribute('src')).toBe('/api/document/page?task=app%2Fx&name=report.html')
  near(false)
  expect(box.firstChild).toBeNull()
})

it('does not draw a page that went out of sight before its words came', async () => {
  const { box, near, ask } = tile('report.html', 'What was found')
  near(true)
  near(false)
  await ask.mock.results[0]?.value
  await new Promise((done) => setImmediate(done))
  expect(box.firstChild).toBeNull()
})

it('draws a page with no words of its own as its type, never as a blank', async () => {
  const { box, near } = tile('chart.html')
  near(true)
  await vi.waitUntil(() => box.firstChild !== null)
  expect(box.querySelector('iframe')).toBeNull()
  expect(box.textContent).toBe('html')
})

it('says a film could not be played here, with the file still to download', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ status: 204 })),
  )
  const of = { task: 'app/x', name: 'tour.mp4' }
  const ask = vi.fn(async () => ({
    status: 200,
    body: { files: [{ name: 'tour.mp4', poster: 'tour.jpg' }] },
  }))
  const { node } = previewOf({ paint() {}, ask }, { as: 'film', of, bytes: 900 })
  await vi.waitUntil(() => node.querySelector('video') !== null)
  expect(node.querySelector('track')).toBeNull()
  // The picture made for it is there before it plays: a phone draws nothing of its own.
  expect(node.querySelector('video').getAttribute('poster')).toBe(
    '/api/document/small?task=app%2Fx&name=tour.jpg',
  )
  expect(node.querySelector('video').getAttribute('src')).not.toContain('#')
  node.querySelector('video').dispatchEvent(new StillEvent('error'))
  expect(node.querySelector('video')).toBeNull()
  expect(node.textContent).toContain('It could not be played here')
  expect(node.querySelector('a').getAttribute('href')).toContain('name=tour.mp4')
})

it.each([
  ['WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n', ''],
  ['WEBVTT\n\nNOTE in the picture\n\n00:00.000 --> 00:02.000\nHello\n', null],
])('has a film’s captions on, but where its picture has them already', async (words, on) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ status: 200, text: async () => words })),
  )
  const of = { task: 'app/x', name: 'tour.mp4' }
  const ask = vi.fn(async () => ({ status: 200, body: { files: [] } }))
  const { node } = previewOf({ paint() {}, ask }, { as: 'film', of, bytes: 900 })
  await vi.waitUntil(() => node.querySelector('track') !== null)
  expect(node.querySelector('track').getAttribute('default')).toBe(on)
})
