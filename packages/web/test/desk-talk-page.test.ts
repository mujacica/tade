import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { composerOf } from '../src/assets/next/composer.js'
import { everyRow } from '../src/assets/next/folds.js'
import { itemsOf } from '../src/assets/next/talk-items.js'
import { rowsOf } from '../src/assets/next/talk-row.js'
import { vlistOf } from '../src/assets/next/vlist.js'
import { applySnapshot, chatOf, emptyStore } from '../src/assets/store.js'
import type { ChatIn } from '../src/input.ts'
import { projector } from '../src/reading.ts'
import { deskLines, deskTalk, said, used } from './desk-talk-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The nodes of the conversation with Tade on the Desk, in the stand-in document
// (`scripts/still-dom.ts`). How it looks and scrolls in a real browser is
// `scripts/browser-desk-talk.ts`.

const was = {
  document: Reflect.get(globalThis, 'document'),
  raf: Reflect.get(globalThis, 'requestAnimationFrame'),
  match: Reflect.get(globalThis, 'matchMedia'),
}
let doc: StillDocument
let keyboard = true
let frames: (() => void)[] = []
let fakeTimers = false
/** Every frame asked for, and the ones those ask for. */
const framed = () => {
  const drain = () => {
    for (let n = 0; n < 20 && frames.length > 0; n += 1) {
      const now = frames
      frames = []
      for (const run of now) run()
    }
  }
  if (fakeTimers) vi.runAllTimers()
  drain()
  if (fakeTimers) {
    vi.runAllTimers()
    drain()
  }
}

beforeEach(() => {
  doc = new StillDocument()
  keyboard = true
  frames = []
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', (run: () => void) => frames.push(run))
  Reflect.set(globalThis, 'matchMedia', () => ({ matches: keyboard }))
})

afterEach(() => {
  Object.defineProperty(globalThis, 'document', {
    value: was.document,
    configurable: true,
    writable: true,
  })
  Reflect.set(globalThis, 'requestAnimationFrame', was.raf)
  Reflect.set(globalThis, 'matchMedia', was.match)
})

const on = { ask: vi.fn(), again: vi.fn(), change: vi.fn(), clear: vi.fn(), retry: vi.fn() }

/** The conversation drawn: every item's node, by what kind it is. */
function drawn(lines: ChatIn[], waiting: unknown[] = []) {
  const store = emptyStore()
  applySnapshot(
    store,
    projector(deskInput({ reach: reach(), talk: deskTalk({ lines }) }), NOW).snapshot(),
  )
  const all = everyRow(store)
  const view = {
    now: NOW,
    device: 'dev_7f3a9c21',
    rows: all,
    names: 'names',
    byKey: new Map(all.map((row) => [row.key, row])),
    mine: true,
  }
  const rows = rowsOf(on)
  return itemsOf(chatOf(store), waiting).map((item) => {
    const node = rows.create(item)
    rows.fill(node, item, view)
    return { item, node: node as StillElement, rows, view }
  })
}
const saidOf = (node: StillElement) => node.querySelector('.waits .came')?.textContent
const one = (lines: ChatIn[], waiting: unknown[] = []) => {
  const found = drawn(lines, waiting).at(-1)
  if (found === undefined) throw new Error('nothing was drawn')
  return found
}

describe('a line of the conversation', () => {
  it('is drawn for every kind there is, and takes about the room it was guessed to', () => {
    for (const { item, node, rows } of drawn(deskLines())) {
      expect(node.classList.contains(`ti-${item.kind}`)).toBe(true)
      expect(node.textContent.length).toBeGreaterThan(0)
      expect(rows.guess(item)).toBeGreaterThan(20)
    }
  })

  it('that you said says it waits, and nothing of it once it is answered', () => {
    const by = (over: object) =>
      one([said('asked', 1, 'Later', { from: 'device dev_7f3a9c21', ...over })]).node.querySelector(
        '.by-line',
      )
    expect(by({ waits: true })?.textContent).toBe('waiting')
    expect(by({})?.hidden).toBe(true)
  })

  it('that you said says its pictures and files, and one that is gone says so', () => {
    const { node } = one([
      said('asked', 1, 'Look', {
        from: 'you',
        files: [
          { id: '1-1-0', name: 'a.png', picture: true },
          { id: '1-1-1', name: 'b.har', picture: false },
        ],
      }),
    ])
    // The person's own words, after `❯` and with nothing over or under them.
    expect(node.querySelector('.tl-mark')?.textContent).toBe('❯')
    expect(node.querySelector('.by-line')?.hidden).toBe(true)
    expect(node.querySelector('.file')?.textContent).toBe('b.har')
    // A small one under the words, the whole one only when it is opened.
    const picture = node.querySelector('.pic img')
    expect(picture?.getAttribute('src')).toBe('/api/talk/file/1-1-0?thumb=1')
    expect(picture?.getAttribute('alt')).toBe('a.png')
    expect(picture?.getAttribute('loading')).toBe('lazy')
    expect(node.querySelector('a.pic')?.getAttribute('href')).toBe('/api/talk/file/1-1-0')
    picture?.dispatchEvent(new StillEvent('error'))
    expect(node.querySelector('.pic')?.textContent).toBe('a.png: no longer kept')
  })

  it('opens a picture whole over the page, and never takes the page to its address', async () => {
    const { node } = one([
      said('asked', 1, 'Look', {
        from: 'you',
        files: [
          { id: '1-1-0', name: 'a.png', picture: true },
          { id: '1-1-1', name: 'b.png', picture: true },
        ],
      }),
    ])
    const link = node.querySelector('a.pic') as StillElement
    // No new tab: a home-screen app has no Back to come home with.
    expect(link.getAttribute('target')).toBeNull()
    const press = Object.assign(new StillEvent('click'), { target: link })
    link.dispatchEvent(press)
    expect(press.defaultPrevented).toBe(true)
    // Read on the first press (`picture-open.js`), its sheet linked and waited for.
    await vi.waitUntil(() => doc.querySelector('link.picture-view-sheet') !== null)
    ;(doc.querySelector('link.picture-view-sheet') as StillElement).dispatchEvent(
      new StillEvent('load'),
    )
    await vi.waitUntil(() => doc.querySelector('dialog.picture-view') !== null)
    const shown = doc.querySelector('dialog.picture-view') as StillElement
    expect(shown.open).toBe(true)
    expect(shown.querySelector('.picture-whole')?.getAttribute('src')).toBe('/api/talk/file/1-1-0')
    expect(shown.querySelector('.picture-close')?.getAttribute('aria-label')).toBe(
      'Close the picture',
    )
    // Among the message's pictures: which it is, and the next one a press away.
    expect(shown.querySelector('.picture-count')?.textContent).toBe('1 / 2 · a.png')
    expect((shown.querySelector('.picture-step.is-back') as StillElement).disabled).toBe(true)
    ;(shown.querySelector('.picture-step.is-on') as StillElement).click()
    expect(shown.querySelector('.picture-whole')?.getAttribute('src')).toBe('/api/talk/file/1-1-1')
    expect(shown.querySelector('.picture-count')?.textContent).toBe('2 / 2 · b.png')
    ;(shown.querySelector('.picture-close') as StillElement).click()
    expect(shown.open).toBe(false)
    // A new tab, asked for with a key held, still gets the picture itself.
    const held = new StillEvent('click')
    Object.defineProperty(held, 'metaKey', { value: true })
    link.dispatchEvent(held)
    expect(held.defaultPrevented).toBe(false)
  })

  it('that answers is markdown, and nothing in it is ever markup', () => {
    const { node } = one([said('reply', 1, 'It is **done**. <script>alert(1)</script>')])
    expect(node.querySelector('strong')?.textContent).toBe('done')
    expect(node.querySelector('script')).toBeNull()
    expect(node.textContent).toContain('<script>alert(1)</script>')
  })

  it('that names agents has a way to each, and none while it is being written', () => {
    const words = 'Ask `camera-crash` and `webhook-retries`.'
    const { node } = one([said('reply', 1, words)])
    const hrefs = node.querySelectorAll('.ref').map((link) => link.getAttribute('href'))
    expect(hrefs).toEqual(['/?t=fieldnotes-ios/camera-crash', '/?t=parcel-api/webhook-retries'])
    const writing = one([said('reply', 1, `${words} `, { streaming: true })])
    expect(writing.node.querySelector('.ref')).toBeNull()
  })

  it('that answers is led by whose it is: the orchestrator’s ◆, Tade’s own ●', () => {
    const mark = (kind: 'reply' | 'own') =>
      one([said(kind, 1, 'Done.')]).node.querySelector('.tl-mark')?.textContent
    expect(mark('reply')).toBe('◆')
    expect(mark('own')).toBe('●')
  })

  it('that a device said says whose it was, as the window does', () => {
    const { node } = one([said('asked', 1, 'Hi', { from: 'device 0000000000000000' })])
    expect(node.querySelector('.by-line')?.textContent).toBe('from another device, not from you')
  })

  it('that is a call names it as the window does, with its answer in one line, and opens', () => {
    const { node, rows } = one([used('Bash', 1, { command: 'pnpm test' })])
    expect(node.querySelector('.glyph')?.textContent).toBe('✓')
    expect(node.querySelector('.ui-call-name')?.textContent).toBe('Bash')
    expect(node.querySelector('.ui-call-words')?.textContent).toBe('"pnpm test"')
    expect(node.querySelector('.tl-said')?.textContent).toBe('done')
    expect(rows.keeps(node)).toBe(false)
    node.querySelector('.ui-call-press')?.dispatchEvent(new StillEvent('click'))
    // What somebody opened is kept while it is off the screen.
    expect(rows.keeps(node)).toBe(true)
  })

  it('of many calls is a line each, folded into none, as the window draws them', () => {
    const run = [1, 2, 3, 4, 5].map((n) => used('Read', 10 - n, { file: `a${n}.ts` }))
    const all = drawn(run)
    expect(all.map(({ node }) => node.querySelector('.ui-call-name')?.textContent)).toEqual([
      'Read',
      'Read',
      'Read',
      'Read',
      'Read',
    ])
    expect(all[0]?.node.querySelector('.steps')).toBeNull()
  })

  it('that failed says its one sentence in red, and one still going says nothing under it', () => {
    const failed = one([
      used('Bash', 1, { command: 'git log' }, 'failed', 'fatal: not a git repository\nmore'),
    ]).node
    expect(failed.querySelector('.glyph')?.textContent).toBe('✗')
    const said = failed.querySelector('.tl-said')
    expect(said?.textContent).toBe('fatal: not a git repository')
    expect(said?.classList.contains('is-failed')).toBe(true)
    const going = one([used('Bash', 1, { command: 'pnpm test' }, 'running')]).node
    expect(going.querySelector('.tl-said')?.hidden).toBe(true)
  })

  it('that is nothing yet is the window’s legend of marks', () => {
    const rows = rowsOf(on)
    const node = rows.create({ key: 'none', kind: 'none' }) as StillElement
    expect(node.textContent).toBe('❯ what you say◆ the orchestrator● what Tade did✓✗ its tools')
  })

  it('that is a turn with nothing to show yet says thinking, and for how long', () => {
    const rows = rowsOf(on)
    const item = { key: 'doing', kind: 'doing', seconds: 12 }
    const node = rows.create(item) as StillElement
    rows.fill(node, item, drawn([])[0]?.view ?? { now: NOW })
    expect(node.querySelector('.tl-quiet')?.textContent).toBe('thinking · 12s')
  })

  it('that is a call being written says what it is about to do, in the same row', () => {
    const rows = rowsOf(on)
    const item = { key: 'doing', kind: 'doing', seconds: 12, next: 'about to run a command' }
    const node = rows.create(item) as StillElement
    rows.fill(node, item, drawn([])[0]?.view ?? { now: NOW })
    expect(node.querySelector('.tl-quiet')?.textContent).toBe('about to run a command · 12s')
  })

  it('that Tade offers goes in the box and is not sent', () => {
    const { node } = one([said('suggestion', 1, 'It is ready', { ask: 'Merge it' })])
    node.querySelector('.btn')?.dispatchEvent(new StillEvent('click'))
    expect(on.ask).toHaveBeenCalledWith('Merge it')
  })

  it('that has not been sent says why, with the presses it can take', () => {
    const waiting = (over: object) =>
      one([], [{ key: 'k', words: 'hello', files: [], said: '', maybe: false, lost: 0, ...over }])
        .node
    const presses = (node: StillElement) =>
      node
        .querySelectorAll('.waits .btn')
        .filter((press) => !press.hidden)
        .map((press) => press.textContent)
    expect(presses(waiting({ state: 'sending' }))).toEqual([])
    expect(presses(waiting({ state: 'sent' }))).toEqual([])
    expect(presses(waiting({ state: 'waiting' }))).toEqual(['Change it', 'Delete it'])
    // Its answer was lost: the machine may have it, so it is not changed.
    const lost = waiting({ state: 'waiting', maybe: true })
    expect(presses(lost)).toEqual(['Delete it'])
    expect(saidOf(lost)).toBe('It may have been sent already')
    const refused = waiting({ state: 'refused', said: 'it was too long' })
    expect(presses(refused)).toEqual(['Send again', 'Change it', 'Delete it'])
    expect(saidOf(refused)).toBe('Not sent. it was too long.')
    const clicks = refused.querySelectorAll('.waits .btn')
    for (const press of clicks) press.dispatchEvent(new StillEvent('click'))
    expect(on.again).toHaveBeenCalledWith('k')
    expect(on.change).toHaveBeenCalledWith('k')
    // One press, as the window deletes a waiting message: nothing asks again.
    expect(on.clear).toHaveBeenCalledWith('k')
  })

  it('that may have been sent, that Tade answered, or that lost its files, says which', () => {
    const waiting = (over: object) =>
      one([], [{ key: 'k', words: 'hello', files: [], said: '', maybe: false, lost: 0, ...over }])
        .node
    const presses = (node: StillElement) =>
      node
        .querySelectorAll('.waits .btn')
        .filter((press) => !press.hidden)
        .map((press) => press.textContent)
    const maybe = waiting({ state: 'maybe', maybe: true })
    expect(saidOf(maybe)).toBe(
      'It may have been sent already. Look in the conversation before you send it again.',
    )
    expect(presses(maybe)).toEqual(['Send again', 'Change it', 'Delete it'])
    const answered = waiting({ state: 'answered', said: 'Settings is a panel of the window.' })
    expect(saidOf(answered)).toBe(
      'Not sent. Tade answered it here: Settings is a panel of the window.',
    )
    expect(presses(answered)).toEqual(['Change it', 'Delete it'])
    const filed = waiting({ state: 'refused', lost: 2 })
    expect(saidOf(filed)).toBe(
      'Not sent. The 2 pictures or files with it were not kept. Add them again.',
    )
    // Sent without them it would be another message.
    expect(presses(filed)).toEqual(['Change it', 'Delete it'])
    expect(saidOf(waiting({ state: 'refused', lost: 1 }))).toContain('Add it again.')
  })
})

describe('the box', () => {
  const ctx = { ask: () => Promise.resolve({ status: 200, body: {} }), sentence: () => '' }
  const talk = { rev: 'b0', busy: false, whose: null, since: null, mine: true, earlier: false }

  function box(keeps = true, history: readonly string[] = []) {
    const sent: string[] = []
    const keep = vi.fn((_words: string, _files: number) => keeps)
    const stopped = vi.fn(() => Promise.resolve({ ok: true, said: 'Stopped.' }))
    const made = composerOf(ctx, {
      keep,
      send: (words) => sent.push(words),
      stop: stopped,
      history: () => history,
    })
    made.update(talk)
    const node = made.node as StillElement
    const input = node.querySelector('textarea') as StillElement
    const type = (words: string) => {
      input.value = words
      input.dispatchEvent(new StillEvent('input'))
    }
    const enter = (over: object = {}) =>
      input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: 'Enter', ...over }))
    return { made, node, input, type, enter, sent, stopped, keep }
  }

  it('sends on Enter at a keyboard, and is empty after', () => {
    const at = box()
    at.type('hello')
    at.enter({ shiftKey: true })
    at.enter({ isComposing: true })
    expect(at.sent).toEqual([])
    at.enter()
    expect(at.sent).toEqual(['hello'])
    expect(at.input.value).toBe('')
    at.enter()
    expect(at.sent).toEqual(['hello'])
  })

  it('walks what was said with ↑ and ↓, and searches it with ctrl+r, as the window’s line does', () => {
    const at = box(true, ['park refunds', 'run the tests', 'park billing'])
    const key = (name: string, over: object = {}) =>
      at.input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: name, ...over }))
    key('ArrowUp')
    expect(at.input.value).toBe('park billing')
    key('ArrowUp')
    expect(at.input.value).toBe('run the tests')
    key('ArrowDown')
    key('ArrowDown')
    expect(at.input.value).toBe('')
    at.type('draft')
    key('r', { ctrlKey: true })
    for (const letter of 'park') key(letter)
    key('r', { ctrlKey: true })
    expect(at.input.value).toBe('park refunds')
    key('Escape')
    expect(at.input.value).toBe('draft')
    key('r', { ctrlKey: true })
    for (const letter of 'tests') key(letter)
    key('Enter')
    expect(at.sent).toEqual(['run the tests'])
  })

  it('never sends on Enter on a phone, where it is the only new line', () => {
    keyboard = false
    const at = box()
    at.type('hello')
    at.enter()
    expect(at.sent).toEqual([])
    at.node.dispatchEvent(new StillEvent('submit'))
    expect(at.sent).toEqual(['hello'])
  })

  it('keeps what is typed whatever the machine says, and cuts none of what is too long', () => {
    const at = box()
    at.type('half a thought')
    at.made.update({ ...talk, busy: true })
    at.made.update(null)
    at.made.update(talk)
    expect(at.input.value).toBe('half a thought')
    expect(at.keep).toHaveBeenLastCalledWith('half a thought', 0)
    at.type('x'.repeat(4_001))
    at.enter()
    expect(at.sent).toEqual([])
    expect(at.input.value).toHaveLength(4_001)
    expect(at.node.querySelector('.came')?.textContent).toContain('1 characters too long')
  })

  it('keeps its words as they are typed, and nothing once they are sent or cleared', () => {
    const at = box()
    // Nothing is written over what an earlier page kept before it is read back.
    expect(at.keep).not.toHaveBeenCalled()
    at.made.restore('from before', 0)
    expect(at.input.value).toBe('from before')
    expect(at.keep).not.toHaveBeenCalled()
    at.type('')
    expect(at.keep).toHaveBeenLastCalledWith('', 0)
    at.type('hello')
    at.enter()
    expect(at.keep).toHaveBeenLastCalledWith('', 0)
  })

  it('has the height of a draft put back while it was hidden, once it is on the screen', () => {
    vi.useFakeTimers()
    let seen: (() => void) | null = null
    const had = Reflect.get(globalThis, 'ResizeObserver')
    class Watching {
      constructor(sees: () => void) {
        seen = sees
      }
      observe() {}
    }
    Reflect.set(globalThis, 'ResizeObserver', Watching)
    try {
      const at = box()
      const tall = (px: number) =>
        Object.defineProperty(at.input, 'scrollHeight', { value: px, configurable: true })
      const high = () => Reflect.get(at.input.style, 'height')
      at.made.restore('four lines of it', 0)
      expect(high()).toBe('0px')
      const row = at.node.querySelector('.talk-row') as StillElement
      const wide = (px: number) =>
        Object.defineProperty(row, 'clientWidth', { value: px, configurable: true })
      wide(340)
      tall(96)
      seen!()
      vi.runAllTimers()
      expect(high()).toBe('96px')
      // The same width again is its own new height, and nothing to read.
      tall(48)
      seen!()
      vi.runAllTimers()
      expect(high()).toBe('96px')
      wide(700)
      seen!()
      vi.runAllTimers()
      expect(high()).toBe('48px')
    } finally {
      vi.useRealTimers()
      Reflect.set(globalThis, 'ResizeObserver', had)
    }
  })

  it('says less in an empty box where Stop is beside it', () => {
    const at = box()
    expect(at.input.getAttribute('placeholder')).toBe('Ask or tell Tade')
    at.made.update({ ...talk, busy: true })
    expect(at.input.getAttribute('placeholder')).toBe('Ask Tade')
    at.made.update(talk)
    expect(at.input.getAttribute('placeholder')).toBe('Ask or tell Tade')
  })

  it('never writes an earlier draft over what is typed here', () => {
    const at = box()
    at.made.restore('', 0)
    expect(at.node.querySelector('.came')?.hidden).toBe(true)
    at.type('mine')
    at.made.restore('theirs', 1)
    expect(at.input.value).toBe('mine')
  })

  it('says the pictures and files of a draft have to be added again, until they are', () => {
    const at = box()
    at.made.restore('look at these', 2)
    const said = () => at.node.querySelector('.came')?.textContent
    expect(said()).toBe('The 2 pictures or files with it were not kept. Add them again.')
    at.type('look at these two')
    expect(at.keep).toHaveBeenLastCalledWith('look at these two', 2)
    at.type('')
    expect(at.keep).toHaveBeenLastCalledWith('', 0)
    at.made.put('one taken back', [], 1)
    expect(said()).toBe('The picture or file with it was not kept. Add it again.')
    expect(at.keep).toHaveBeenLastCalledWith('one taken back', 1)
  })

  it('is asked about on closing only where a file, or words nothing keeps, would go', () => {
    const at = box()
    at.type('kept')
    expect(at.made.losing()).toBe(false)
    const file = { name: 'a.txt', data: 'aGk=', picture: false, shown: null, id: null }
    at.made.put('with a file', [file])
    expect(at.made.losing()).toBe(true)
    expect(at.keep).toHaveBeenLastCalledWith('kept\n\nwith a file', 1)
    const full = box(false)
    expect(full.made.losing()).toBe(false)
    const loose = (from: StillElement) => from.querySelector('.talk-loose')
    expect(loose(full.node)?.hidden).toBe(true)
    full.type('not kept')
    expect(full.made.losing()).toBe(true)
    // Said on the page too: a phone may close it without asking.
    expect(loose(full.node)?.hidden).toBe(false)
    expect(loose(full.node)?.textContent).toContain('Closing the page loses it')
    expect(loose(at.node)?.hidden).toBe(true)
    full.type('')
    expect(loose(full.node)?.hidden).toBe(true)
  })

  it('puts an offer under what is half typed, and loses neither', () => {
    const at = box()
    at.type('mine')
    at.made.put('theirs')
    expect(at.input.value).toBe('mine\n\ntheirs')
  })

  it('is not there where nothing can be sent, with the reason', () => {
    const at = box()
    const field = at.node.querySelector('.talk-field') as StillElement
    expect(field.hidden).toBe(false)
    at.made.update({ ...talk, mine: false })
    expect(field.hidden).toBe(true)
    expect(at.node.querySelector('.quiet')?.textContent).toContain('not encrypted')
    at.made.update(null)
    expect(at.node.querySelector('.quiet')?.textContent).toContain('not turned on')
  })

  it('has Stop while Tade answers, and sends then too', async () => {
    const at = box()
    const stop = at.node.querySelector('.talk-stop') as StillElement
    expect(stop.hidden).toBe(true)
    at.made.update({ ...talk, busy: true })
    expect(stop.hidden).toBe(false)
    stop.dispatchEvent(new StillEvent('click'))
    expect(at.stopped).toHaveBeenCalledOnce()
    await Promise.resolve()
    await Promise.resolve()
    expect(at.node.querySelector('.came')?.textContent).toBe('Stopped.')
    at.type('and this')
    at.enter()
    expect(at.sent).toEqual(['and this'])
  })
})

describe('the list that keeps only what is near the screen', () => {
  beforeEach(() => {
    fakeTimers = true
    vi.useFakeTimers()
  })
  afterEach(() => {
    fakeTimers = false
    vi.useRealTimers()
  })

  const ROW = 50
  const ROOM = 400

  /** A region of 400 px and rows of 50, as a browser would lay them out. */
  function list(heights: (key: string) => number = () => ROW) {
    const scroll = doc.createElement('div') as StillElement
    const node = doc.createElement('div') as StillElement
    const pad = (side: string) => Number.parseFloat(node.style.getPropertyValue(side) || '0')
    const rows = () =>
      node.children.reduce((sum, child) => sum + heights(child.getAttribute('data-k') ?? ''), 0)
    const all = () => pad('padding-top') + rows() + pad('padding-bottom')
    let top = 0
    Object.defineProperties(scroll, {
      clientHeight: { get: () => ROOM },
      scrollHeight: { get: all },
      scrollTop: {
        get: () => top,
        set: (to: number) => {
          top = Math.max(0, Math.min(to, Math.max(0, all() - ROOM)))
        },
      },
    })
    Object.defineProperty(node, 'clientWidth', { get: () => 300, configurable: true })
    const made = vlistOf({
      scroll,
      node,
      create: (item: { key: string }) => {
        const row = doc.createElement('div') as StillElement
        row.setAttribute('data-k', item.key)
        Object.assign(row, { getBoundingClientRect: () => ({ height: heights(item.key) }) })
        return row
      },
      fill: () => {},
      keeps: () => false,
      guess: () => 30,
    })
    /** Where a row is on the screen, or null where it is not on the page. */
    const at = (key: string) => {
      let y = pad('padding-top') - top
      for (const child of node.children) {
        if (child.getAttribute('data-k') === key) return y
        y += heights(child.getAttribute('data-k') ?? '')
      }
      return null
    }
    const hand = (to: number) => {
      scroll.dispatchEvent(new StillEvent('wheel'))
      scroll.scrollTop = to
      scroll.dispatchEvent(new StillEvent('scroll'))
      framed()
    }
    return { made, scroll, node, at, hand, foot: () => all() - top - ROOM }
  }
  const items = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, n) => ({ key: `k${from + n}` }))

  it('opens at the newest, and stays there as more is said', () => {
    const page = list()
    page.made.update(items(0, 1_000))
    expect(page.foot()).toBe(0)
    page.made.update(items(0, 1_010))
    expect(page.foot()).toBe(0)
    expect(page.at('k1009')).toBe(ROOM - ROW)
    expect(page.node.children.length).toBeLessThan(60)
  })

  it('moves nothing under a reader, whatever comes above or below', () => {
    const page = list((key) => ROW + (Number(key.slice(1)) % 7) * 10)
    page.made.update(items(500, 1_000))
    page.hand(9_000)
    expect(page.made.pinned()).toBe(false)
    const first = page.node.children.map((one) => one.getAttribute('data-k') ?? '')
    const seen = first.find((key) => (page.at(key) ?? -1) >= 0) ?? ''
    const was = page.at(seen)
    page.made.update(items(500, 1_040))
    expect(page.at(seen)).toBe(was)
    page.made.update(items(300, 1_040))
    expect(page.at(seen)).toBe(was)
  })

  it('keeps the line being read through a move that gives it another width', () => {
    let narrow = false
    const page = list(() => (narrow ? ROW * 2 : ROW))
    Object.defineProperty(page.node, 'clientWidth', { get: () => (narrow ? 200 : 300) })
    page.made.update(items(0, 1_000))
    page.hand(9_010)
    const top = page.node.children
      .map((one) => one.getAttribute('data-k') ?? '')
      .find((key) => (page.at(key) ?? -ROW) > -ROW)
    if (top === undefined) throw new Error('nothing is at the top')
    expect(page.at(top)).toBe(-10)
    page.made.through(() => {
      narrow = true
    })
    // The same share of the line is above the top: a fifth of it.
    expect(page.at(top)).toBeCloseTo(-20)
    page.made.toFoot()
    page.made.through(() => {
      narrow = false
    })
    expect(page.foot()).toBe(0)
  })

  it('lets go of the foot only for a person, and takes it again at the bottom', () => {
    let tall = ROW
    const page = list(() => tall)
    page.made.update(items(0, 200))
    // The rows grew shorter, and the browser moved it: nobody did.
    tall = ROW - 10
    page.scroll.scrollTop -= 400
    page.scroll.dispatchEvent(new StillEvent('scroll'))
    expect(page.made.pinned()).toBe(true)
    framed()
    expect(page.foot()).toBe(0)
    page.hand(page.scroll.scrollTop - 3)
    expect(page.made.pinned()).toBe(false)
    page.made.toFoot()
    expect(page.foot()).toBe(0)
    expect(page.made.pinned()).toBe(true)
  })

  it('is read back by a move with no wheel, touch or key behind it, as a screen reader’s is', () => {
    const page = list()
    page.made.update(items(0, 200))
    page.scroll.scrollTop -= 900
    const seen = page.at('k180')
    page.scroll.dispatchEvent(new StillEvent('scroll'))
    framed()
    expect(page.made.pinned()).toBe(false)
    page.made.update(items(0, 210))
    expect(seen).not.toBeNull()
    expect(page.at('k180')).toBe(seen)
  })

  it('can be taken to one of them, and to nothing that is not there', () => {
    const page = list()
    page.made.update(items(0, 400))
    expect(page.made.reveal('k20')).not.toBeNull()
    const at = page.at('k20') ?? -1
    expect(at).toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(ROOM)
    expect(page.made.reveal('nobody')).toBeNull()
  })
})
