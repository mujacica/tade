import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { fileSaid, inboxFilesOf } from '../src/assets/next/inbox-files.js'
import { inboxHeldOf } from '../src/assets/next/inbox-held.js'
import { HOME } from '../src/assets/next/place.js'

// What an Inbox card comes with: the files the machine listed, each a tile that opens
// with the card kept in its address, and what they were made from apart.

beforeEach(() => {
  vi.stubGlobal('document', new StillDocument())
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

const doc = (name: string, over: object = {}) => ({
  ...{ task: 'app/plan', name, at: '2026-12-31T09:00:00.000Z', state: 'written' },
  ...{ bytes: 2_048, title: null, ...over },
})

/** A card's files, listed as the machine answers. */
async function drawn(body: object, status = 200) {
  const ask = vi.fn(async (_method: string, _path: string) => ({ status, body }))
  const node = new StillDocument().createElement('div')
  const files = inboxFilesOf({ ask }, node, null)
  files.update({ task: 'app/plan', name: 'plan.md' }, 'asked:q1')
  await new Promise((done) => setImmediate(done))
  const links = () =>
    [...node.querySelectorAll('.if-tiles a')].map((one) => one.getAttribute('href'))
  return { node, ask, links }
}

it('lists the files as tiles that come back to the card, and the sources to save', async () => {
  const film = doc('tour.mp4', { seconds: 68, poster: 'tour.jpg' })
  const at = await drawn({ files: [doc('plan.md'), film], sources: [doc('source.zip')], why: null })
  expect(at.ask.mock.calls[0]?.[1]).toBe('/api/document/files?task=app%2Fplan&name=plan.md')
  // The one it is about is the line over the card's words: never a second time here.
  expect(at.links()).toEqual(['/?t=doc:app/plan:tour.mp4&i=asked:q1'])
  expect(fileSaid(film)).toBe('Film · 1:08')
  const save = at.node.querySelector('.if-apart a')
  expect(save?.getAttribute('href')).toBe('/api/document/file?task=app%2Fplan&name=source.zip')
  expect(save?.getAttribute('download')).toBe('source.zip')
})

it('shows the first of many, and all of them by a press', async () => {
  const files = Array.from({ length: 30 }, (_, n) => doc(`n${n}.md`))
  const at = await drawn({ files, sources: [], why: null })
  expect(at.links()).toHaveLength(7)
  const all = at.node.querySelector('.if-all') as StillElement
  expect(all.textContent).toContain('Show all 30 files')
  all.dispatchEvent(new StillEvent('click'))
  expect(at.links()).toHaveLength(30)
})

it('says so where the listing did not come, and draws nothing where nothing came with it', async () => {
  const at = await drawn({ files: [], sources: [], why: 'unread' })
  expect(at.links()).toEqual([])
  expect(at.node.textContent).toContain('could not be listed')
  const alone = await drawn({ files: [doc('plan.md')], sources: [], why: null })
  expect(alone.node.hidden).toBe(true)
})

it('keeps a notification’s item in the address until the machine has said what waits', () => {
  const replace = vi.fn()
  const place = () => ({ ...HOME, item: 'doc:app/plan:plan.md' })
  const held = inboxHeldOf({}, { place, go: vi.fn(), replace, keyOf: String, monogramOf: String })
  held.sections({ inbox: null, had: false }, 0)
  expect(held.front([], 0, true).row).toBeNull()
  expect(replace).not.toHaveBeenCalled()
  // Told, and nothing by that name waits: the address says what is in front.
  held.sections({ inbox: null, had: true }, 0)
  held.front([], 0, true)
  expect(replace).toHaveBeenCalledWith(expect.objectContaining({ item: null }))
})
