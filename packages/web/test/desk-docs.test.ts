import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { ANNOTATE_MOST, BOUNDS, REVIEW_MOST } from '../src/acting.ts'
import {
  answerOf,
  askFormOf,
  isOne,
  pickedIn,
  pressable,
  unanswered,
} from '../src/assets/next/asking.js'
import {
  annotateOf,
  commentOf,
  ANNOTATE_MOST as PAGE_ANNOTATE_MOST,
  PASSAGE_MOST,
  PASSAGES_MOST,
  passageOf,
} from '../src/assets/next/doc-comments.js'
import {
  decidedSaid,
  docPath,
  docSections,
  projectsUnder,
  readerOf,
  sizeSaid,
  startsOf,
  wroteSaid,
} from '../src/assets/next/docs.js'
import { docsPaneOf } from '../src/assets/next/docs-pane.js'
import { docsIn, everyRow, sectionsOf } from '../src/assets/next/folds.js'
import { rowPressOf } from '../src/assets/next/inbox.js'
import { docsLater } from '../src/assets/next/pane-later.js'
import { docIdOf, docOf, HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import { screensOf } from '../src/assets/next/screens.js'
import { WHYS, whySaid } from '../src/assets/next/words.js'
import { hostsOf, queueView } from '../src/assets/next/work.js'
import { queueActs } from '../src/assets/next/work-acts.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { DOCUMENT_WHYS, type DocumentsKind, documentsWanted } from '../src/documents.ts'
import { projector } from '../src/reading.ts'
import { ANNOTATE } from '../src/verbs.ts'
import {
  aDocument,
  DECIDED,
  docsInput,
  documentsWorld,
  KEPT,
  row,
  UNDECIDED,
  VERSIONS,
  WORDS,
  WORDS_MORE,
} from './desk-docs-world.ts'
import { fakeTade, noTade } from './fake-tade.ts'
import { NOW, reach } from './fixtures.ts'
import { countOf } from './uncalled-helpers.ts'

// Documents and questions on the Desk: what the page works out, then its nodes
// in the stand-in document, over the world's own documents. How they look is
// `scripts/browser-desk-docs.ts`.

const was = ['document', 'addEventListener'].map(
  (name) => [name, Reflect.get(globalThis, name)] as const,
)
let doc: StillDocument
/** What closes each pane a test opened: an open one asks on, every so often. */
const closes: (() => void)[] = []
/** What the page does with a message from a frame. */
let heard: ((event: unknown) => void)[] = []
beforeEach(() => {
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  heard = []
  Reflect.set(globalThis, 'addEventListener', (type: string, on: (event: unknown) => void) => {
    if (type === 'message') heard.push(on)
  })
})
afterEach(() => {
  for (const close of closes.splice(0)) close()
  noTade()
  VERSIONS.clear()
  WORDS_MORE.clear()
  Object.assign(KEPT, { now: true, refresh: true })
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const settled = async () => {
  for (let n = 0; n < 60; n += 1) await Promise.resolve()
}
const click = (node: StillElement | null | undefined) =>
  node?.dispatchEvent(new StillEvent('click'))

function storeOf() {
  const store = emptyStore()
  applySnapshot(store, projector(docsInput({ reach: reach() }), NOW).snapshot())
  return store
}
const PLAN = 'doc:atlas-docs/search-plan:plan.md'
const DEVICE = { device: 'dev_7f3a9c21' }

/** The machine as a page asks it, over the world's documents. */
function machine(world = documentsWorld()) {
  const asked: { method: string; path: string; body: any }[] = []
  let post: { status: number; body: unknown } = {
    status: 200,
    body: { did: true, said: 'approved' },
  }
  const store = storeOf()
  return {
    world,
    asked,
    store,
    posts: () => asked.filter((one) => one.method === 'POST'),
    answers: (next: typeof post) => {
      post = next
    },
    ctx: {
      ask: async (method: string, path: string, body?: unknown) => {
        asked.push({ method, path, body })
        if (method === 'POST') return post
        const url = new URL(path, 'http://here')
        const kinds: Record<string, Exclude<DocumentsKind, 'film'>> = {
          '/api/documents': 'list',
          '/api/document/read': 'piece',
          '/api/document/picture': 'picture',
          '/api/document/tile': 'tile',
          '/api/document/versions': 'versions',
        }
        const kind = kinds[url.pathname]
        const wanted = kind === undefined ? null : documentsWanted(kind, url.searchParams)
        if (url.pathname === '/api/document/scripts') {
          const { scripts } = await world.html(Object.fromEntries(url.searchParams) as never)
          return { status: 200, body: { scripts } }
        }
        if (kind === undefined || wanted === null) return { status: 404, body: null }
        return { status: 200, body: await (world[kind] as (one: unknown) => unknown)(wanted) }
      },
      session: () => DEVICE,
      store: () => store,
      revOf: () => 7,
      sentence: () => 'It said no',
      paint: () => {},
      announce: () => {},
      back: () => {},
      filter: () => {},
      openFilter: () => {},
      place: () => ({ ...HOME, view: 'docs' }),
      now: () => NOW,
    },
  }
}

describe('what the page works out', () => {
  it('has the machine’s own words for why there is nothing', () => {
    expect(WHYS).toEqual(DOCUMENT_WHYS)
    expect(whySaid('that machine is not answering')).toBe('that machine is not answering')
  })

  it('names a document in the address, and reads it back', () => {
    const id = docIdOf('app/plan', 'deep/a b.md')
    const at = { ...HOME, task: id }
    expect(pathOf(at)).toBe('/?t=doc:app/plan:deep/a+b.md')
    expect(placeOf('?t=doc:app/plan:deep/a+b.md')).toEqual(at)
    expect(docOf(id)).toEqual({ task: 'app/plan', name: 'deep/a b.md' })
    for (const other of [null, 'app/plan', 'ask:x', 'doc:app:plan.md'])
      expect(docOf(other)).toBeNull()
    expect(placeOf('?v=docs').view).toBe('docs')
    expect(docPath('picture', { src: 'a b' })).toBe('/api/document/picture?src=a+b')
  })

  it('puts the undecided in what needs a person, and nowhere else', () => {
    const rows = everyRow(storeOf())
    const docs = rows.filter((one) => one.kind === 'doc')
    expect(docs.map((one) => one.name).sort()).toEqual(['labels.md', 'plan.md', 'what-is-wrong.md'])
    expect(docs.every((one) => one.group === 'need')).toBe(true)
    expect(docsIn(rows, HOME)).toBe(3)
    expect(docsIn(rows, { ...HOME, projects: ['atlas-docs'] })).toBe(1)
    const needs = sectionsOf(rows, HOME)[0]
    expect(needs?.rows.length).toBe(countOf(rows, 'need'))
    const said = Object.fromEntries(docs.map((one) => [one.name, one.what]))
    expect(said['plan.md']).toMatch(/^Answer search-plan: Should the search index/)
    expect(said['what-is-wrong.md']).toMatch(/^Read what safari-export wrote: Why/)
    expect(said['labels.md']).toBe('labels said it wrote it: its file was never written')
  })

  it('lists every one, the undecided first and as they are now', () => {
    const rows = everyRow(storeOf())
    const old = { ...row(UNDECIDED[0] ?? aDocument()), decided: null, asked: null }
    const held = [old, ...DECIDED.map(row)]
    const [open, over] = docSections(held, rows, HOME, NOW)
    expect([open?.word, over?.word]).toEqual(['To decide', 'Decided'])
    expect(open?.rows.map((one) => one.name)).toEqual(['plan.md', 'what-is-wrong.md', 'labels.md'])
    expect(open?.rows[0].doc.asked).not.toBeNull()
    expect(over?.rows.map((one) => [one.name, one.group])).toEqual([
      ['backfill.md', 'done'],
      ['icons.md', 'done'],
      ['old.md', 'done'],
    ])
    expect(over?.rows[0].what).toMatch(/^You approved it, .*: The second way, at night$/)
    expect(over?.rows[1].what).toMatch(/^Tade decided, .*: Nothing follows$/)
    expect(docSections(held, rows, { ...HOME, projects: ['pantry-app'] }, NOW)).toHaveLength(1)
  })

  it('says what is known of one, and nothing that is not', () => {
    const one = row(aDocument())
    expect(wroteSaid(one, NOW)).toMatch(/^atlas-docs · .+ · 18 KB$/)
    expect(wroteSaid({ ...one, bytes: null }, NOW)).not.toContain('B')
    expect([null, 900, 2_400_000].map(sizeSaid)).toEqual(['', '900 bytes', '2.4 MB'])
    expect(decidedSaid(one, NOW)).toBe('')
    const approved = { by: 'you', words: 'Approved', at: NOW, approved: true }
    expect(decidedSaid(row(aDocument({ decided: approved })), NOW)).toMatch(
      /^You approved it, \S+$/,
    )
  })

  it('offers on a queued row what it waits for a person to approve', () => {
    const store = storeOf()
    const rows = everyRow(store)
    const host = hostsOf(store, { ...HOME, projects: ['atlas-docs'] })[0]
    if (host === undefined) throw new Error('no project')
    const view = queueView(host, rows, NOW)
    const item = view.items[0]
    expect(item?.you).toBe(true)
    expect(item?.stands).toContain('for you to approve what search-plan wrote')
    const act = queueActs(view, item, DEVICE).find((one) => one.verb === 'decide')
    expect(act).toMatchObject({
      word: 'Go ahead with plan.md',
      off: false,
      typed: { decision: 'approve', said: '', doc: { name: 'plan.md' } },
    })
    expect(act?.sure).toBe('Go ahead with plan.md? Press again')
    expect(startsOf(rows, row(UNDECIDED[0] ?? aDocument()))).toEqual([item?.row.name])
  })
})

describe('reading one', () => {
  const at = { task: 'atlas-docs/search-plan', name: 'plan.md' }
  function reading() {
    const here = machine()
    let moved = 0
    const reader = readerOf(here.ctx, () => {
      moved += 1
    })
    return { ...here, reader, moved: () => moved }
  }

  it('is all of it, a piece at a time, each asked for once', async () => {
    const { reader, asked } = reading()
    reader.open(at)
    reader.more()
    await settled()
    while (reader.held().next !== null) {
      reader.more()
      reader.more()
      await settled()
    }
    reader.more()
    reader.open(at)
    const said = reader.held().pieces.map((one: { words: string }) => one.words)
    expect(said.length).toBeGreaterThan(3)
    expect(said.join('')).toBe(WORDS['plan.md'])
    expect(asked).toHaveLength(said.length)
  })

  it('starts again where it was written meanwhile, and says it where it was all read', async () => {
    const { reader, world } = reading()
    reader.open(at)
    await settled()
    const key = `${at.task} ${at.name}`
    world.written.set(key, { ...aDocument(), at: NOW })
    reader.more()
    await settled()
    expect(reader.held().pieces).toHaveLength(1)
    expect(reader.held().row.at).toBe(new Date(NOW).toISOString())
    world.written.set(key, { ...aDocument(), at: NOW + 1 })
    reader.look()
    await settled()
    expect(reader.held()).toMatchObject({ moved: true })
    expect(reader.held().row.at).toBe(new Date(NOW).toISOString())
    reader.again()
    await settled()
    expect(reader.held()).toMatchObject({ moved: false })
  })

  it('says what went wrong, and asks again', async () => {
    const here = machine()
    const ask = here.ctx.ask
    let down = true
    const ctx = {
      ask: (method: string, path: string) =>
        down ? Promise.resolve({ status: 0, body: null }) : ask(method, path),
    }
    const reader = readerOf(ctx, () => {})
    reader.look()
    reader.open(at)
    await settled()
    expect(reader.held()).toMatchObject({ failed: true, pieces: [] })
    reader.more()
    down = false
    reader.retry()
    await settled()
    expect(reader.held()).toMatchObject({ failed: false, why: null })
    here.world.written.set(`${at.task} ${at.name}`, aDocument({ state: 'deleted' }))
    reader.look()
    await settled()
    expect(reader.held()).toMatchObject({ why: 'deleted', next: null })
    reader.retry()
    await settled()
    reader.close()
    expect(reader.held().pieces).toEqual([])
  })
})

/** The pane with one document open. */
async function paneWith(
  id: string,
  over: object = {},
  go: (to: unknown, how: string) => void = () => {},
  world = documentsWorld(),
) {
  const here = machine(world)
  Object.assign(here.ctx, { go })
  const rows = everyRow(here.store)
  const pane = docsPaneOf(here.ctx)
  closes.push(() => pane.update({ row: null, rows: [], place: HOME, now: NOW, alone: true }))
  const node = pane.node as StillElement
  doc.body.append(node)
  const of = docOf(id)
  if (of === null) throw new Error(id)
  const live = rows.find((one) => one.id === id)
  const open = async (more: object = {}) => {
    const row = {
      key: id,
      id,
      project: of.task.split('/')[0],
      doc: null,
      ...live,
      of,
      live: live !== undefined,
      ...over,
      ...more,
    }
    pane.update({ row, rows, place: HOME, now: NOW, alone: true })
    await settled()
  }
  await open()
  const button = (words: string) =>
    node.querySelectorAll('button').find((one) => one.textContent.startsWith(words))
  return {
    ...here,
    pane,
    node,
    open,
    button,
    text: () => node.textContent,
    rows,
    async note(words: string) {
      const input = node.querySelector('textarea') as StillElement
      input.value = words
      input.dispatchEvent(new StillEvent('input'))
      await settled()
    },
    async press(words: string, times = 1) {
      for (let n = 0; n < times; n += 1) click(button(words))
      await settled()
    },
  }
}

describe('a document that is open', () => {
  it('is read when the first one is opened, in the page’s own pane, and says so until it is there', async () => {
    const here = machine()
    const rows = everyRow(here.store)
    const pane = docsLater(here.ctx)
    closes.push(() => pane.update({ row: null, rows: [], place: HOME, now: NOW, alone: true }))
    const node = pane.node as StillElement
    doc.body.append(node)
    const at = (row: unknown) => ({ row, rows, place: HOME, now: NOW, alone: true })
    pane.update(at(null))
    expect(node.hidden).toBe(true)
    expect(node.textContent).not.toContain('Opening')
    const row = {
      key: PLAN,
      doc: null,
      ...rows.find((one) => one.id === PLAN),
      of: docOf(PLAN),
      live: true,
    }
    pane.update(at(row))
    expect(node.hidden).toBe(false)
    expect(node.textContent).toContain('Opening…')
    await vi.waitFor(() => expect(node.textContent).toContain('How the site is searched'))
    expect(node.textContent).not.toContain('Opening…')
    expect(node.classList.contains('doc-pane')).toBe(true)
    // Closed, and opened again in the same pane.
    pane.update(at(null))
    expect(node.hidden).toBe(true)
    pane.update(at(row))
    await vi.waitFor(() => expect(node.textContent).toContain('How the site is searched'))
  })

  it('is drawn whole: its words, its table and its picture', async () => {
    const one = await paneWith(PLAN)
    for (const words of ['How the site is searched', '14. A part of it'])
      expect(one.text()).toContain(words)
    expect(one.node.querySelectorAll('td')).toHaveLength(8)
    const img = one.node.querySelector('img')
    expect(img?.getAttribute('alt')).toBe('The search box as it is now')
    expect(img?.getAttribute('src')).toMatch(/^data:image\/png;base64,iVBOR/)
    expect(one.node.querySelector('h2')?.getAttribute('aria-level')).toBe('1')
    expect(one.text()).toContain('It asks you')
    expect(one.text()).toContain('Waiting for your approval: ')
    expect(one.node.querySelector('.doc-foot')?.hidden).toBe(true)
  })

  it('has one press for what else can be done with it, and a menu of the rest', async () => {
    const one = await paneWith(PLAN)
    doc.body.append(one.node)
    const sheet = doc.createElement('link')
    sheet.className = 'agent-pane-sheet'
    doc.head.append(sheet)
    await vi.waitUntil(() => one.node.querySelector('.dcom-pick') !== null)
    const more = one.node.querySelectorAll('.acts button, .acts a').filter((each) => !each.hidden)
    expect(more.map((each) => each.getAttribute('aria-label'))).toEqual([
      'More about this document',
    ])
    click(more[0])
    await vi.waitUntil(() => doc.querySelector('.agent-actions[open] .action-row') !== null)
    const rows = doc.querySelectorAll('.agent-actions[open] .action-row')
    const named = (words: string) => rows.find((each) => each.textContent.includes(words))
    for (const words of ['Share', 'Copy link', 'Download', 'All documents'])
      expect(named(words), words).toBeDefined()
    expect(named('Download')?.getAttribute('download')).toBe('plan.md')
    expect(named('Download')?.getAttribute('href')).toContain('plan.md')
    expect(named('All documents')?.getAttribute('href')).toContain('v=docs')
    // Share is the menu's now, and asks the machine for a link as its button did.
    one.answers({ status: 200, body: { made: null, cannot: 'sharing is off' } })
    click(named('Share'))
    await vi.waitUntil(() => one.posts().some((each) => each.path === '/api/shares'))
    await vi.waitUntil(() => one.text().includes('sharing is off'))
  })

  it('keeps what is decided to one line on a small screen until it is wanted', async () => {
    const one = await paneWith(PLAN)
    const box = one.node.querySelector('.doc-decide')
    const fold = one.node.querySelector('.doc-fold')
    const stands = () => [
      box?.classList.contains('is-open'),
      fold?.getAttribute('aria-expanded'),
      fold?.textContent,
    ]
    expect(stands()).toEqual([false, 'false', 'Decide'])
    await one.press('Decide')
    expect(stands()).toEqual([true, 'true', 'Hide'])
    await one.press('Hide')
    expect(stands()).toEqual([false, 'false', 'Decide'])
    const decided = await paneWith('doc:kestrel-etl/backfill:backfill.md')
    expect(decided.node.querySelector('.doc-fold')?.textContent).toBe('Show')
  })

  it('is approved by a press that asks once more in its confirm, with the note as its words', async () => {
    const one = await paneWith(PLAN)
    await one.note('The second way')
    await one.press('Go ahead')
    expect(one.posts()).toEqual([])
    // The confirm says what it asks and where, and its own press does it.
    expect(one.text()).toContain('Go ahead, starting search-build?')
    // Its own press in the confirm, the act's own words beside Keep.
    const yes = one.node.querySelector('.over.confirm .btn.main') as StillElement
    expect(yes.textContent).toBe('Go ahead')
    click(yes)
    await settled()
    expect(one.posts()).toMatchObject([
      {
        path: '/api/act/decide',
        body: {
          project: 'atlas-docs',
          task: 'atlas-docs/search-plan',
          name: 'plan.md',
          decision: 'approve',
          said: 'The second way',
          was: row(UNDECIDED[0] ?? aDocument()).rev,
        },
      },
    ])
    expect(one.node.querySelector('textarea')?.value).toBe('')
    expect(one.text()).toContain('approved')
  })

  it('sends the same press again with the same key where nothing came back', async () => {
    const one = await paneWith(PLAN)
    one.answers({ status: 0, body: null })
    await one.press('Close, nothing to do')
    await one.press('Close, nothing to do')
    await one.note('Not now')
    await one.press('Close, nothing to do')
    const keys = one.posts().map((each) => each.body.key)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
    expect(one.node.querySelector('textarea')?.value).toBe('Not now')
  })

  it('answers with words, which go to Tade whether or not its agent is running', async () => {
    const one = await paneWith(PLAN)
    expect(one.button('Answer')).toMatchObject({ hidden: false, disabled: true })
    expect(one.text()).not.toContain('Its agent is not running')
    await one.press('Answer')
    expect(one.posts()).toEqual([])
    await one.note('x'.repeat(2_001))
    expect(one.text()).toContain('1 character too long to send')
    await one.press('Close, nothing to do')
    expect(one.posts()).toEqual([])
    await one.note('Every hour')
    await one.press('Answer')
    expect(one.posts()[0]?.body).toMatchObject({ decision: 'answer', said: 'Every hour' })
  })

  it('that was decided says what, and can still be approved', async () => {
    const icons = await paneWith('doc:pantry-app/icons:icons.md')
    expect(icons.text()).toContain('Tade decided')
    expect(icons.button('Close, nothing to do')?.hidden).toBe(true)
    expect(icons.button('Go ahead')).toBeDefined()
    const backfill = await paneWith('doc:kestrel-etl/backfill:backfill.md')
    expect(backfill.text()).toContain('You approved it')
    expect(backfill.button('Go ahead')).toBeUndefined()
  })

  it('with no file says so, and only nothing can follow', async () => {
    const one = await paneWith('doc:parcel-api/labels:labels.md')
    expect(one.text()).toContain('There is nothing to read here: its file was never written.')
    expect(one.button('Go ahead')).toBeUndefined()
    expect(one.button('Close, nothing to do')?.hidden).toBe(false)
    const gone = await paneWith('doc:pantry-app/old:old.md')
    expect(gone.text()).toContain('its file was deleted')
  })

  it('the machine has no record of is gone: its list, as a gone agent is', async () => {
    const went: unknown[] = []
    const none = await paneWith('doc:pantry-app/none:none.md', {}, (to, how) =>
      went.push([to, how]),
    )
    expect(went).toEqual([[{ ...HOME, view: 'docs', task: null, item: null }, 'replace']])
    expect(none.text()).not.toContain('there is no such document')
  })

  it('written again since is read again before it is decided, where it is not by itself', async () => {
    KEPT.refresh = false
    const one = await paneWith(PLAN)
    const at = new Date(NOW).toISOString()
    await one.open({ doc: { ...row(UNDECIDED[0] ?? aDocument()), at, rev: 'd9.u' } })
    expect(one.text()).toContain('It was written again since you opened it.')
    expect(one.button('Go ahead')).toBeUndefined()
    one.world.written.set('atlas-docs/search-plan plan.md', aDocument({ at: NOW }))
    await one.press('Read the new one')
    expect(one.button('Go ahead')).toBeDefined()
  })

  /** The plan as it is once its agent wrote it again. */
  const again = (one: { world: { written: Map<string, unknown> } }, words: string) => {
    WORDS_MORE.set('plan.md', words)
    one.world.written.set('atlas-docs/search-plan plan.md', aDocument({ at: NOW }))
  }
  const newer = {
    doc: { ...row(UNDECIDED[0] ?? aDocument()), at: new Date(NOW).toISOString(), rev: 'd9.u' },
  }

  it('written again while it is read is drawn as it is now, by itself and where you were', async () => {
    const one = await paneWith(PLAN)
    await vi.waitUntil(() =>
      one.asked.some((each) => each.path.startsWith('/api/document/versions')),
    )
    await settled()
    const scroll = one.node.querySelector('.scroll') as StillElement
    scroll.scrollTop = 300
    again(one, '# A new plan\n\nBuilt every hour.\n')
    await one.open(newer)
    expect(one.text()).toContain('Built every hour.')
    expect(one.text()).not.toContain('How the site is searched')
    expect(scroll.scrollTop).toBe(300)
    expect((one.node.querySelector('.doc-again') as StillElement).hidden).toBe(true)
  })

  it('written again is never drawn under an answer being written, and is once that is gone', async () => {
    const one = await paneWith(PLAN)
    await vi.waitUntil(() =>
      one.asked.some((each) => each.path.startsWith('/api/document/versions')),
    )
    await settled()
    await one.note('Every hour, becau')
    again(one, '# A new plan\n\nBuilt every hour.\n')
    await one.open(newer)
    expect(one.text()).toContain('How the site is searched')
    expect((one.node.querySelector('.doc-again') as StillElement).hidden).toBe(false)
    await one.note('')
    await one.open(newer)
    expect(one.text()).toContain('Built every hour.')
  })

  describe('with older versions of it', () => {
    const menu = () => doc.querySelectorAll('.agent-actions[open] .action-row')
    const withVersions = async () => {
      VERSIONS.set(
        'plan.md',
        [
          { n: 2, words: '# Plan\n\nIt takes 20 s.\n' },
          { n: 1, words: '# Plan\n\nIt takes 40 s.\n' },
        ].map(({ n, words }) => ({
          words,
          row: {
            id: `${n}-1-a`,
            n,
            at: new Date(NOW - 9e6 / n).toISOString(),
            bytes: 30,
            said: null,
          },
        })),
      )
      WORDS_MORE.set('plan.md', '# Plan\n\nIt takes 20 s.\n')
      const sheet = doc.createElement('link')
      sheet.className = 'agent-pane-sheet'
      doc.head.append(sheet)
      const one = await paneWith(PLAN)
      const pick = () => one.node.querySelector('.doc-vers') as StillElement
      await vi.waitUntil(() => pick() !== null && !pick().hidden)
      const choose = async (words: string) => {
        click(pick())
        await settled()
        click(menu().find((each) => each.textContent.startsWith(words)))
        await settled()
      }
      return { ...one, pick, choose }
    }

    it('reads one in its place, with nothing to decide about it, and comes back', async () => {
      const one = await withVersions()
      expect(one.pick().textContent).toBe('Version 2')
      await one.choose('Version 1')
      expect(one.text()).toContain('It takes 40 s.')
      expect(one.text()).toContain('Version 1, handed over')
      expect((one.node.querySelector('.doc-decide') as StillElement).hidden).toBe(true)
      await one.press('Read the newest')
      expect(one.text()).toContain('It takes 20 s.')
      expect((one.node.querySelector('.doc-decide') as StillElement).hidden).toBe(false)
    })

    it('says what changed between two, to the word', async () => {
      const one = await withVersions()
      await one.choose('What changed')
      await vi.waitUntil(() => one.node.querySelector('.doc-changes ins') !== null)
      const said = (mark: string) =>
        one.node.querySelectorAll(`.doc-changes ${mark} mark`).map((each) => each.textContent)
      expect([said('del'), said('ins')]).toEqual([['40'], ['20']])
      await one.press('Read the newest')
      expect((one.node.querySelector('.doc-changes') as StillElement).hidden).toBe(true)
    })
  })

  it('is closed with one press', async () => {
    const one = await paneWith(PLAN)
    await one.press('Close, nothing to do')
    expect(one.posts()).toMatchObject([{ path: '/api/act/decide', body: { decision: 'nothing' } }])
  })

  it('answered, is one press to the machine, never a second message to Tade', async () => {
    const tade = fakeTade()
    const one = await paneWith(PLAN)
    await one.note('Every hour')
    await one.press('Answer')
    expect(one.posts()).toMatchObject([
      { path: '/api/act/decide', body: { decision: 'answer', said: 'Every hour' } },
    ])
    expect(tade.sent).toEqual([])
  })
})

describe('a document drawn as what it is', () => {
  const HTML = 'doc:atlas-docs/search-plan:mock.html'
  const PATCH = 'doc:atlas-docs/search-plan:fix.patch'
  const having = (name: string, words: string, loose = false) => {
    const world = { ...documentsWorld() }
    WORDS_MORE.set(name, words)
    world.written.set(`atlas-docs/search-plan ${name}`, aDocument({ name, loose }))
    return world
  }

  it('is the page itself where it is .html, in a frame that runs nothing of its own', async () => {
    const world = having('mock.html', '<h1>x</h1>')
    world.html = async () => ({ html: '', why: null, scripts: 'off' })
    const one = await paneWith(HTML, {}, () => {}, world)
    const frame = one.node.querySelector('iframe')
    // Only the script that says what is selected in it, which its answer's policy names.
    expect(frame?.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame?.getAttribute('src')).toBe(
      '/api/document/page?task=atlas-docs%2Fsearch-plan&name=mock.html&notes=1',
    )
    expect(one.node.querySelectorAll('.ui-md')).toHaveLength(0)
    expect(one.text()).toContain('Scripts and links out are off')
    // Painted again, it is the same frame: a page being read is never loaded again under it.
    await one.open()
    expect(one.node.querySelector('iframe')).toBe(frame)
  })

  describe('whose own scripts run', () => {
    const running = async (scripts: string) => {
      const world = having('mock.html', '<h1>x</h1>')
      const one = await paneWith(HTML, {}, () => {}, {
        ...world,
        html: async () => ({ html: '', why: null, scripts }) as never,
      })
      const frame = () => one.node.querySelector('iframe') as StillElement
      // What is in the frame is a page of ours, and the document is the one frame in that.
      const inside = { postMessage: () => {} }
      const says = (data: unknown, source: unknown = inside) => {
        for (const on of heard) on({ source, data })
      }
      const holds = () => Reflect.set(frame(), 'contentWindow', { 0: inside })
      holds()
      return { ...one, frame, says, holds }
    }

    it('runs as it is opened, with no press, and is stopped and run again by one', async () => {
      const one = await running('on')
      const src = () => one.frame().getAttribute('src')
      expect(src()).toBe(
        '/api/document/page?task=atlas-docs%2Fsearch-plan&name=mock.html&notes=1&run=1',
      )
      expect(one.frame().getAttribute('sandbox')).toBeNull()
      expect(one.text()).toContain('Its scripts run, with no network and no links out')
      await one.press('Stop its scripts')
      expect(src()).not.toContain('run=1')
      expect(one.frame().getAttribute('sandbox')).toBe('allow-scripts')
      expect(one.text()).toContain('You stopped its scripts')
      await one.press('Run its scripts')
      expect(src()).toContain('run=1')
    })

    it('runs nothing where it may not, and says why', async () => {
      for (const [scripts, why] of [
        ['off', 'Scripts and links out are off'],
        ['keys', 'there is something shaped like a key in it'],
        ['away', 'not at this address'],
        ['toString', 'Scripts and links out are off'],
      ] as const) {
        const one = await running(scripts)
        expect(one.frame().getAttribute('src')).not.toContain('run=1')
        expect(one.frame().getAttribute('sandbox')).toBe('allow-scripts')
        expect(one.text()).toContain(why)
        expect(one.node.querySelector('.doc-runs button')?.hidden).toBe(true)
      }
    })

    it('says that it was stopped for not letting go, on the word of its own frame alone', async () => {
      const one = await running('on')
      one.says({ tade: 'stuck', is: 0 }, {})
      expect(one.text()).toContain('Its scripts run')
      // Nothing it says is more than a word Tade knows.
      for (const data of [null, 'stuck', { tade: 'off' }, { tade: {} }, { tade: 'at', is: {} }])
        one.says(data)
      expect(one.text()).toContain('Its scripts run')
      const was = one.frame()
      one.says({ tade: 'stuck', is: 0 })
      expect(one.text()).toContain('did not let go of the page')
      expect(one.frame()).toBe(was)
      await one.press('Run its scripts')
      expect(one.frame()).not.toBe(was)
    })
  })

  it('is its words as typed where it is neither, and asks nothing where nobody handed it over', async () => {
    const one = await paneWith(PATCH, {}, () => {}, having('fix.patch', '# not a title\n+a', true))
    expect(one.node.querySelector('.doc-plain')?.textContent).toBe('# not a title\n+a')
    expect(one.node.querySelector('.doc-decide')?.hidden).toBe(true)
    expect(rowPressOf({ doc: { loose: true } })).toBeNull()
  })

  it('is listed under whose it is, apart from what waits on a decision', () => {
    const at = (project: string, over = {}) => row(aDocument({ task: `${project}/one`, ...over }))
    const docs = [at('app'), at('site'), at('app', { name: 'fix.patch', loose: true })]
    const scopes = [{ id: 'web', projects: ['site'] }]
    const keys = (of: string) =>
      docSections(docs, [], HOME, NOW, projectsUnder(scopes, of)).map((one) => [
        one.key,
        one.rows.length,
      ])
    expect(keys('')).toEqual([
      ['open', 2],
      ['loose', 1],
    ])
    expect(keys('web')).toEqual([['open', 1]])
    expect(keys('p:app')).toEqual([
      ['open', 1],
      ['loose', 1],
    ])
    expect(keys('gone')).toEqual([])
    expect(placeOf(pathOf({ ...HOME, view: 'docs', at: 'web' }).slice(1))).toMatchObject({
      view: 'docs',
      at: 'web',
    })
  })
})

describe('the list of documents', () => {
  it('reads the machine’s, and the rest on a press', async () => {
    const here = machine()
    const screens = screensOf(here.ctx)
    const node = screens.node as StillElement
    doc.body.append(node)
    const rows = everyRow(here.store)
    const paint = async () => {
      screens.update({
        store: here.store,
        rows,
        place: { ...HOME, view: 'docs' },
        now: NOW,
        alone: false,
      })
      await settled()
    }
    // Read on its first open (`screens.js`): asked for, then drawn.
    await paint()
    await vi.waitUntil(async () => {
      await paint()
      return node.querySelector('.docs-screen')?.textContent.includes('decide') === true
    })
    await paint()
    await paint()
    const screen = node.querySelector('.docs-screen') as StillElement
    expect(screen.textContent).toContain('3 to decide')
    const names = () => screen.querySelectorAll('.dt-n').map((one) => one.textContent)
    expect(names()).toEqual(['plan.md', 'what-is-wrong.md', 'labels.md', 'backfill.md'])
    const more = screen
      .querySelectorAll('button')
      .find((one) => one.textContent === 'Show more, 2 left')
    click(more)
    await settled()
    await paint()
    expect(names()).toHaveLength(6)
    const hrefs = screen.querySelectorAll('a.dt').map((one) => one.getAttribute('href'))
    expect(hrefs[0]).toBe('/?v=docs&t=doc:atlas-docs/search-plan:plan.md')
    const lists = here.asked.filter((one) => one.path.startsWith('/api/documents?'))
    expect(lists.map((one) => one.path)).toEqual([
      '/api/documents?by=date&only=all&from=0',
      '/api/documents?by=date&only=all&from=4',
    ])
    // A tile is what the machine made small: no document is read whole for one.
    expect(here.asked.some((one) => one.path.startsWith('/api/document/read'))).toBe(false)
    const tile = screen.querySelector('.dt-th')
    expect(tile?.textContent).toContain('How the site is searched')
    // Narrowed by a press, it is asked for again.
    click(screen.querySelectorAll('.doc-only button')[1])
    await paint()
    await paint()
    expect(names()).toEqual(['plan.md', 'what-is-wrong.md', 'labels.md'])
    click(screen.querySelectorAll('.doc-only button')[0])
    await paint()
    // And by what is typed, over every one the machine has.
    const find = screen.querySelector('.doc-find') as StillElement
    find.value = ' Labels '
    find.dispatchEvent(new StillEvent('input'))
    await vi.waitUntil(async () => {
      await paint()
      return names().length === 1
    })
    expect(names()).toEqual(['labels.md'])
    expect(here.asked.some((one) => one.path.endsWith('&from=0&q=Labels'))).toBe(true)
    find.value = 'no such words'
    find.dispatchEvent(new StillEvent('input'))
    await vi.waitUntil(async () => {
      await paint()
      return screen.textContent.includes('Nothing matches “no such words”.')
    })
    expect(names()).toEqual([])
  })

  it('closes several undecided ones with one press, each by its own act', async () => {
    const here = machine()
    const screens = screensOf(here.ctx)
    const node = screens.node as StillElement
    doc.body.append(node)
    const rows = everyRow(here.store)
    const paint = async () => {
      screens.update({ store: here.store, rows, place: { ...HOME, view: 'docs' }, now: NOW })
      await settled()
    }
    await paint()
    await vi.waitUntil(async () => {
      await paint()
      return node.querySelector('.docs-screen')?.textContent.includes('decide') === true
    })
    await paint()
    await paint()
    const screen = node.querySelector('.docs-screen') as StillElement
    const pressed = async (words: string) => {
      click(screen.querySelectorAll('button').find((one) => one.textContent.startsWith(words)))
      await settled()
      await paint()
    }
    await pressed('Close several')
    const boxes = screen.querySelectorAll('.doc-several input')
    expect(boxes).toHaveLength(3)
    await pressed('Tick all')
    expect(screen.textContent).toContain('Close 3, nothing to do')
    await pressed('Close 3, nothing to do')
    const closed = here.posts().filter((one) => one.path === '/api/act/decide')
    expect(closed.map((one) => one.body.decision)).toEqual(['nothing', 'nothing', 'nothing'])
    expect(new Set(closed.map((one) => one.body.key)).size).toBe(3)
    expect(screen.textContent).toContain('Closed 3.')
  })
})

const text = (words: string, more = 0) => ({ words, more, text: 0 })
const ask = (said: string, labels: string[], many = false) => ({
  ask: text(said),
  short: '',
  many,
  options: labels.map((label) => ({ label: text(label), about: null })),
})
const question = (...asks: object[]) => ({ call: 'q1', kind: 'question', plan: null, asks }) as any
const ONE = question(ask('Which colour?', ['Red', 'Blue']))
const TWO = question(
  ask('Which colour?', ['Red', 'Blue']),
  ask('Toppings?', ['Ham', 'Olives'], true),
)

describe('a question', () => {
  it('is answered by one press, or by the picks of several together', () => {
    expect([ONE, TWO].map(isOne)).toEqual([true, false])
    expect(isOne(question(ask('Toppings?', ['Ham'], true)))).toBe(false)
    expect(pressable(ONE)).toBe(true)
    expect(pressable({ ...ONE, plan: text('# Plan') })).toBe(false)
    expect(pressable(question(ask('What is it?', [])))).toBe(false)
    const cut = question({ ...ask('Which?', []), options: [{ label: text('Re', 9), about: null }] })
    expect(pressable(cut)).toBe(false)
    const picks = [
      { on: [1], words: '' },
      { on: [0, 1], words: ' and cheese ' },
    ]
    expect(answerOf(TWO, picks)).toBe('Which colour?\nBlue\n\nToppings?\nHam, Olives, and cheese')
    expect(unanswered(TWO, picks)).toEqual([])
    const none = [picks[0], { on: [], words: ' ' }] as never
    expect(unanswered(TWO, none)).toEqual([TWO.asks[1]])
    const long = question(ask('a'.repeat(1_990), ['Red']), ask('b', ['Ham']))
    expect(
      answerOf(long, [
        { on: [0], words: '' },
        { on: [0], words: '' },
      ]),
    ).toBe('Question 1: Red\nQuestion 2: Ham')
    expect(pickedIn({ on: [0], words: 'x' }, 1, false)).toEqual({ on: [1], words: 'x' })
    expect(pickedIn({ on: [0], words: '' }, 0, false).on).toEqual([])
    expect(pickedIn({ on: [1], words: '' }, 0, true).on).toEqual([0, 1])
    expect(pickedIn({ on: [0, 1], words: '' }, 0, true).on).toEqual([1])
  })

  function form(came = { ok: true }, kept = new Map<string, string>()) {
    const sent: string[] = []
    const made = askFormOf({
      send: async (words) => {
        sent.push(words)
        return came
      },
      words: (name) => kept.get(name) ?? '',
      keep: (name, words) => void kept.set(name, words),
    })
    const view = {
      whole: (one: object) => ({ ...one, busy: false, failed: false }),
      rest: () => {},
    }
    const node = made.node as StillElement
    const opts = () => node.querySelectorAll('button.opt')
    const open = (is: { call: string } | null, may = true) =>
      made.update(is, view, may, is === null ? null : `row ${is.call}`)
    return { made, node, sent, opts, open, line: made.line as StillElement }
  }

  it('sends the option that was pressed, once', async () => {
    const one = form()
    one.open(ONE)
    expect(one.opts().map((each) => each.textContent)).toEqual(['Red', 'Blue'])
    expect(one.line.hidden).toBe(true)
    click(one.opts()[1])
    click(one.opts()[0])
    await settled()
    click(one.opts()[0])
    expect(one.sent).toEqual(['Blue'])
    expect(one.opts()[0]).toMatchObject({ disabled: true })
    // The next one it asks is its own.
    one.open({ ...ONE, call: 'q2' })
    expect(one.opts()[0]).toMatchObject({ disabled: false })
    one.open(null)
    expect(one.node.hidden).toBe(true)
  })

  it('may be pressed again where it was not sent', async () => {
    const one = form({ ok: false })
    one.open(ONE)
    click(one.opts()[0])
    await settled()
    click(one.opts()[0])
    expect(one.sent).toEqual(['Red', 'Red'])
  })

  it('that is several is sent once each has an answer', async () => {
    const one = form()
    one.open(TWO)
    const send = one.line.querySelector('button') as StillElement
    expect(send).toMatchObject({ disabled: true })
    click(one.opts()[0])
    click(one.opts()[1])
    expect(one.opts().map((each) => each.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
      'false',
    ])
    expect(one.line.textContent).toContain('1 of 2 answered')
    const other = one.node.querySelectorAll('input')[1] as StillElement
    other.value = 'cheese'
    other.dispatchEvent(new StillEvent('input'))
    click(one.opts()[3])
    expect(send).toMatchObject({ disabled: false })
    click(send)
    await settled()
    click(send)
    expect(one.sent).toEqual(['Which colour?\nBlue\n\nToppings?\nOlives, cheese'])
  })

  it('has its other words back, each under its own question, and another has none of them', () => {
    const kept = new Map<string, string>()
    const inputs = (of: ReturnType<typeof form>) =>
      of.node.querySelectorAll('input').map((each) => each.value)
    const one = form({ ok: true }, kept)
    expect(one.open(TWO)).toBe(true)
    expect(one.open(TWO)).toBe(false)
    const write = (at: number, words: string) => {
      const input = one.node.querySelectorAll('input')[at] as StillElement
      input.value = words
      input.dispatchEvent(new StillEvent('input'))
    }
    write(1, 'cheese, ')
    expect([...kept]).toEqual([['row q1', '\ncheese, ']])
    expect(inputs(one)).toEqual(['', 'cheese, '])
    one.open({ ...TWO, call: 'q2' })
    expect(inputs(one)).toEqual(['', ''])
    one.open(null)
    one.open(TWO)
    expect(inputs(one)).toEqual(['', 'cheese, '])
    // The page opened again, and another tab that typed on.
    const two = form({ ok: true }, kept)
    two.open(TWO)
    expect(inputs(two)).toEqual(['', 'cheese, '])
    write(0, 'Green')
    two.made.again()
    expect(inputs(two)).toEqual(['Green', 'cheese, '])
    expect(two.sent).toEqual([])
    // Nothing but blanks is nothing to keep.
    write(0, '')
    write(1, ' ')
    expect(kept.get('row q1')).toBe('')
  })

  it('that cannot be answered from here is only read', () => {
    const one = form()
    one.open(ONE, false)
    expect(one.opts()).toEqual([])
    expect(one.node.textContent).toContain('Which colour?')
    expect(one.node.querySelectorAll('li')).toHaveLength(2)
  })
})

describe('comments on its passages, sent to the task that wrote it', () => {
  const TASK = 'atlas-docs/search-plan'
  /** Its agent's row, which may be told something now unless `can` says otherwise. */
  const agent = (can = [{ verb: 'annotate', how: 'now' }], cannot: object[] = []) => ({
    kind: 'task',
    key: `\u001f${TASK}`,
    id: TASK,
    project: 'atlas-docs',
    name: 'search-plan',
    task: { id: TASK, rev: 't9', can, cannot },
  })
  /** The pane with the document open, its agent among the rows, and a selection to make. */
  async function opened(own: object | null = agent(), id = PLAN, world = documentsWorld()) {
    const one = await paneWith(id, {}, () => {}, world)
    const rows = own === null ? one.rows : [...one.rows, own]
    const live = one.rows.find((each) => each.id === id)
    const of = docOf(id)
    const row = { key: id, id, project: 'atlas-docs', doc: null, ...live, of, live: true }
    one.pane.update({ row, rows, place: HOME, now: NOW, alone: true })
    await settled()
    // The module is read when the document is first opened; drawn again once it is.
    one.pane.update({ row, rows, place: HOME, now: NOW, alone: true })
    await settled()
    const pages = one.node.querySelector('.doc-pages') as StillElement
    const select = (text: string, inside: StillElement | null = pages.querySelector('p')) => {
      Reflect.set(globalThis, 'getSelection', () => ({
        rangeCount: 1,
        isCollapsed: false,
        getRangeAt: () => ({ commonAncestorContainer: inside }),
        toString: () => text,
        removeAllRanges: () => {},
      }))
      doc.dispatchEvent(new StillEvent('selectionchange'))
    }
    const box = () => one.node.querySelector('dialog.dcom-box') as StillElement
    const bar = () => one.node.querySelector('.dcom') as StillElement
    const pick = () => one.node.querySelector('.dcom-pick') as StillElement
    return {
      ...one,
      select,
      box,
      bar,
      pick,
      async comment(passage: string, words: string) {
        select(passage)
        click(pick().querySelector('button'))
        const input = box().querySelector('textarea') as StillElement
        input.value = words
        box().querySelector('form')?.dispatchEvent(new StillEvent('submit'))
        await settled()
      },
    }
  }
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'getSelection')
  })

  it('are on a page too, by what its own frame says is selected in it', async () => {
    const world = documentsWorld()
    WORDS_MORE.set('mock.html', '<p>Built every hour</p>')
    world.written.set(`${TASK} mock.html`, aDocument({ name: 'mock.html' }))
    const one = await opened(agent(), 'doc:atlas-docs/search-plan:mock.html', world)
    const inside = { postMessage: () => {} }
    Reflect.set(one.node.querySelector('iframe') as StillElement, 'contentWindow', { 0: inside })
    const says = (source: unknown, is: string) => {
      for (const on of heard) on({ source, data: { tade: 'passage', is } })
    }
    // Another window saying the same is nobody's selection.
    says({}, 'Built every hour')
    expect(one.pick().hidden).toBe(true)
    says(inside, 'Built every hour')
    expect(one.pick().hidden).toBe(false)
    click(one.pick().querySelector('button'))
    const input = one.box().querySelector('textarea') as StillElement
    input.value = 'Too often'
    one.box().querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    await settled()
    await one.press('Send all to search-plan')
    expect(one.posts()[0]?.body).toMatchObject({
      name: 'mock.html',
      passages: [{ passage: 'Built every hour', words: 'Too often' }],
    })
  })

  it('are drafts on their passages, with nothing sent, until Send all sends them as one', async () => {
    const one = await opened()
    expect(one.pick().hidden).toBe(true)
    // A selection outside the document offers nothing.
    one.select('Decide about it', one.node.querySelector('h2'))
    expect(one.pick().hidden).toBe(true)
    await one.comment('  The search box finds **nothing**\r\n today  ', 'Why nothing?')
    expect(one.box().open).toBe(false)
    await one.comment('A job every hour', '  Too slow.\n  Say why.')
    expect(one.posts()).toEqual([])
    expect(one.bar().hidden).toBe(false)
    expect(one.bar().textContent).toContain('2 comments for search-plan, not sent yet')
    expect(one.bar().textContent).toContain('A job every hour')
    await one.press('Send all to search-plan')
    // One act, on the task that wrote it, with each passage as it was selected and the words as typed.
    expect(one.posts()).toHaveLength(1)
    const sent = one.posts()[0]
    expect(sent?.path).toBe('/api/act/annotate')
    expect(sent?.body).toMatchObject({
      task: TASK,
      was: 't9',
      name: 'plan.md',
      written: Date.parse(row(UNDECIDED[0] ?? aDocument()).at),
      passages: [
        { passage: 'The search box finds **nothing**\n today', words: 'Why nothing?' },
        { passage: 'A job every hour', words: '  Too slow.\n  Say why.' },
      ],
    })
    expect(ANNOTATE.read(sent?.body).ok).toBe(true)
    // Sent, they are gone, and what came of it is said.
    expect(one.bar().textContent).not.toContain('comments for')
    expect(one.bar().textContent).toContain('approved')
  })

  it('are kept where the message was not taken, changed on their passage, and taken out', async () => {
    const one = await opened()
    await one.comment('A job every hour', 'One')
    await one.comment('Built with the site', 'Two')
    // Commenting on a passage again is changing what is said of it.
    await one.comment('A job every hour', 'One, changed')
    expect(one.bar().textContent).toContain('2 comments for')
    expect(one.bar().textContent).toContain('One, changed')
    one.answers({ status: 409, body: { error: 'stale', rev: 'x' } })
    await one.press('Send all to')
    expect(one.bar().textContent).toContain('2 comments for')
    await one.press('Take it out')
    expect(one.bar().textContent).toContain('1 comment for')
  })

  it('say why they cannot be sent where its agent cannot be told, and are not offered without one', async () => {
    const stopped = await opened(agent([], [{ verb: 'annotate', why: 'no agent is running' }]))
    await stopped.comment('A job every hour', 'One')
    expect(stopped.button('Send all to')?.hidden).toBe(true)
    expect(stopped.bar().textContent).toContain('It cannot be sent them now: no agent is running.')
    const none = await opened(null)
    none.select('A job every hour')
    expect(none.pick().hidden).toBe(true)
  })

  it('say before the press that Send all opens a stopped agent again where it left off', async () => {
    const stopped = await opened(agent([{ verb: 'annotate', how: 'reopen' }]))
    await stopped.comment('A job every hour', 'One')
    expect(stopped.button('Send all to search-plan')?.hidden).toBe(false)
    expect(stopped.bar().textContent).toContain(
      'search-plan has stopped: Send all opens it again where it left off.',
    )
    await stopped.press('Send all to search-plan')
    expect(stopped.posts()[0]?.path).toBe('/api/act/annotate')
    // Running, it says nothing of the kind.
    const running = await opened()
    await running.comment('A job every hour', 'One')
    expect(running.bar().textContent).not.toContain('has stopped')
  })

  it('never go past what one message may carry, and say by how much', () => {
    expect([PASSAGES_MOST, PASSAGE_MOST, PAGE_ANNOTATE_MOST]).toEqual([
      REVIEW_MOST,
      BOUNDS.said,
      ANNOTATE_MOST,
    ])
    expect(passageOf('  a \t\r\nb\u001fc\u0007  ')).toBe('a\nbc')
    const kept = (n: number, words = 'w') => ({ name: `x\u001fp${n}`, passage: `p${n}`, words })
    const many = Array.from({ length: REVIEW_MOST + 1 }, (_, n) => kept(n))
    expect(annotateOf(many).over).toMatch(/^1 comments too many/)
    expect(annotateOf(many.slice(0, REVIEW_MOST)).over).toBeNull()
    expect(annotateOf([kept(0, 'w'.repeat(BOUNDS.said + 1))]).over).toBe(
      'A comment is 1 characters too long.',
    )
    const wordy = Array.from({ length: 9 }, (_, n) => kept(n, 'w'.repeat(BOUNDS.said)))
    expect(annotateOf(wordy).over).toMatch(/characters too long: say less/)
    expect(
      commentOf({ name: `agent:\u001fa/b\u001fdoc\u001fplan.md\u001fthe passage`, words: 'w' }),
    ).toEqual({
      name: `agent:\u001fa/b\u001fdoc\u001fplan.md\u001fthe passage`,
      passage: 'the passage',
      words: 'w',
    })
  })
})
