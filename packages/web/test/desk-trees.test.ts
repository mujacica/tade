import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { BOUNDS, REVIEW_MOST } from '../src/acting.ts'
import { everyRow, keyOf } from '../src/assets/next/folds.js'
import { HOME, onTree, pathOf, placeOf, treePlace } from '../src/assets/next/place.js'
import { REVIEWS_MS, reviewRows } from '../src/assets/next/review-rows.js'
import { PANE_VIEWS, screensOf } from '../src/assets/next/screens.js'
import { logAt, logOf, REASON_MOST } from '../src/assets/next/tree-checks.js'
import {
  SOURCE_MOST as PAGE_SOURCE_MOST,
  saveBody,
  unsavedWhy,
} from '../src/assets/next/tree-edit.js'
import { WIDE } from '../src/assets/next/tree-files.js'
import {
  placeOf as commentPlaceOf,
  COMMENT_MOST as LINE_COMMENT_MOST,
  lineSaid,
  REVIEW_MOST as PAGE_REVIEW_MOST,
  REVIEW_WORDS_MOST,
  reopens,
  reviewOf,
} from '../src/assets/next/tree-line.js'
import { mergeBand } from '../src/assets/next/tree-reviews.js'
import { COMMENT_MOST, cameOf, unsentWhy } from '../src/assets/next/tree-say.js'
import {
  changesSaid,
  checkGroup,
  checkSaid,
  commitSaid,
  crumbsOf,
  diffRows,
  freshDiff,
  LIST_MS,
  linesSaid,
  listReader,
  opensFirst,
  overruledSaid,
  pieceReader,
  readySaid,
  reviewFor,
  reviewGroup,
  reviewSaid,
  sameTree,
  splitRows,
  standSaid,
  TREE_SAID,
  tagSaid,
  tookSaid,
  treeOf,
  treePath,
  whySaid,
} from '../src/assets/next/trees.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import { blobOf, NOTHING, SOURCE_MOST, TREE_PAGES, TREE_WHYS } from '../src/trees.ts'
import { COMMENT, REVIEW, SAVE } from '../src/verbs.ts'
import {
  CHECKS,
  HEAD,
  LOG,
  PROJECT,
  REVIEWS,
  TASK,
  treeAsked,
  treesInput,
  treesWorld,
} from './desk-trees-world.ts'
import { NOW, reach } from './fixtures.ts'

// One project's work on the Desk: what the page works out, then its nodes in
// the stand-in document, over the world's own work. How they look is
// `scripts/browser-desk-trees.ts`.

const was = ['document', 'addEventListener', 'localStorage'].map(
  (name) => [name, Reflect.get(globalThis, name)] as const,
)
let doc: StillDocument
let heard: Record<string, ((event: object) => void)[]> = {}
/** What this browser keeps, and whether it is full. */
let stored = new Map<string, string>()
let full = false
beforeEach(() => {
  heard = {}
  stored = new Map()
  full = false
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem(key: string, value: string) {
        if (full) throw new Error('QuotaExceededError')
        stored.set(key, value)
      },
      removeItem: (key: string) => stored.delete(key),
    },
    configurable: true,
    writable: true,
  })
  doc = new StillDocument()
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'addEventListener', (kind: string, hear: (event: object) => void) => {
    heard[kind] = [...(heard[kind] ?? []), hear]
  })
})
afterEach(() => {
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

const settled = async () => {
  for (let n = 0; n < 80; n += 1) await Promise.resolve()
}
const click = (node: StillElement | null | undefined) =>
  node?.dispatchEvent(new StillEvent('click'))
const TREE = { project: PROJECT, of: TASK }
const OWN = { project: PROJECT, of: '' }

function storeOf(merges = true) {
  const store = emptyStore()
  applySnapshot(store, projector(treesInput(merges, { reach: reach() }), NOW).snapshot())
  return store
}

/** The screens over the world, asked as a page asks a machine. */
function page(merges = true) {
  const world = treesWorld()
  const store = storeOf(merges)
  const posts: { path: string; body: any }[] = []
  const told: { key: string; words: string }[] = []
  let post: { status: number; body: unknown } = { status: 200, body: { did: true, said: 'done.' } }
  let place = treePlace(HOME, TREE, 'changes')
  let now = NOW
  let down = false
  let clear = false
  const ctx: Record<string, unknown> = {
    ask: async (method: string, path: string, body?: unknown) => {
      if (method === 'POST') {
        posts.push({ path, body })
        return post
      }
      return down ? { status: 0, body: null } : treeAsked(world, path)
    },
    session: () => ({ device: 'dev_7f3a9c21', clear }),
    tell: (row: { key: string }, words: string) => told.push({ key: row.key, words }),
    store: () => store,
    revOf: () => 7,
    sentence: () => 'It said no',
    paint: () => {},
    back: () => {},
    filter: () => {},
    openFilter: () => {},
    place: () => place,
    now: () => now,
  }
  const screens = screensOf(ctx) as unknown as {
    node: StillElement
    update(view: unknown): void
    press(): void
    rest(): void
    move(by: number): void
  }
  // In the page, as a browser has it: a confirm opens beside the press that asked.
  doc.body.append(screens.node)
  const draw = () => screens.update({ store, rows: everyRow(store), place, now, alone: false })
  return {
    world,
    store,
    posts,
    told,
    /** Whether this device may ask for anything: one paired in the clear may not. */
    may: (is: boolean) => {
      clear = !is
    },
    screens,
    ctx,
    answers: (next: typeof post) => {
      post = next
    },
    falls: (is: boolean) => {
      down = is
    },
    later: (ms: number) => {
      now += ms
    },
    /** Draw, let what was asked come back, and draw that. */
    async at(next: typeof place = place) {
      place = next
      draw()
      // Its files are read the first time it is opened.
      await vi.waitFor(() => {
        for (const sheet of doc.querySelectorAll('link'))
          sheet.dispatchEvent(new StillEvent('load'))
        if (screens.node.textContent.includes('Opening…')) throw new Error('not read yet')
      })
      for (let n = 0; n < 4; n += 1) {
        draw()
        await settled()
      }
      draw()
    },
    one: (selector: string) =>
      [...screens.node.querySelectorAll(selector)].find(
        (each) => each.closest('[hidden]') === null,
      ) ?? null,
    all: (selector: string) =>
      [...screens.node.querySelectorAll(selector)].filter(
        (each) => each.closest('[hidden]') === null,
      ),
    press(words: string) {
      const found = [...screens.node.querySelectorAll('button')].find(
        (each) => each.closest('[hidden]') === null && each.textContent.startsWith(words),
      )
      if (found === undefined) throw new Error(`no press says ${words}`)
      click(found)
    },
    words: () =>
      [...screens.node.querySelectorAll('.tree-screen .col > *')]
        .filter((each) => !each.hidden)
        .map(shown)
        .join(' '),
  }
}

/** What is drawn in a node, with nothing that is hidden. */
function shown(node: any): string {
  if (node.childNodes === undefined) return node.textContent
  if (node.hidden === true) return ''
  return [...node.childNodes].map((one) => shown(one)).join(' ')
}

describe('what the page works out', () => {
  it('has the machine’s own words for why there is nothing', () => {
    expect(TREE_SAID).toEqual(TREE_WHYS)
    expect(whySaid('that machine is not answering')).toBe('That machine is not answering.')
    expect(whySaid('none')).toBe('It is not there.')
    expect(REASON_MOST).toBe(BOUNDS.reason)
  })

  it('has every screen in the address, and reads it back', () => {
    for (const view of ['changes', 'commits', 'checks', 'reviews', 'files']) {
      expect(PANE_VIEWS).toContain(view)
      for (const at of ['', 'src/a b.ts', 'tests abc-1.log', '412']) {
        const place = treePlace(HOME, { project: 'app', of: 'app/fix' }, view, at)
        expect(placeOf(pathOf(place).slice('/'.length))).toEqual(place)
        expect(onTree(place)).toBe(true)
      }
    }
    // A tree with no project is no tree, and what was open in one is nowhere else.
    expect(placeOf('?v=changes').view).toBe('projects')
    expect(placeOf('?v=machine&j=app&w=app/fix&at=x')).toEqual({ ...HOME, view: 'machine' })
    // Documents keep an `at` of their own, whose they are, and nothing else of a tree's.
    expect(placeOf('?v=docs&j=app&w=app/fix&at=x')).toEqual({ ...HOME, view: 'docs', at: 'x' })
    expect(treeOf(HOME)).toBeNull()
    expect(treeOf(treePlace(HOME, TREE, 'files'))).toEqual(TREE)
    expect(sameTree(TREE, { ...TREE })).toBe(true)
    expect(sameTree(TREE, OWN)).toBe(false)
    expect(sameTree(null, TREE)).toBe(false)
  })

  it('asks this machine, and a project’s reviews for the project', () => {
    expect(treePath(TREE, 'diff', { path: 'a b.ts', sha: '' })).toBe(
      `/api/tree/diff?project=${PROJECT}&task=${encodeURIComponent(TASK)}&path=a+b.ts`,
    )
    expect(treePath(TREE, 'reviews')).toBe(`/api/tree/reviews?project=${PROJECT}`)
  })

  it('reads a diff line by line, its numbers carried from one piece to the next', () => {
    const at = freshDiff()
    const first = diffRows(
      'diff --git a/x b/x\nold mode 100644\nnew mode 100755\n--- a/x\n+++ b/x\n@@ -3,4 +3,4 @@ function a() {\n one\n-two\n+2\n',
      at,
    )
    expect(first.map((one) => [one.kind, one.old, one.now, one.words])).toEqual([
      ['note', null, null, 'Its mode was 100644.'],
      ['note', null, null, 'Its mode is now 100755.'],
      ['at', null, null, 'function a() {'],
      ['same', 3, 3, 'one'],
      ['del', 4, null, 'two'],
      ['add', null, 4, '2'],
    ])
    const next = diffRows('---three\n+++three\n\n\\ No newline at end of file\n', at)
    expect(next.map((one) => [one.kind, one.old, one.now, one.words])).toEqual([
      // A line that began with two signs of its own is a line, not a heading.
      ['del', 5, null, '--three'],
      ['add', null, 5, '++three'],
      ['same', 6, 6, ''],
      ['note', null, null, 'No newline at end of file'],
    ])
  })

  it('sets a change side by side: what was taken out beside what took its place', () => {
    const rows = diffRows(
      '@@ -1,6 +1,6 @@ top\n one\n-two\n-three\n+2\n four\n+five\n-six\n+6\n\\ No newline at end of file\n',
      freshDiff(),
    )
    const said = splitRows(rows).map((one) =>
      'whole' in one
        ? [one.whole.kind]
        : [one.old?.kind ?? '', one.old?.old ?? null, one.now?.kind ?? '', one.now?.now ?? null],
    )
    expect(said).toEqual([
      ['at'],
      ['same', 1, 'same', 1],
      ['del', 2, 'add', 2],
      ['del', 3, '', null],
      ['same', 4, 'same', 3],
      // Put in, then taken out: two changes, never one paired backwards.
      ['', null, 'add', 4],
      ['del', 5, 'add', 5],
      ['note'],
    ])
    expect(splitRows([])).toEqual([])
  })

  it('says no number after a line whose sign was taken out with a key', () => {
    const rows = diffRows('@@ -1 +1,3 @@\n+a\n[taken out]\n+b\n@@ -9 +11 @@\n+c\n', freshDiff())
    expect(rows.map((one) => one.now)).toEqual([null, 1, null, null, null, 11])
  })

  it('says what no line says: not text, and only renamed', () => {
    const said = (words: string) => diffRows(words, freshDiff()).map((one) => one.words)
    expect(said('Binary files a/x.png and b/x.png differ\n')[0]).toMatch(/not text/)
    expect(said('similarity index 100%\nrename from a\nrename to b\n')).toEqual([
      'Renamed, with nothing changed in it.',
    ])
  })

  it('says what is known of a file, and nothing that is not', () => {
    expect(linesSaid(null, '+')).toBe('')
    expect(linesSaid(0, '+')).toBe('+0')
    expect(tagSaid({ what: 'changed' })).toBe('')
    expect(tagSaid({ what: 'new' })).toBe('new, not added')
    expect(tagSaid({ what: 'odd' })).toBe('odd')
    const tree = { base: 'main' }
    expect(changesSaid({ tree, all: 1, added: 1, removed: 0 })).toBe(
      '1 file changed since main, 1 line added, 0 removed',
    )
    expect(changesSaid({ tree: { base: '' }, all: 2, added: 3, removed: 1 })).toContain(
      'not committed',
    )
    expect(changesSaid({ tree, all: 0, added: 0, removed: 0 })).toBe('Nothing changed')
    expect(commitSaid({ at: '', task: '', files: null }, NOW)).toBe('Nobody says it is theirs')
    expect([null, 12.2, 252].map(tookSaid)).toEqual(['', '12 s', '4 min 12 s'])
  })

  it('opens the first few files while they are short, and always one that is not too long', () => {
    const file = (path: string, added: number | null) => ({ path, added, removed: 0 })
    expect([...opensFirst([file('a', 10), file('b', 10), file('c', 9_000)])]).toEqual(['a', 'b'])
    expect([...opensFirst([file('a', 9_000), file('b', 1)])]).toEqual([])
    expect([...opensFirst([file('a', 500), file('b', 1)])]).toEqual(['a'])
    expect(opensFirst(Array.from({ length: 20 }, (_, n) => file(`${n}`, 1))).size).toBe(6)
    expect([...opensFirst([file('a', null)])]).toEqual(['a'])
  })

  it('never says green of what nobody ran', () => {
    const page = { ...NOTHING.checks(null), checks: [...CHECKS] }
    expect(standSaid({ ...page, state: 'fail' })).toEqual({
      word: 'Red',
      said: 'tests.',
      group: 'fail',
    })
    const none = page.checks.map((one) => ({ ...one, state: 'not run' }))
    expect(standSaid({ ...page, checks: none })).toEqual({
      word: 'Not known',
      said: 'Nobody has run them, so Tade does not know.',
      group: 'idle',
    })
    expect(standSaid({ ...page, pending: 'pages has not run' }).said).toBe(
      'Not all of them have an answer: pages has not run.',
    )
    expect(standSaid(NOTHING.checks(null)).word).toBe('Not known')
    expect(standSaid(NOTHING.checks('gone'))).toMatchObject({
      word: 'Not known',
      said: 'It is gone.',
    })
    expect(standSaid({ ...page, state: 'pass' }).word).toBe('Green')
    expect(standSaid({ ...page, state: 'pass', checks: CHECKS.slice(0, 1) }).said).toMatch(
      /^The one/,
    )
    const running = { since: '', by: 'you', done: 1, total: 3 }
    expect(standSaid({ ...page, state: 'pass', running })).toMatchObject({
      word: 'Running now',
      group: 'work',
    })
    const states = ['passed', 'running', 'failed', 'timed out', 'not run', 'cancelled', 'queued']
    expect(states.map(checkGroup)).toEqual(['pass', 'work', 'fail', 'fail', 'idle', 'idle', 'idle'])
    expect(checkSaid({ ...CHECKS[1] }, NOW)).toContain('the same files as now')
    expect(checkSaid({ ...CHECKS[1], state: 'cancelled', carried: false }, NOW)).toMatch(
      /^Cancelled, .*at 00000000|^Cancelled, .*at cccccccc/,
    )
  })

  it('says who overruled it, how long, and that it is still red', () => {
    const one = { by: 'you', reason: 'Flaky.', at: '', scope: 'next push', until: '' }
    expect(overruledSaid(null, NOW)).toBe('')
    expect(overruledSaid(one, NOW)).toBe(
      'You let the next push through anyway: Flaky. The check is still red.',
    )
    const until = new Date(NOW + 3_600_000).toISOString()
    expect(overruledSaid({ ...one, until }, NOW)).toContain('until ')
  })

  it('says how a review stands, and finds the one a tree is out for', () => {
    const [mine, theirs] = REVIEWS
    expect(reviewSaid({ ...mine }, NOW)).toMatch(/^Open by mona, checks green, approved, /)
    expect(reviewSaid({ ...theirs, conflicts: true, updated: '' }, NOW)).toBe(
      'Open by sam, checks red, not approved yet, has conflicts',
    )
    const group = (over: object) => reviewGroup({ ...mine, ...over })
    expect(group({})).toBe('review')
    expect(group({ waitingOnYou: true })).toBe('need')
    expect(group({ conflicts: true })).toBe('fail')
    expect(group({ state: 'merged' })).toBe('done')
    expect(group({ state: 'closed' })).toBe('off')
    const list = { ...NOTHING.reviews(null), reviews: [...REVIEWS] }
    expect(reviewFor(list, TREE, '')?.number).toBe(412)
    expect(reviewFor(list, OWN, 'search-index')?.number).toBe(415)
    expect(reviewFor(list, OWN, '')).toBeNull()
    expect(reviewFor(list, OWN, 'other')).toBeNull()
    expect(reviewFor(null, TREE, '')).toBeNull()
    const over = { ...list, reviews: [{ ...REVIEWS[0], state: 'merged' }] }
    expect(reviewFor(over, TREE, '')).toBeNull()
  })

  it('is ready to merge only where the machine, the forge and this device all say so', () => {
    const ready = { review: REVIEWS[0], unmerged: '' }
    const yes = { kind: 'yes' }
    const green = { ...NOTHING.checks(null), state: 'pass', checks: [CHECKS[1]] }
    const asked = (
      over: object,
      may: { kind: string; why?: string } = yes,
      checks: object | null = green,
    ) => readySaid({ ...ready, ...over }, may, checks)
    expect(asked({})).toEqual({
      kind: 'ready',
      word: 'Ready to merge',
      said: REVIEWS[0]!.title,
    })
    expect(asked({ unmerged: 'Nobody has approved it yet.' })).toEqual({
      kind: 'no',
      word: 'Not ready to merge',
      said: 'Nobody has approved it yet.',
    })
    expect(asked({}, { kind: 'no', why: 'merging is off' }).said).toBe('Merging is off.')
    expect(asked({}, { kind: 'no', why: '' }).kind).toBe('no')
    expect(asked({ review: { ...REVIEWS[0], state: 'merged' } }).said).toBe('It is merged.')
    expect(asked({ review: null }).kind).toBe('no')
  })

  it('names the side that is red, and never calls it ready where that is this one', () => {
    const yes = { kind: 'yes' }
    const ready = { review: REVIEWS[0]!, unmerged: '' }
    const at = (over: object) => ({ ...NOTHING.checks(null), ...over })
    const red = at({ state: 'fail', checks: CHECKS })
    expect(readySaid(ready, yes, red)).toEqual({
      kind: 'red',
      word: 'Red here, green on GitHub',
      said: 'Failed here: tests.',
    })
    // Red still, while another runs, whatever they add up to by then.
    expect(readySaid(ready, yes, { ...red, state: 'unknown', running: {} })).toMatchObject({
      kind: 'red',
      word: 'Red here, green on GitHub',
    })
    expect(readySaid(ready, yes, at({ state: 'fail' }))).toMatchObject({ kind: 'red', said: '' })
    // One nobody requires is not in the way.
    const extra = { ...CHECKS[0]!, required: false }
    expect(readySaid(ready, yes, at({ state: 'pass', checks: [extra] })).kind).toBe('ready')
    // The reverse: the forge says no, and the machine keeps the press away.
    const there = { review: { ...REVIEWS[0]!, checks: 'failed' }, unmerged: 'Its checks are red.' }
    // Red in its words, so red on the band, and still no press.
    expect(readySaid(there, yes, at({ state: 'pass', checks: [CHECKS[1]] }))).toEqual({
      kind: 'no',
      red: true,
      word: 'Not ready to merge',
      said: 'Its checks are red. The checks are red on GitHub and green here.',
    })
    // Not known is never said as green.
    const said = (checks: object | null, over: object = {}) =>
      readySaid({ ...ready, review: { ...REVIEWS[0]!, ...over } }, yes, checks).said
    expect(said(at({ checks: [CHECKS[2]] }))).toBe(
      'The checks are green on GitHub and not run here.',
    )
    expect(said(at({ checks: [CHECKS[1], CHECKS[2]] }))).toMatch(/and not all run here\.$/)
    expect(said(at({ running: {} }))).toMatch(/and still running here\.$/)
    expect(said(at({ why: 'slow' }))).toMatch(/and not known here\.$/)
    expect(said(null, { url: '', checks: 'none' })).toBe(
      'The checks are not known where the review is and not known here.',
    )
    expect(said(null, { url: 'https://git.acme.dev/x/1' })).toMatch(/green on git\.acme\.dev/)
  })

  it('opens each folder on a path, and one log by its check and its name', () => {
    expect(crumbsOf('src/links/check.ts')).toEqual([
      { name: 'src', at: 'src/' },
      { name: 'links', at: 'src/links/' },
      { name: 'check.ts', at: 'src/links/check.ts' },
    ])
    expect(crumbsOf('src/')).toEqual([{ name: 'src', at: 'src/' }])
    expect(logOf('')).toBeNull()
    expect(logOf(logAt({ id: 'tests', log: 'a-1.log' }))).toEqual({
      check: 'tests',
      log: 'a-1.log',
    })
    expect(logOf(logAt({ id: 'tests', log: '' }))).toEqual({ check: 'tests', log: '' })
  })
})

describe('the readers', () => {
  it('join a list’s pages, and lose none where one cannot be read', async () => {
    const all = page()
    const list = listReader(all.ctx as never, 'commits', 'commits', () => {})
    list.open(TREE)
    list.open(TREE)
    expect(list.reading()).toBe(true)
    await settled()
    expect(list.held()?.commits).toHaveLength(TREE_PAGES.commits)
    all.world.why = { commits: 'slow' }
    list.more(list.held()?.next)
    await settled()
    expect(list.failed()).toBe(true)
    expect(list.held()?.commits).toHaveLength(TREE_PAGES.commits)
    all.world.why = {}
    list.more(list.held()?.next)
    await settled()
    expect(list.failed()).toBe(false)
    expect(list.held()?.commits).toHaveLength(TREE_PAGES.commits + 4)
    // Read on past its first page, it stays as it is.
    list.fresh(NOW + LIST_MS * 2)
    expect(list.reading()).toBe(false)
    list.close()
    list.again()
    list.more(0)
    expect(list.held()).toBeNull()
  })

  it('keeps the last good first page beside a new why, and clears it on recovery', async () => {
    const all = page()
    const list = listReader(all.ctx as never, 'reviews', 'reviews', () => {})
    list.open(OWN)
    await settled()
    const rows = list.held()?.reviews
    const goodAt = list.goodAt()
    expect(rows.length).toBeGreaterThan(0)
    expect(goodAt).toBe(NOW)

    all.world.why = { reviews: 'gh is not signed in' }
    list.again()
    await settled()
    expect(list.held()?.reviews).toEqual(rows)
    expect(list.held()?.why).toBe('gh is not signed in')
    expect(list.goodAt()).toBe(goodAt)

    all.world.why = {}
    all.later(LIST_MS)
    list.again()
    await settled()
    expect(list.held()?.why).toBeNull()
    expect(list.goodAt()).toBe(NOW + LIST_MS)
  })

  it('never draw what was asked before something else was opened', async () => {
    const all = page()
    const list = listReader(all.ctx as never, 'commits', 'commits', () => {})
    list.open(TREE)
    list.open(OWN)
    await settled()
    expect(list.held()?.tree.task).toBe('')
    const text = pieceReader(all.ctx as never, () => {})
    text.open({ tree: TREE, kind: 'file', asked: { path: 'README.md' }, end: false })
    text.open({ tree: TREE, kind: 'file', asked: { path: 'package.json' }, end: false })
    await settled()
    expect(
      text
        .held()
        .pieces.map((one: { words: string }) => one.words)
        .join(''),
    ).toContain('atlas')
    text.close()
    text.more()
    text.earlier()
    text.follow()
    text.retry()
    text.again()
    expect(text.held().pieces).toEqual([])
  })

  it('start one again that changed while it was read, and never join two writings', async () => {
    const all = page()
    const text = pieceReader(all.ctx as never, () => {})
    text.open({ tree: TREE, kind: 'diff', asked: { path: 'pnpm-lock.yaml' }, end: false })
    await settled()
    expect(text.held().next).toBeGreaterThan(0)
    all.world.diffs['pnpm-lock.yaml'] = '@@ -1 +1 @@\n+short\n'
    text.more()
    await settled()
    expect(text.held()).toMatchObject({ moved: true, next: null })
    expect(text.held().pieces).toHaveLength(1)
  })

  it('read a log back from its end, with nothing twice and nothing left out', async () => {
    const all = page()
    const text = pieceReader(all.ctx as never, () => {})
    const asked = { check: 'tests', log: 'abc123-0011aabb.log' }
    text.open({ tree: TREE, kind: 'log', asked, end: true })
    await settled()
    expect(text.held().pieces[0].words.endsWith('8811 passed\n')).toBe(true)
    for (let n = 0; n < 10 && text.held().before !== null; n += 1) {
      text.earlier()
      await settled()
    }
    const whole = text.held().pieces.map((one: { words: string }) => one.words)
    expect(whole.length).toBeGreaterThan(1)
    expect(whole.join('')).toBe(LOG)
  })

  it('follow one that is being written, and say so where the machine did not answer', async () => {
    const all = page()
    all.world.going = 'g-1.log'
    const text = pieceReader(all.ctx as never, () => {})
    text.open({ tree: TREE, kind: 'log', asked: { check: 'tests', log: 'g-1.log' }, end: true })
    await settled()
    expect(text.held()).toMatchObject({ going: true, pieces: [] })
    all.world.logs['g-1.log'] = 'one\n'
    text.follow()
    await settled()
    all.world.logs['g-1.log'] = 'one\ntwo\n'
    text.follow()
    await settled()
    expect(text.held().pieces.map((one: { words: string }) => one.words)).toEqual([
      'one\n',
      'two\n',
    ])
    all.falls(true)
    text.follow()
    await settled()
    expect(text.held().failed).toBe(true)
    all.falls(false)
    all.world.going = null
    text.retry()
    await settled()
  })
})

describe('the changes screen', () => {
  it('draws its files, the first few open and the rest when they are pressed', async () => {
    const all = page()
    await all.at()
    expect(all.one('.mh h2')?.textContent).toBe('refund-emails')
    expect(all.one('.mh .sub')?.textContent).toBe(`${PROJECT}, refund-emails`)
    expect(all.one('.changes-said')?.textContent).toBe(
      '5 files changed since main, 3009 lines added, 2 removed',
    )
    const folds = () => all.all('.file-fold')
    expect(folds()).toHaveLength(4)
    expect(folds().map((one) => one.getAttribute('aria-expanded'))).toEqual([
      'true',
      'true',
      'false',
      'false',
    ])
    expect(all.all('.dl.is-add').length).toBe(9)
    expect(all.one('.dl.is-del code')?.textContent).toContain('await fetch(link.href)')
    // What it is comes with its sign, not by its colour alone.
    expect(all.one('.dl.is-add .dl-s')?.textContent).toBe('+')
    const asked = all.world.asked.filter((one) => one === 'diff').length
    expect(asked).toBe(2)
    click(folds()[2])
    await all.at()
    expect(all.world.asked.filter((one) => one === 'diff')).toHaveLength(3)
    const before = all.all('.dl.is-add').length
    all.press('Show more of it')
    await all.at()
    expect(all.all('.dl.is-add').length).toBeGreaterThan(before)
    click(folds()[2])
    await all.at()
    expect(all.all('.dl.is-add').length).toBe(9)
    all.press('Show 1 more files')
    await all.at()
    expect(folds()).toHaveLength(5)
    click(folds()[3])
    click(folds()[4])
    await all.at()
    expect(all.words()).toContain('Nothing in it changed that git shows as lines.')
    expect(all.words()).toContain('was docs/index.ts')
    expect(all.words()).toContain('It is not there.')
  })

  it('says a file changed since it was opened, and reads it again when that is pressed', async () => {
    const all = page()
    await all.at()
    all.world.files[0] = { ...all.world.files[0]!, added: 6 }
    all.world.diffs['src/links/check.ts'] = '@@ -1 +1 @@\n+another writing\n'
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.words()).toContain('It changed since you opened it.')
    expect(all.words()).not.toContain('another writing')
    all.press('Read it again')
    await all.at()
    expect(all.words()).toContain('another writing')
    expect(all.words()).not.toContain('It changed since you opened it.')
  })

  it('has its review’s one state and one press, which asks twice', async () => {
    const all = page()
    all.world.state = 'pass'
    all.world.checks = [CHECKS[1]!]
    await all.at()
    expect(all.one('.band.merge')?.textContent).toContain('Ready to merge')
    all.screens.press()
    await settled()
    expect(all.posts).toEqual([])
    expect(all.one('.band.merge .confirm')?.textContent).toContain('Merge #412?')
    all.screens.press()
    await settled()
    expect(all.posts).toHaveLength(1)
    const { path, body } = all.posts[0]!
    expect(path).toBe('/api/act/merge')
    expect(body).toMatchObject({ project: PROJECT, review: 412, confirm: true })
    expect(body.was).toMatch(/^m/)
  })

  it('is not ready where a check is red here: a plain press, said twice, and no key', async () => {
    const all = page()
    await all.at()
    const band = () => all.one('.band.merge')
    const press = () => band()?.querySelector('button')
    expect(band()?.textContent).toContain('Red here, green on GitHub')
    expect(band()?.textContent).not.toContain('eady to merge')
    expect(press()?.textContent).toBe('Merge with red checks')
    expect(press()?.className).not.toContain('main')
    for (let n = 0; n < 3; n += 1) all.screens.press()
    await settled()
    expect(press()?.textContent).toBe('Merge with red checks')
    expect(all.posts).toEqual([])
    click(press())
    expect(band()?.querySelector('.confirm')?.textContent).toContain('Merge #412 with red checks?')
    expect(press()?.textContent).toBe('Merge with red checks')
    expect(all.posts).toEqual([])
    click(press())
    await settled()
    expect(all.posts).toHaveLength(1)
    expect(all.posts[0]?.body).toMatchObject({ review: 412, confirm: true })
  })

  it('asks again where a check went red after the first press', async () => {
    const all = page()
    all.world.state = 'pass'
    all.world.checks = [CHECKS[1]!]
    await all.at()
    all.screens.press()
    expect(all.one('.band.merge .confirm')).not.toBeNull()
    all.world.state = 'fail'
    all.world.checks = [CHECKS[0]!]
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.one('.band.merge .confirm')).toBeNull()
    all.screens.press()
    all.screens.press()
    expect(all.posts).toEqual([])
  })

  it('has no press until the checks were asked for, and says where nobody could read them', async () => {
    const all = page()
    all.world.why = { checks: 'slow' }
    await all.at()
    expect(all.one('.band.merge')?.textContent).toContain('green on GitHub and not known here')
    const made = mergeBand({ ...all.ctx, paint: () => {} }, () => {})
    const review = await treeAsked(all.world, `/api/tree/review?project=${PROJECT}&number=412`)
    made.update({ tree: TREE, host: null, page: review.body, checks: null, read: false })
    const node = made.node as unknown as StillElement
    expect(node.textContent).toContain('Reading the checks here…')
    expect(node.querySelector('button')).toBeNull()
  })

  it('says the same on the review’s own screen, by the checks of the work it is out of', async () => {
    const all = page()
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    const band = () => all.one('.tree-reviews .band.merge')
    expect(band()?.textContent).toContain('Red here, green on GitHub')
    // Another branch's checks, the project's own, say nothing about it.
    all.world.reviews[0] = { ...all.world.reviews[0]!, task: '' }
    all.later(LIST_MS + 1)
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(band()?.textContent).toContain('green on GitHub and not run here')
  })

  it('never offers a merge where the setting, the review or the device says no', async () => {
    const off = page(false)
    await off.at()
    expect(off.one('.band.merge')?.textContent).toContain('Not ready to merge')
    expect(off.one('.band.merge')?.textContent).toContain('only you change it, in Settings')
    expect(off.one('.band.merge button')).toBeNull()
    off.screens.press()
    expect(off.posts).toEqual([])
    const red = page()
    red.world.review = { unmerged: 'Its checks are red.' }
    await red.at()
    expect(red.one('.band.merge')?.textContent).toContain('Its checks are red.')
    expect(red.one('.band.merge button')).toBeNull()
  })

  it('asks a merge again where the review moved while it was asked', async () => {
    const all = page()
    all.world.state = 'pass'
    all.world.checks = [CHECKS[1]!]
    await all.at()
    all.screens.press()
    all.world.review = { rev: 'm2.oa' }
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.one('.band.merge .confirm')).toBeNull()
    all.screens.press()
    expect(all.posts).toEqual([])
  })

  it('keeps a press’s own key while nobody knows what came of it', async () => {
    const all = page()
    all.world.state = 'pass'
    all.world.checks = [CHECKS[1]!]
    await all.at()
    all.answers({ status: 0, body: null })
    all.screens.press()
    all.screens.press()
    await all.at()
    all.screens.press()
    all.screens.press()
    await all.at()
    expect(all.posts).toHaveLength(2)
    expect(all.posts[0]!.body.key).toBe(all.posts[1]!.body.key)
  })

  it('says a shared checkout’s work is nobody’s alone', async () => {
    const all = page()
    all.world.shared = true
    await all.at()
    expect(all.words()).toContain('nobody’s alone')
    expect(all.all('.file-fold')).toEqual([])
  })

  it('says why there is nothing, and asks again', async () => {
    const all = page()
    all.world.why = { changes: 'slow' }
    await all.at()
    expect(all.words()).toContain('It took too long to read.')
    all.world.why = {}
    all.press('Try again')
    await all.at()
    expect(all.all('.file-fold')).toHaveLength(4)
    const down = page()
    down.falls(true)
    await down.at()
    expect(down.words()).toContain('The machine did not answer.')
  })

  it('draws nothing of one tree in another', async () => {
    const all = page()
    await all.at()
    await all.at(treePlace(HOME, OWN, 'changes'))
    expect(all.one('.mh h2')?.textContent).toBe(PROJECT)
    expect(all.one('.band.merge')).toBeNull()
    expect(all.one('.changes-said')?.textContent).toContain('not committed')
    all.screens.rest()
    all.screens.rest()
    await all.at({ ...HOME, view: 'projects' })
    all.screens.press()
  })
})

describe('what the automatic review raised', () => {
  const said = (all: ReturnType<typeof page>) => all.one('.findings-said')?.textContent ?? ''

  it('is beside the checks: the question, its agent’s answer, the verdict, and no press but its link', async () => {
    const all = page()
    await all.at()
    const rows = all.all('.tree-changes .finding')
    expect(rows).toHaveLength(3)
    expect(rows[0]?.textContent).toContain('Its agent has not answered.')
    expect(rows[1]?.textContent).toContain('Its agent says it is not real: The redirect case')
    expect(rows[2]?.textContent).toContain('it fixed it: It is read from the environment now.')
    expect(rows[2]?.textContent).toContain('it is real')
    expect(said(all)).toContain('It read 5 files')
    expect(all.one('.tree-changes .findings')?.textContent).not.toMatch(/0\.\d|%/)
    // Nothing answers or judges it here: the one press on a row copies its address.
    const presses = rows.flatMap((one) => [...one.querySelectorAll('button')])
    expect(presses.map((one) => one.textContent)).toEqual(['Copy link', 'Copy link', 'Copy link'])
    all.press('Show 1 more')
    await all.at()
    const last = all.all('.tree-changes .finding')[3]
    expect(last?.textContent).toContain('no longer raised')
    expect(last?.textContent).toContain('it was a false alarm')
  })

  it.each([
    ['nothing reads', { judge: 'none' }, 'Nothing on that machine reads changes', false],
    ['never read', { read: null }, 'It has not read this change.', false],
    [
      'part read',
      { part: '2 files were too big' },
      'only part of it: 2 files were too big.',
      false,
    ],
    ['could not look', { trouble: 'it did not answer' }, 'It could not look: it did not', false],
    [
      'newer work',
      { read: { at: '', commit: '', files: 1, moved: true } },
      'It has not read the newest work.',
      false,
    ],
    ['all of it', {}, 'It raised nothing.', true],
  ] as const)('%s is told apart from nothing found', async (_, judged, words, nothing) => {
    const all = page()
    all.world.findings = []
    all.world.judged = judged
    await all.at()
    expect(said(all).split(words)).toHaveLength(2)
    await all.at()
    expect(said(all).split(words)).toHaveLength(2)
    expect(said(all).includes('It raised nothing.')).toBe(nothing)
  })

  it('says why it could not be read, and has a whole project’s on a screen of its own', async () => {
    const all = page()
    all.world.why = { findings: 'slow' }
    await all.at()
    expect(said(all)).toContain('It took too long to read.')
    all.world.why = {}
    await all.at(treePlace(HOME, OWN, 'checks'))
    expect(all.all('.finding')).toHaveLength(3)
    expect(all.one('.finding')?.textContent).toContain(TASK)
  })

  it('draws an agent’s words as words', async () => {
    const all = page()
    all.world.findings = [
      { ...all.world.findings[0]!, account: { did: 'fixed', said: '<img src=x>', at: '' } },
    ]
    await all.at()
    expect(all.one('.finding img')).toBeNull()
    expect(all.one('.finding')?.textContent).toContain('<img src=x>')
  })
})

describe('the commits screen', () => {
  it('lists them in pages, and opens one with its files', async () => {
    const all = page()
    await all.at(treePlace(HOME, TREE, 'commits'))
    expect(all.all('.tree-commits .ck')).toHaveLength(TREE_PAGES.commits)
    expect(all.words()).toContain('Nobody says it is theirs')
    all.press('Show older ones')
    await all.at()
    expect(all.all('.tree-commits .ck')).toHaveLength(TREE_PAGES.commits + 4)
    const href = all.one('.tree-commits .ck a')?.getAttribute('href') ?? ''
    await all.at(placeOf(href.slice('/'.length)))
    expect(all.one('.commit h3')?.textContent).toMatch(/^A redirect is an answer/)
    expect(all.all('.file-fold')).toHaveLength(2)
    expect(all.all('.dl.is-add')).toHaveLength(9)
    await all.at(treePlace(HOME, TREE, 'commits', 'f'.repeat(40)))
    expect(all.words()).toContain('It is not there.')
  })
})

describe('the checks screen', () => {
  const at = (place = treePlace(HOME, TREE, 'checks')) => place

  it('draws each with its answer, what failed, its command and its log', async () => {
    const all = page()
    await all.at(at())
    expect(all.one('.stand b')?.textContent).toBe('Red')
    const rows = all.all('.check')
    expect(rows).toHaveLength(4)
    expect(rows[0]?.textContent).toContain('Failing: test/links/check.test.ts, and 2 more')
    expect(rows[0]?.textContent).toContain('took 4 min 12 s')
    expect(rows[3]?.textContent).toContain('Does not run here: it needs Windows')
    expect(all.words()).toContain('Read from .githooks/pre-commit')
    const links = all.all('.check > a').map((one) => one.getAttribute('href'))
    expect(links).toHaveLength(1)
  })

  it('runs them about the tree as it was drawn, and says what came of it', async () => {
    const all = page()
    await all.at(at())
    all.press('Run the checks')
    await all.at()
    expect(all.posts).toHaveLength(1)
    expect(all.posts[0]?.path).toBe('/api/act/check')
    expect(all.posts[0]?.body).toMatchObject({ project: PROJECT, task: TASK })
    expect(all.posts[0]?.body.was).toMatch(/^k/)
    expect(all.one('.run-checks .came')?.textContent).toContain('done.')
    all.world.over = { waiting: 'waiting for the machine: another suite runs' }
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.words()).toContain('Waiting for the machine: another suite runs.')
    const press = all.all('button').find((one) => one.textContent === 'Run the checks')
    expect(press?.disabled).toBe(true)
    all.world.over = { running: { since: '', by: 'you', done: 1, total: 3 }, trouble: 'no room' }
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.one('.stand b')?.textContent).toBe('Running now')
    expect(all.words()).toContain('It did not run: no room')
    expect(all.words()).toContain('They are running')
    all.screens.press()
  })

  it('overrules a red one with a reason, after asking twice', async () => {
    const all = page()
    await all.at(at())
    all.press('Overrule the red')
    await all.at()
    expect(all.words()).toContain('It stays red')
    const yes = () => all.all('button').find((one) => one.textContent.startsWith('Overrule it'))
    expect(yes()?.disabled).toBe(true)
    const input = all.one('.overrule textarea')!
    input.value = 'x'.repeat(REASON_MOST + 1)
    input.dispatchEvent(new StillEvent('input'))
    expect(all.words()).toContain('1 characters too long to send. Nothing is cut.')
    input.value = ' The link farm is down everywhere '
    input.dispatchEvent(new StillEvent('input'))
    click(yes())
    expect(all.posts).toEqual([])
    click(yes())
    await all.at()
    expect(all.posts[0]?.path).toBe('/api/act/overrule')
    expect(all.posts[0]?.body).toMatchObject({
      project: PROJECT,
      task: TASK,
      scope: 'next push',
      hours: 0,
      reason: 'The link farm is down everywhere',
    })
    expect(all.one('.overrule .came')?.textContent).toContain('done.')
    // It is still red, and says who overruled it.
    all.world.over = {
      overruled: { by: 'you', reason: 'down', at: '', scope: 'next push', until: '' },
    }
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.one('.stand b')?.textContent).toBe('Red')
    expect(all.words()).toContain(
      'You let the next push through anyway: down. The check is still red.',
    )
  })

  it('overrules a checkout only for some hours, and nothing that is not red', async () => {
    const all = page()
    await all.at(treePlace(HOME, OWN, 'checks'))
    all.press('Overrule the red')
    all.press('For 4 hours')
    const input = all.one('.overrule textarea')!
    input.value = 'why'
    input.dispatchEvent(new StillEvent('input'))
    all.answers({ status: 409, body: { refused: 'moved', said: 'moved' } })
    all.press('Overrule it')
    all.press('Overrule it')
    await all.at()
    expect(all.posts[0]?.body).toMatchObject({ scope: 'this project', hours: 4, task: '' })
    // Refused, and what was written is still there.
    expect(input.value).toBe('why')
    all.press('Leave it')
    all.world.state = 'unknown'
    all.later(LIST_MS + 1)
    await all.at()
    expect(all.one('.overrule')).toBeNull()
  })

  it('reads a whole log, from its end back to its start', async () => {
    const all = page()
    await all.at(at())
    const href = all.one('.check > a')?.getAttribute('href') ?? ''
    await all.at(placeOf(href.slice('/'.length)))
    expect(all.one('.log h3')?.textContent).toBe('tests')
    expect(all.one('.text-body')?.textContent).toContain('8811 passed')
    for (
      let n = 0;
      n < 10 && all.all('button').some((one) => one.textContent === 'Show what came before');
      n += 1
    ) {
      all.press('Show what came before')
      await all.at()
    }
    expect(all.one('.text-body')?.textContent).toBe(LOG)
    await all.at(at())
    expect(all.one('.log')).toBeNull()
  })

  it('says only an end was kept, and that it ran again since', async () => {
    const all = page()
    await all.at(treePlace(HOME, TREE, 'checks', 'tests old-1.log'))
    expect(all.words()).toContain('Only its end was kept.')
    expect(all.words()).toContain('An earlier run of it.')
    expect(all.one('.log')?.textContent).toContain('It ran again: read the new log')
    await all.at(treePlace(HOME, TREE, 'checks', 'nobody'))
    expect(all.one('.log h3')?.textContent).toBe('nobody')
  })

  it('follows a log while its check runs', async () => {
    const all = page()
    all.world.going = 'g-1.log'
    all.world.logs['g-1.log'] = 'one\n'
    all.world.checks[0] = { ...all.world.checks[0]!, state: 'running', log: 'g-1.log' }
    await all.at(treePlace(HOME, TREE, 'checks', 'tests g-1.log'))
    expect(all.one('.text-body')?.textContent).toBe('one\n')
    all.world.logs['g-1.log'] = 'one\ntwo\n'
    all.later(5_000)
    await all.at()
    expect(all.one('.text-body')?.textContent).toBe('one\ntwo\n')
  })
})

describe('the reviews screen', () => {
  it('lists them, and opens one with its conversations in pages', async () => {
    const all = page()
    await all.at(treePlace(HOME, OWN, 'reviews'))
    expect(all.all('.tree-reviews .ck')).toHaveLength(2)
    expect(all.words()).toContain('It waits for you.')
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(all.one('.review h3')?.textContent).toBe(
      '#412 A redirect is an answer, not a broken link',
    )
    expect(all.one('.review-out')?.getAttribute('href')).toContain('github.com')
    expect(all.all('.thread')).toHaveLength(TREE_PAGES.threads)
    expect(all.words()).toContain('3 of 23 not resolved')
    expect(all.words()).toContain('review-robot (a robot)')
    expect(all.words()).toContain('About all of it')
    expect(all.words()).toContain('ci / tests')
    expect(all.all('.dl.is-add')).toHaveLength(9)
    all.press('Show 3 more')
    await all.at()
    expect(all.all('.thread')).toHaveLength(TREE_PAGES.threads + 3)
    all.world.state = 'pass'
    all.world.checks = [CHECKS[1]!]
    all.later(LIST_MS + 1)
    await all.at()
    all.screens.press()
    all.screens.press()
    await settled()
    expect(all.posts[0]?.body).toMatchObject({ review: 412 })
    await all.at(treePlace(HOME, OWN, 'reviews', '415'))
    expect(all.one('.band.merge')?.textContent).toContain('Its checks are red.')
  })

  it('has what was said on all of it, and says when older ones are left out', async () => {
    const all = page()
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    const said = () => all.all('.remark').map((one) => one.textContent)
    expect(said()).toHaveLength(3)
    expect(said()[0]).toContain('review-robot (a robot)')
    expect(said()[1]).toContain('Somebody with no account now')
    expect(said()[2]).toContain('sam')
    expect(said()[2]).toMatch(/\d\d:\d\d/)
    expect(all.words()).toContain('Only the newest 3 are here. The older ones are at github.com.')
    expect(all.all('.remark button')).toEqual([])
    const none = page()
    none.world.review = { remarks: [], older: false }
    await none.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(none.words()).toContain('Nobody has written on all of it.')
    expect(none.words()).not.toContain('Only the newest')
    const unread = page()
    unread.world.review = { remarks: null, older: false }
    await unread.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(unread.words()).toContain('Nobody could look for these, so there may be some.')
  })

  it('draws a comment on all of it as words, never as markup that runs', async () => {
    const all = page()
    const body = '<img src=x onerror=alert(1)><script>alert(2)</script> [x](javascript:a)'
    all.world.review = { remarks: [{ id: 'x', by: '<b>', bot: false, at: '', body }], older: false }
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    const one = all.one('.remark')
    for (const tag of ['img', 'script', 'b']) expect(one?.querySelector(tag)).toBeNull()
    expect(one?.querySelector('a')?.getAttribute('href') ?? '').not.toContain('javascript')
    expect(one?.textContent).toContain('<img src=x')
  })

  it('never draws somebody’s words as markup', async () => {
    const all = page()
    all.world.review = {
      threads: [
        {
          id: 'x',
          rev: 'c1.x',
          path: '',
          line: null,
          resolved: false,
          outdated: false,
          comments: [
            {
              by: '<b>',
              bot: false,
              at: '',
              body: '<img src=x onerror=alert(1)> [x](javascript:a)',
            },
          ],
        },
      ],
    }
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    const thread = all.one('.thread')
    expect(thread?.querySelector('img')).toBeNull()
    expect(thread?.querySelector('a')?.getAttribute('href') ?? '').not.toContain('javascript')
    expect(thread?.textContent).toContain('<img src=x')
  })

  it('keeps the last good reviews marked as of through failures, and clears it on recovery', async () => {
    const all = page()
    const place = treePlace(HOME, OWN, 'reviews')
    await all.at(place)
    expect(all.words()).toContain('#412')

    all.later(2 * 60_000)
    all.world.why = { reviews: 'gh is not signed in' }
    await all.at()
    expect(all.words()).toContain('#412')
    expect(all.words()).toContain('As of 2 min ago: Gh is not signed in.')

    all.world.why = {}
    all.later(LIST_MS)
    await all.at()
    expect(all.words()).toContain('#412')
    expect(all.words()).not.toContain('As of')

    all.falls(true)
    all.later(2 * 60_000)
    await all.at()
    expect(all.words()).toContain('#412')
    expect(all.words()).toContain('As of 2 min ago: The machine did not answer.')
  })

  it('says none are open, what the forge said, and what nobody knows', async () => {
    const all = page()
    all.world.reviews = []
    await all.at(treePlace(HOME, OWN, 'reviews'))
    expect(all.words()).toContain('No pull request is open.')
    await all.at(treePlace(HOME, OWN, 'reviews', '9'))
    expect(all.words()).toContain('There is no such pull request.')
    const other = page()
    other.world.why = { reviews: 'gh is not signed in' }
    await other.at(treePlace(HOME, OWN, 'reviews'))
    expect(other.words()).toContain('Gh is not signed in.')
    expect(other.words()).not.toContain('As of')
    other.world.review = { verdicts: [], checks: [], threads: [], all: 0, files: [] }
    await other.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(other.words()).toContain('None have run on it, so Tade does not know.')
    expect(other.words()).toContain('Nobody has said yes or no yet.')
    const down = page()
    down.falls(true)
    await down.at(treePlace(HOME, OWN, 'reviews'))
    expect(down.words()).toContain('The machine did not answer.')
    expect(down.words()).not.toContain('As of')
    await down.at(treePlace(HOME, OWN, 'reviews', '412'))
    down.falls(false)
    down.press('Try again')
    await down.at()
    expect(down.all('.thread').length).toBeGreaterThan(0)
  })
})

describe('the files screen', () => {
  it('opens folders and files, each with the way back up', async () => {
    const all = page()
    await all.at(treePlace(HOME, OWN, 'files'))
    const names = () => all.all('.entry').map((one) => one.textContent)
    expect(names()).toEqual(['README.md', 'package.json', 'src/', 'empty'])
    all.press('Show 1 more')
    await all.at()
    expect(all.words()).toContain('a link, not followed')
    await all.at(treePlace(HOME, OWN, 'files', 'src/'))
    expect(names()).toEqual(['links/', 'index.ts'])
    await all.at(treePlace(HOME, OWN, 'files', 'src/links/check.ts'))
    expect(all.all('.crumbs a').map((one) => one.textContent)).toEqual([
      PROJECT,
      'src',
      'links',
      'check.ts',
    ])
    const first = all.one('.text-body')?.textContent.length ?? 0
    all.press('Show more of it')
    await all.at()
    expect(all.one('.text-body')?.textContent.length).toBeGreaterThan(first)
    all.press('Read it again')
    await all.at()
    expect(all.one('.text-body')?.textContent.length).toBe(first)
    await all.at(treePlace(HOME, OWN, 'files', 'empty'))
    expect(all.words()).toContain('It is empty.')
    await all.at(treePlace(HOME, OWN, 'files', 'nowhere/'))
    expect(all.words()).toContain('It is not there.')
    all.screens.move(1)
  })
})

describe('a line told to its agent', () => {
  const picks = (all: ReturnType<typeof page>) => all.all('.dl[role="option"]')
  const dialog = (all: ReturnType<typeof page>) => {
    const node = all.screens.node.querySelector('dialog.wline')
    if (node === null) throw new Error('no dialog')
    return node
  }
  /** A press as a browser brings it to the list: this document does not bubble. */
  function at(node: StillElement | null | undefined, type: string, key = '') {
    const event = Object.assign(new StillEvent(type), { key, target: node ?? null })
    node?.closest('.diff, .text-body')?.dispatchEvent(event)
    return event
  }
  const tap = (node: StillElement | null | undefined) => at(node, 'click')
  function say(all: ReturnType<typeof page>, words: string) {
    const input: any = dialog(all).querySelector('textarea')
    input.value = words
    input.dispatchEvent(new StillEvent('input'))
    dialog(all).querySelector('form')?.dispatchEvent(new StillEvent('submit'))
  }

  it('is its file, its line and what was said of it', () => {
    const of = { path: 'src/a.ts', line: 12 }
    expect(lineSaid(of, ' Why this? ')).toBe('src/a.ts:12: Why this?')
    expect(lineSaid({ ...of, removed: true }, 'Keep it')).toBe('src/a.ts:12 (removed): Keep it')
    expect(lineSaid({ ...of, sha: 'c'.repeat(40) }, 'x')).toBe('src/a.ts:12 in ccccccc: x')
    // A name never makes a line of its own in the message.
    expect(lineSaid({ path: 'a\nb.ts', line: 1 }, 'x')).toBe('a b.ts:1: x')
  })

  it('of a change opens a place to write, and goes in the box with nothing sent', async () => {
    const all = page()
    await all.at()
    const line = picks(all).find((one) => one.textContent.includes('AbortSignal'))
    const number = line?.querySelector('.dl-n')?.textContent
    expect(dialog(all).open).toBe(false)
    tap(line?.querySelector('code'))
    expect(dialog(all).open).toBe(true)
    expect(dialog(all).querySelector('.wline-line')?.textContent).toContain('AbortSignal')
    say(all, 'What stops it?')
    expect(dialog(all).open).toBe(false)
    const path = all.all('.file-fold code')[0]?.textContent
    expect(all.told).toEqual([{ key: keyOf(TASK), words: `${path}:${number}: What stops it?` }])
    expect(all.posts).toEqual([])
  })

  it('that was removed says so, and the other rows of a change are no press', async () => {
    const all = page()
    await all.at()
    tap(all.one('.dl.is-at'))
    expect(dialog(all).open).toBe(false)
    const gone = all.one('.dl.is-del')
    tap(gone)
    say(all, 'Keep this')
    const number = gone?.querySelector('.dl-n')?.textContent
    expect(all.told[0]?.words).toMatch(new RegExp(`:${number} \\(removed\\): Keep this$`))
  })

  it('of a commit says which', async () => {
    const all = page()
    await all.at(treePlace(HOME, TREE, 'commits', '1'.padStart(40, 'c')))
    tap(picks(all)[0])
    say(all, 'Why here?')
    expect(all.told[0]?.words).toMatch(/:\d+( \(removed\))? in ccccccc: Why here\?$/)
  })

  it('of a file is numbered from its start, over every piece of it', async () => {
    const all = page()
    const path = 'src/links/check.ts'
    await all.at(treePlace(HOME, TREE, 'files', path))
    const first = picks(all).length
    all.press('Show more of it')
    await all.at()
    const lines = picks(all)
    expect(lines.length).toBeGreaterThan(first)
    // Gone over when lines are drawn, and not each time the page is.
    const body: any = all.one('.text-body')
    let looked = 0
    const walk = body.querySelectorAll.bind(body)
    body.querySelectorAll = (selector: string) => {
      looked += 1
      return walk(selector)
    }
    await all.at()
    expect(looked).toBe(0)
    expect(lines.map((one) => one.querySelector('.dl-n')?.textContent)).toEqual(
      lines.map((_, at) => `${at + 1}`),
    )
    tap(lines[first])
    say(all, '')
    expect(all.told[0]?.words).toBe(`${path}:${first + 1}: `)
  })

  it('is reached with the keyboard, and the page’s own keys do not see it', async () => {
    const all = page()
    await all.at()
    const lines = picks(all)
    expect(lines.filter((one) => one.getAttribute('tabindex') === '0').length).toBeLessThan(
      lines.length,
    )
    const key = (node: StillElement | undefined, name: string) => at(node, 'keydown', name)
    key(lines[0], 'ArrowDown')
    expect(lines[0]?.getAttribute('tabindex')).toBe('-1')
    expect(lines[1]?.getAttribute('tabindex')).toBe('0')
    expect(key(lines[1], 'x').defaultPrevented).toBe(false)
    expect(dialog(all).open).toBe(false)
    expect(key(lines[1], 'Enter').defaultPrevented).toBe(true)
    expect(dialog(all).open).toBe(true)
  })

  it('is moved to the line beside it with what was written, for a thumb that missed', async () => {
    const all = page()
    await all.at()
    const lines = picks(all)
    const input: any = dialog(all).querySelector('textarea')
    const move = (words: string) =>
      click(
        dialog(all)
          .querySelectorAll('button')
          .find((one) => one.textContent === words),
      )
    tap(lines[0])
    input.value = 'Why?'
    input.dispatchEvent(new StillEvent('input'))
    move('Line above')
    expect(dialog(all).querySelector('.wline-line')?.textContent).toBe(
      lines[0]?.querySelector('code')?.textContent,
    )
    move('Line below')
    move('Line below')
    expect(input.value).toBe('Why?')
    expect(lines[2]?.getAttribute('tabindex')).toBe('0')
    dialog(all).querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    const number = lines[2]?.querySelector('.dl-n')?.textContent
    expect(all.told[0]?.words).toMatch(new RegExp(`:${number}( \\(removed\\))?: Why\\?$`))
    // Left at no line it passed over.
    for (const one of lines.slice(0, 3)) {
      tap(one)
      expect(input.value).toBe('')
    }
  })

  it('keeps what was written where it was closed, for that line alone', async () => {
    const all = page()
    await all.at()
    const input: any = dialog(all).querySelector('textarea')
    const [one, two] = picks(all)
    tap(one)
    input.value = 'half'
    input.dispatchEvent(new StillEvent('input'))
    dialog(all).close()
    tap(two)
    expect(input.value).toBe('')
    dialog(all).close()
    tap(one)
    expect(input.value).toBe('half')
    // Another tree closes it, so it is never said to another agent.
    await all.at(treePlace(HOME, OWN, 'files'))
    expect(dialog(all).open).toBe(false)
    expect(all.told).toEqual([])
  })

  it('has what was written back when the page opens again, for that line and agent alone', async () => {
    const start = async () => {
      const all = page()
      await all.at()
      const input: any = dialog(all).querySelector('textarea')
      const lines = picks(all)
      const type = (words: string) => {
        input.value = words
        input.dispatchEvent(new StillEvent('input'))
      }
      const move = (words: string) =>
        click(
          dialog(all)
            .querySelectorAll('button')
            .find((one) => one.textContent === words),
        )
      return { all, input, lines, type, move }
    }
    const first = await start()
    tap(first.lines[0])
    first.type('why this')
    dialog(first.all).close()
    tap(first.lines[1])
    first.type('and this')
    const names = () => Object.keys(JSON.parse(stored.get('tade.next.unsent') ?? '').talks)
    expect(names()).toHaveLength(2)
    for (const name of names()) expect(name).toContain(`agent:${keyOf(TASK)}\u001fline\u001f`)
    const again = await start()
    tap(again.lines[2])
    expect(again.input.value).toBe('')
    tap(again.lines[0])
    expect(again.input.value).toBe('why this')
    // Moved onto a line with words of its own, neither is lost.
    again.move('Line below')
    expect(again.input.value).toBe('and this')
    again.move('Line above')
    expect(again.input.value).toBe('why this')
    // Another tab typed on.
    const other = JSON.parse(stored.get('tade.next.unsent') ?? '')
    other.talks[names()[0] ?? ''].draft.words = 'why this, now'
    stored.set('tade.next.unsent', JSON.stringify(other))
    for (const hear of heard.storage ?? []) hear({ key: 'tade.next.unsent' })
    expect(again.input.value).toBe('why this, now')
    // In its box, or cleared, it is kept no more. Nothing was sent by any of it.
    dialog(again.all).querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    expect(again.all.told[0]?.words).toContain(': why this, now')
    expect(names()).toHaveLength(1)
    tap(again.lines[1])
    again.type('')
    expect(stored.size).toBe(0)
    expect(again.all.posts).toEqual([])
  })

  it('says so in a browser that keeps nothing, and asks before the page closes', async () => {
    full = true
    const all = page()
    await all.at()
    const [one, two] = picks(all)
    const input: any = dialog(all).querySelector('textarea')
    const note = () =>
      dialog(all)
        .querySelectorAll('.quiet')
        .some((each) => !each.hidden && each.textContent.startsWith('This browser is not keeping'))
    const warns = () => {
      let asks = false
      for (const hear of heard.beforeunload ?? [])
        hear({
          preventDefault: () => {
            asks = true
          },
        })
      return asks
    }
    tap(one)
    expect([note(), warns()]).toEqual([false, false])
    input.value = 'only here'
    input.dispatchEvent(new StillEvent('input'))
    expect([note(), warns()]).toEqual([true, true])
    tap(two)
    expect(note()).toBe(false)
    tap(one)
    expect(input.value).toBe('only here')
    dialog(all).querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    expect(warns()).toBe(false)
  })

  it('is no press where words are picked out, nor where there is no agent to tell', async () => {
    const all = page()
    await all.at()
    Reflect.set(globalThis, 'getSelection', () => ({ isCollapsed: false }))
    tap(picks(all)[0])
    Reflect.deleteProperty(globalThis, 'getSelection')
    expect(dialog(all).open).toBe(false)
    const before = picks(all)
    expect(before.length).toBeGreaterThan(0)
    all.may(false)
    await all.at()
    expect(picks(all)).toHaveLength(0)
    tap(before[0])
    expect(dialog(all).open).toBe(false)
    all.may(true)
    await all.at(treePlace(HOME, OWN, 'files', 'src/links/check.ts'))
    expect(all.all('.dl').length).toBeGreaterThan(0)
    expect(picks(all)).toHaveLength(0)
  })
})

describe('a project’s own screen', () => {
  it('has every check, the press that runs them, and the way to each screen', async () => {
    const all = page()
    await all.at({ ...HOME, view: 'project', project: PROJECT })
    expect(all.words).toBeDefined()
    const links = all.all('.tree-links a').map((one) => one.textContent)
    expect(links).toEqual(['Changes', 'Commits', 'Reviews', 'Files', 'Terminals'])
    const part = all.all('.pf').find((one) => one.textContent.startsWith('Checks'))
    // What runs here is a row each; what does not is said with its reason, once.
    expect(part?.querySelectorAll('.ck')).toHaveLength(3)
    expect(part?.querySelector('.cks-off')?.textContent).toBe(
      'tests (windows) not run here: it needs Windows, and this machine is Linux.',
    )
    expect(part?.querySelector('.pf-s')?.textContent).toBe('tests')
    expect(shown(part?.querySelector('.pf-acts a'))).toBe('Logs')
    all.press('Run the checks')
    await settled()
    expect(all.posts[0]?.body).toMatchObject({ project: PROJECT, task: '' })
  })

  it('says a reason several checks share once, with all their names', async () => {
    const all = page()
    const off = all.world.checks.at(-1)!
    all.world.checks = [...all.world.checks, { ...off, id: 'mac', title: 'tests (mac)' }]
    await all.at({ ...HOME, view: 'project', project: PROJECT })
    const said = all.all('.cks-off p').map((one) => one.textContent)
    expect(said).toEqual([
      'tests (windows), tests (mac) not run here: it needs Windows, and this machine is Linux.',
    ])
  })

  it('keeps one press and a “⋯” in its head, and the rest in its menu', async () => {
    const all = page()
    const filtered: unknown[] = []
    all.ctx.filter = (to: unknown) => filtered.push(to)
    await all.at({ ...HOME, view: 'project', project: PROJECT })
    const presses = [...(all.one('.project-screen .mh .acts')?.children ?? [])]
    expect(shown(presses[0])).toBe('New agent')
    expect(presses[1]?.getAttribute('aria-label')).toBe('More about this project')
    expect(presses).toHaveLength(2)
    const menu: any = all.screens.node.querySelector('dialog.wmenu')
    expect(menu?.open).toBe(false)
    click(presses[1])
    expect(menu.open).toBe(true)
    expect(menu.querySelector('h2').textContent).toBe(PROJECT)
    const items = [...menu.querySelectorAll('.wmenu-item > *')]
    expect(items.map(shown)).toEqual([
      'Add to queue',
      'Pause queue',
      'Only this project',
      'Talk about it',
    ])
    expect(items[3].getAttribute('href')).toBe(pathOf({ ...HOME, view: 'tade' }))
    click(items[2])
    expect(menu.open).toBe(false)
    expect(filtered).toEqual([{ projects: [PROJECT] }])
  })

  it('says it is not known where nothing could be read', async () => {
    const all = page()
    all.falls(true)
    await all.at({ ...HOME, view: 'project', project: PROJECT })
    const part = all.all('.pf').find((one) => one.textContent.startsWith('Checks'))
    expect(part?.textContent).toContain('The machine did not answer.')
  })
})

describe('reviews in the list', () => {
  it('are those that wait for the person and are no task’s', async () => {
    const all = page()
    const rows = reviewRows(all.ctx)
    rows.due(NOW)
    rows.due(NOW)
    await settled()
    const listed = rows.rows(everyRow(all.store))
    expect(listed).toHaveLength(1)
    expect(listed[0]).toMatchObject({
      kind: 'review',
      group: 'review',
      project: PROJECT,
      name: `#415 ${REVIEWS[1]?.title}`,
      what: 'Review it: Open by sam, checks red, not approved yet',
    })
    expect(pathOf({ ...HOME, ...listed[0]?.tree })).toBe(`/?v=reviews&j=${PROJECT}&at=415`)
    // Its row in a list goes to its own screen, and a task's still to the task.
    const tasks = everyRow(all.store)
    // Opened, so that its files are read.
    await all.at({ ...HOME, view: 'project', project: PROJECT })
    all.screens.update({
      store: all.store,
      rows: [...tasks, ...listed],
      place: { ...HOME, view: 'project', project: PROJECT },
      now: NOW,
      alone: false,
    })
    const hrefs = all.all('a.row').map((one) => one.getAttribute('href') ?? '')
    expect(hrefs.filter((one) => one.includes('v=reviews'))).toHaveLength(1)
    expect(hrefs.find((one) => one.includes('v=reviews'))).toContain(`j=${PROJECT}&at=415`)
    // A task is in the plan over it, not in the list as well.
    expect(hrefs.some((one) => one.includes(`t=${TASK}`))).toBe(false)
    // One that is a task's here is that task's row.
    all.world.reviews[1] = { ...all.world.reviews[1]!, task: TASK }
    rows.due(NOW + REVIEWS_MS)
    await settled()
    expect(rows.rows(everyRow(all.store))).toEqual([])
    const asked = all.world.asked.length
    all.falls(true)
    rows.due(NOW + REVIEWS_MS * 2)
    await settled()
    expect(all.world.asked).toHaveLength(asked)
  })
})

it('has the one commit every check speaks for', () => {
  expect(HEAD).toMatch(/^[0-9a-f]{40}$/)
})

describe('writing on a review', () => {
  const dialog = (all: ReturnType<typeof page>): any => all.screens.node.querySelector('dialog.say')
  const input = (all: ReturnType<typeof page>) => dialog(all).querySelector('textarea')
  const button = (all: ReturnType<typeof page>, words: string): any =>
    [...dialog(all).querySelectorAll('button')].find(
      (one: any) => one.closest('[hidden]') === null && one.textContent.startsWith(words),
    )
  const seen = (all: ReturnType<typeof page>) => shown(dialog(all))
  async function opened(words = 'Comment', passkey?: object) {
    const all = page()
    if (passkey !== undefined)
      all.ctx.session = () => ({ device: 'dev_7f3a9c21', clear: false, passkey })
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    all.press(words)
    // The module is read when it is first needed.
    await expect.poll(() => dialog(all)?.open).toBe(true)
    return all
  }
  function type(all: ReturnType<typeof page>, words: string) {
    input(all).value = words
    input(all).dispatchEvent(new StillEvent('input'))
  }
  async function check(all: ReturnType<typeof page>, words = 'Exactly <b>this</b> ') {
    type(all, words)
    dialog(all).querySelector('form').dispatchEvent(new StillEvent('submit'))
    await settled()
  }

  it('shows the review, the conversation, the words and the account, with nothing sent', async () => {
    const all = await opened('Reply')
    expect(input(all).value).toBe('')
    await check(all)
    expect(all.posts).toEqual([])
    const said = seen(all)
    expect(said).toContain('#412 A redirect is an answer, not a broken link')
    expect(said).toContain('acme/x on github.com')
    expect(said).toContain('src/links/check.ts, line 14')
    // Everything said there, as words and nothing else.
    expect(said).toContain('Why is **429** not broken?')
    expect(said).toContain('review-robot (a robot)')
    expect(dialog(all).querySelector('.say-words').textContent).toBe('Exactly <b>this</b> ')
    expect(dialog(all).querySelector('b')).toBeNull()
    click(button(all, 'Post it as mona'))
    await settled()
    expect(all.posts).toHaveLength(1)
    expect(all.posts[0]?.path).toBe('/api/act/comment')
    expect(all.posts[0]?.body).toEqual({
      project: PROJECT,
      was: 'c1.t0',
      key: expect.any(String),
      rev: 7,
      review: 412,
      thread: 't0',
      as: 'mona',
      words: 'Exactly <b>this</b> ',
    })
    // Posted: the box is empty, and there is nothing left to press twice.
    expect(seen(all)).toContain('done.')
    expect(input(all).value).toBe('')
    expect(button(all, 'Post it')).toBeUndefined()
    expect(button(all, 'Check it').disabled).toBe(true)
  })

  it('is about all of it from the head of the conversations', async () => {
    const all = await opened()
    await check(all)
    expect(seen(all)).toContain('A new one, about all of it')
    click(button(all, 'Post it as mona'))
    await settled()
    expect(all.posts[0]?.body).toMatchObject({ thread: '', was: 'c1' })
  })

  it('never draws somebody’s words as markup, nor what it shows back', async () => {
    const all = page()
    all.world.review = {
      threads: [
        {
          id: 'x',
          rev: 'c1.x',
          path: '',
          line: null,
          resolved: false,
          outdated: false,
          comments: [{ by: '<i>', bot: false, at: '', body: '<img src=x onerror=alert(1)>' }],
        },
      ],
      all: 1,
    }
    await all.at(treePlace(HOME, OWN, 'reviews', '412'))
    all.press('Reply')
    await expect.poll(() => dialog(all)?.open).toBe(true)
    await check(all, '<script>alert(1)</script>')
    for (const tag of ['img', 'script', 'i']) expect(dialog(all).querySelector(tag)).toBeNull()
    expect(seen(all)).toContain('<img src=x onerror=alert(1)>')
  })

  it('is seen there once it was posted', async () => {
    const all = await opened()
    await check(all, 'Mine, just now')
    const mine = { id: 'r9', by: 'mona', bot: false, at: '', body: 'Mine, just now' }
    all.world.remarks = [...(all.world.remarks ?? []), mine]
    click(button(all, 'Post it as mona'))
    await settled()
    await all.at()
    expect(all.all('.remark').at(-1)?.textContent).toContain('Mine, just now')
    expect(all.posts).toHaveLength(1)
  })

  it('takes no press of a script, and one press once', async () => {
    const all = await opened()
    await check(all)
    const post = button(all, 'Post it as mona')
    post.dispatchEvent(Object.assign(new StillEvent('click'), { isTrusted: false }))
    await settled()
    expect(all.posts).toEqual([])
    click(post)
    click(post)
    await settled()
    expect(all.posts).toHaveLength(1)
  })

  it('does not go on with what is not sent as it is', async () => {
    const all = await opened()
    for (const [words, why] of [
      ['  ', 'nothing to send'],
      [`${'x'.repeat(BOUNDS.comment)}yz`, '2 characters too long'],
      ['a\u0000b', 'cannot be sent'],
    ] as const) {
      await check(all, words)
      expect(button(all, 'Check it').disabled).toBe(true)
      expect(unsentWhy(words)).toContain(why)
    }
    expect(COMMENT_MOST).toBe(BOUNDS.comment)
    await check(all, 'safe‮txt')
    expect(seen(all)).toContain('It holds 1 character that cannot be seen.')
  })

  it('keeps the words where it was refused, and shows it all again before another press', async () => {
    const all = await opened()
    await check(all, 'Mine')
    const said = { status: 409, body: { error: 'gone' } }
    all.answers(said)
    click(button(all, 'Post it as mona'))
    await settled()
    expect(seen(all)).toContain('It was not posted. It said no')
    expect(input(all).value).toBe('Mine')
    expect(button(all, 'Post it')).toBeUndefined()
    // The review moved on: the next press sends what is shown then, by a key of its own.
    all.world.review = {
      saying: { as: 'lee', where: 'acme/x on github.com', rev: 'c2', why: '' },
    }
    await check(all, 'Mine')
    all.answers({ status: 200, body: { did: false, said: 'the conversation is locked' } })
    click(button(all, 'Post it as lee'))
    await settled()
    expect(all.posts[1]?.body).toMatchObject({ was: 'c2', as: 'lee', words: 'Mine' })
    expect(all.posts[1]?.body.key).not.toBe(all.posts[0]?.body.key)
    expect(seen(all)).toContain('It was not posted. the conversation is locked')
  })

  it('never offers to send again what may be there already', async () => {
    for (const answer of [
      { status: 0, body: null },
      { status: 502, body: null },
      { status: 500, body: { error: 'broke' } },
      { status: 409, body: { error: 'unsure' } },
      { status: 200, body: {} },
    ]) {
      const all = await opened()
      await check(all, 'Mine')
      all.answers(answer)
      click(button(all, 'Post it as mona'))
      await settled()
      expect(all.posts).toHaveLength(1)
      const words = () => seen(all)
      expect(words()).toContain('does not know whether it was posted')
      expect(button(all, 'Post it')).toBeUndefined()
      expect(button(all, 'Change it')).toBeUndefined()
      expect(dialog(all).querySelector('a').getAttribute('href')).toContain('github.com')
      // Closed and opened again, it is still not known.
      dialog(all).close()
      all.press('Comment')
      await expect.poll(() => dialog(all).open).toBe(true)
      expect(words()).toContain('does not know whether it was posted')
      expect(button(all, 'Post it')).toBeUndefined()
      // Only a person who looked gets the words back, and only to check them again.
      click(button(all, 'I looked and it is not there'))
      expect(input(all).value).toBe('Mine')
      expect(button(all, 'Post it')).toBeUndefined()
      expect(all.posts).toHaveLength(1)
    }
  })

  it('tells what was written from what was not by the machine’s own words alone', () => {
    const of = (status: number, body: unknown) => cameOf({ status, body })
    expect(of(200, { did: true })).toBe('posted')
    for (const error of ['gone', 'locked', 'unproven', 'out_of_scope', 'no_such', 'reused'])
      expect(of(409, { error }), error).toBe('no')
    for (const error of ['unsure', 'broke', 'constructor', 'odd'])
      expect(of(409, { error }), error).toBe('unknown')
  })

  // Two doors (d55eab214): the passkey is the remote door's login, never a press's,
  // so a session that reached the Desk posts its words as they are, with or without one.
  it('asks no passkey of a press, whatever the session’s passkey says', async () => {
    for (const passkey of [
      { asks: true, made: false },
      { asks: true, made: true },
    ]) {
      const all = await opened('Comment', passkey)
      await check(all, 'Mine')
      expect(all.posts).toEqual([])
      expect(seen(all)).not.toContain('passkey')
      click(button(all, 'Post it as mona'))
      await settled()
      expect(all.posts).toHaveLength(1)
      expect(all.posts[0]?.path).toBe('/api/act/comment')
      expect(all.posts[0]?.body).toMatchObject({
        words: 'Mine',
        as: 'mona',
        review: 412,
        thread: '',
      })
      expect(COMMENT.read(all.posts[0]?.body).ok).toBe(true)
    }
  })

  it('is not offered where it cannot be done, and says why', async () => {
    const none = (all: ReturnType<typeof page>) =>
      all.all('button').filter((one) => ['Comment', 'Reply'].includes(one.textContent))
    const signed = page()
    signed.world.review = {
      saying: { as: '', where: '', rev: '', why: 'gh is not signed in' },
    }
    await signed.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(none(signed)).toEqual([])
    expect(signed.words()).toContain('You cannot comment here: gh is not signed in')
    const reads = page()
    reads.may(false)
    await reads.at(treePlace(HOME, OWN, 'reviews', '412'))
    expect(none(reads)).toEqual([])
  })

  it('goes no further where the review cannot be read again', async () => {
    const all = await opened()
    all.falls(true)
    await check(all, 'Mine')
    expect(seen(all)).toContain('The machine did not answer.')
    expect(input(all).value).toBe('Mine')
    expect(button(all, 'Post it')).toBeUndefined()
    all.falls(false)
    const reply = await opened('Reply')
    reply.world.review = { threads: [], all: 0 }
    await check(reply, 'Mine')
    expect(seen(reply)).toContain('That conversation is gone.')
  })
})

describe('a file edited in the page', () => {
  const editor = (all: ReturnType<typeof page>) => {
    const node = all.screens.node.querySelector('dialog.wedit')
    if (node === null) throw new Error('no editor')
    return node
  }
  const box = (all: ReturnType<typeof page>): any => editor(all).querySelector('textarea')
  const type = (all: ReturnType<typeof page>, words: string) => {
    box(all).value = words
    box(all).dispatchEvent(new StillEvent('input'))
  }
  const pressIn = (all: ReturnType<typeof page>, words: string) => {
    const found = editor(all)
      .querySelectorAll('button')
      .find((one) => !one.hidden && one.textContent.startsWith(words))
    if (found === undefined) throw new Error(`no press in the editor says ${words}`)
    click(found)
  }
  /** Opened from its file, and read. */
  async function opened(
    path = 'src/index.ts',
    set: (all: ReturnType<typeof page>) => void = () => {},
  ) {
    const all = page()
    set(all)
    await all.at(treePlace(HOME, TREE, 'files', path))
    all.press('Edit')
    await vi.waitFor(() => {
      if (!editor(all).open) throw new Error('not open yet')
    })
    await settled()
    await all.at()
    return all
  }

  it('has the machine’s own bound on what is opened, and says why words are not saved', () => {
    expect(PAGE_SOURCE_MOST).toBe(SOURCE_MOST)
    const one = { blob: 'b'.repeat(40), text: 'a\n', words: 'a\n' }
    expect(unsavedWhy({ ...one, blob: '' })).toBe('It has not been read.')
    expect(unsavedWhy(one)).toBe('Nothing in it changed.')
    expect(unsavedWhy({ ...one, words: 'b\n' })).toBe('')
    expect(unsavedWhy({ ...one, words: 'é'.repeat(SOURCE_MOST / 2 + 1) })).toMatch(
      /^2 bytes too long/,
    )
    expect(unsavedWhy({ ...one, words: 'a\0' })).toContain('no text file has')
    // What it sends is a body the verb takes, about the tree it was opened in.
    const at = { tree: { project: PROJECT, of: TASK }, path: 'src/a.ts' }
    const body = saveBody(at, { ...one, words: 'b\n' }, 'savekey1234567', 3)
    expect(body).toEqual({
      project: PROJECT,
      task: TASK,
      path: 'src/a.ts',
      text: 'b\n',
      was: one.blob,
      key: 'savekey1234567',
      rev: 3,
    })
    expect(SAVE.read(body).ok).toBe(true)
  })

  it('opens all of a file, saves it as the screen read it, and reads it again', async () => {
    const path = 'src/index.ts'
    const all = await opened(path)
    const was = all.world.texts[path] ?? ''
    expect(box(all).value).toBe(was)
    expect(all.posts).toEqual([])
    // Saved at the machine, as a window would.
    const ask = all.ctx.ask as (method: string, at: string, body?: any) => Promise<unknown>
    all.ctx.ask = async (method: string, at: string, body?: any) => {
      if (method === 'POST') all.world.texts[path] = body.text
      return ask(method, at, body)
    }
    type(all, `${was}export const more = 1\n`)
    pressIn(all, 'Save')
    await settled()
    await all.at()
    expect(all.posts).toHaveLength(1)
    expect(all.posts[0]?.path).toBe('/api/act/save')
    expect(all.posts[0]?.body).toMatchObject({
      project: PROJECT,
      task: TASK,
      path,
      text: `${was}export const more = 1\n`,
      was: blobOf(Buffer.from(was)),
    })
    expect(SAVE.read(all.posts[0]?.body).ok).toBe(true)
    expect(editor(all).textContent).toContain('done.')
    // Read again, it is what was saved, and nothing is left to save.
    expect(box(all).value).toBe(`${was}export const more = 1\n`)
    pressIn(all, 'Save')
    await settled()
    expect(all.posts).toHaveLength(1)
  })

  it('keeps what was written where the file changed under it, and says so', async () => {
    const path = 'src/index.ts'
    const all = await opened(path)
    all.world.texts[path] = 'written by its agent\n'
    type(all, 'mine\n')
    all.answers({ status: 409, body: { error: 'stale', rev: 'x' } })
    pressIn(all, 'Save')
    await settled()
    await all.at()
    expect(box(all).value).toBe('mine\n')
    expect(editor(all).textContent).toContain('It changed at the machine since you opened it')
    // Reading it again throws away what was written, so it asks first.
    pressIn(all, 'Read it again')
    expect(box(all).value).toBe('mine\n')
    expect(editor(all).querySelector('.confirm')?.textContent).toContain(
      'Throw away what you wrote here?',
    )
    click(editor(all).querySelector('.over.confirm .btn.main') as StillElement)
    await settled()
    await all.at()
    expect(box(all).value).toBe('written by its agent\n')
  })

  it('says why one is edited at the machine, and offers nothing to save', async () => {
    const all = await opened('.env', (one) => {
      one.world.texts['.env'] = 'KEY=sk-live-1234\n'
    })
    expect(editor(all).textContent).toContain('It holds what looks like a key')
    expect(editor(all).textContent).toContain('It is edited at the machine.')
    expect(box(all).hidden).toBe(true)
    expect(() => pressIn(all, 'Save')).toThrow()
  })

  it('is opened from a change of the tree’s own, and never from a commit or for a file removed', async () => {
    const all = page()
    await all.at()
    const edits = () => all.all('.file-edit')
    expect(edits().length).toBeGreaterThan(0)
    click(edits()[0])
    await vi.waitFor(() => {
      if (!editor(all).open) throw new Error('not open yet')
    })
    const first = all.all('.file-fold code')[0]?.textContent
    expect(editor(all).querySelector('h2')?.textContent).toBe(first)
    await all.at(treePlace(HOME, TREE, 'commits', '1'.padStart(40, 'c')))
    expect(edits()).toEqual([])
    // Another tree's screen closes it, so nothing is saved into the wrong one.
    await all.at(treePlace(HOME, OWN, 'changes'))
    expect(editor(all).open).toBe(false)
  })

  it('is not offered to a device that may not change anything', async () => {
    const all = page()
    all.may(false)
    await all.at(treePlace(HOME, TREE, 'files', 'src/index.ts'))
    expect(() => all.press('Edit')).toThrow()
    await all.at()
    expect(all.all('.file-edit')).toEqual([])
  })
})

describe('comments on lines, sent to the agent', () => {
  const picks = (all: ReturnType<typeof page>) => all.all('.dl[role="option"]')
  const dialog = (all: ReturnType<typeof page>) => {
    const node = all.screens.node.querySelector('dialog.wline')
    if (node === null) throw new Error('no dialog')
    return node
  }
  function tap(node: StillElement | null | undefined) {
    const event = Object.assign(new StillEvent('click'), { target: node ?? null })
    node?.closest('.diff, .text-body')?.dispatchEvent(event)
  }
  function comment(all: ReturnType<typeof page>, line: StillElement | undefined, words: string) {
    tap(line)
    const input: any = dialog(all).querySelector('textarea')
    input.value = words
    input.dispatchEvent(new StillEvent('input'))
    click(
      dialog(all)
        .querySelectorAll('button')
        .find((one) => one.textContent.startsWith('Add as a comment')),
    )
  }
  const bar = (all: ReturnType<typeof page>) => all.one('.wcomments')

  it('are drafts on their lines, with nothing told and nothing sent, until Send all sends them as one', async () => {
    const all = page()
    await all.at()
    const lines = picks(all)
    comment(all, lines[0], 'Why this?')
    expect(dialog(all).open).toBe(false)
    comment(all, lines[2], 'And this')
    await all.at()
    expect(all.told).toEqual([])
    expect(all.posts).toEqual([])
    expect(bar(all)?.textContent).toContain('2 comments for')
    expect(all.all('.dl.is-said')).toHaveLength(2)
    const path = all.all('.file-fold code')[0]?.textContent
    const n = (line: StillElement | undefined) => Number(line?.querySelector('.dl-n')?.textContent)
    const side = (line: StillElement | undefined) =>
      line?.classList.contains('is-del') ? 'old' : 'new'
    all.press('Send all to')
    await settled()
    await all.at()
    // One act, and it carries where each is and the words: never a line of the change.
    expect(all.posts).toHaveLength(1)
    expect(all.posts[0]?.path).toBe('/api/act/review')
    expect(all.posts[0]?.body.comments).toEqual([
      { path, line: n(lines[0]), side: side(lines[0]), commit: '', words: 'Why this?' },
      { path, line: n(lines[2]), side: side(lines[2]), commit: '', words: 'And this' },
    ])
    expect(REVIEW.read(all.posts[0]?.body).ok).toBe(true)
    // Sent, they are gone, and what came of it is said.
    expect(all.all('.dl.is-said')).toEqual([])
    expect(bar(all)?.textContent).toContain('done.')
    expect(bar(all)?.textContent).not.toContain('comments for')
  })

  it('are kept where the message was not taken, and one can be taken out', async () => {
    const all = page()
    await all.at()
    const lines = picks(all)
    comment(all, lines[0], 'One')
    comment(all, lines[1], 'Two')
    await all.at()
    all.answers({ status: 409, body: { error: 'stale', rev: 'x' } })
    all.press('Send all to')
    await settled()
    await all.at()
    expect(bar(all)?.textContent).toContain('2 comments for')
    all.press('Take it out')
    await all.at()
    expect(bar(all)?.textContent).toContain('1 comment for')
    expect(all.all('.dl.is-said')).toHaveLength(1)
    // Opened again, a line says the comment it has.
    tap(all.one('.dl.is-said'))
    expect(dialog(all).textContent).toContain('Your comment here: Two')
  })

  it('say before the press that Send all opens a stopped agent again, and only then', () => {
    expect(reopens({ agent: 'refund-emails', how: 'reopen' })).toBe(
      'refund-emails has stopped: Send all opens it again where it left off.',
    )
    for (const how of ['now', 'next-turn', 'restart', undefined]) {
      expect(reopens({ agent: 'refund-emails', how })).toBe('')
    }
  })

  it('come back when the page opens again, and never go past what one review may carry', async () => {
    const first = page()
    await first.at()
    comment(first, picks(first)[0], 'x'.repeat(LINE_COMMENT_MOST + 1))
    const again = page()
    await again.at()
    await again.at()
    expect(bar(again)?.textContent).toContain('1 comment for')
    expect(bar(again)?.textContent).toMatch(/:12 is 1 characters too long\./)
    const send = again.all('button').find((one) => one.textContent.startsWith('Send all to'))
    expect(send?.disabled).toBe(true)
  })

  it('are read back to where they are, and held to the bounds the machine holds', () => {
    expect([PAGE_REVIEW_MOST, REVIEW_WORDS_MOST, LINE_COMMENT_MOST]).toEqual([
      REVIEW_MOST,
      BOUNDS.review,
      BOUNDS.said,
    ])
    const at = (of: Parameters<typeof lineSaid>[0]) => lineSaid(of, '')
    expect(commentPlaceOf(at({ path: 'src/a:b.ts', line: 12 }))).toEqual({
      path: 'src/a:b.ts',
      line: 12,
      side: 'new',
      commit: '',
    })
    const sha = 'abcdef0123456789abcdef0123456789abcdef01'
    expect(commentPlaceOf(at({ path: 'x.ts', line: 3, removed: true, sha }))).toEqual({
      path: 'x.ts',
      line: 3,
      side: 'old',
      commit: sha.slice(0, 7),
    })
    expect(commentPlaceOf('not a place')).toBeNull()
    const many = Array.from({ length: REVIEW_MOST + 1 }, (_, n) => ({
      at: at({ path: 'x.ts', line: n + 1 }),
      words: 'w',
    }))
    expect(reviewOf(many).over).toMatch(/^1 comments too many/)
    expect(reviewOf(many.slice(0, REVIEW_MOST)).over).toBeNull()
    const wordy = Array.from({ length: 5 }, (_, n) => ({
      at: at({ path: 'x.ts', line: n + 1 }),
      words: 'w'.repeat(BOUNDS.said),
    }))
    expect(reviewOf(wordy).over).toMatch(/^2000 characters too long: say less/)
    // What the page would send is a body the machine takes.
    const body = {
      task: TASK,
      was: 'p0',
      key: 'abcdefgh12345678',
      rev: 0,
      comments: reviewOf(many.slice(0, 3)).comments,
    }
    expect(REVIEW.read(body).ok).toBe(true)
  })
})

describe('a change on a wide screen', () => {
  const kept = Reflect.get(globalThis, 'matchMedia')
  let wide = true
  let turned: (() => void)[] = []
  beforeEach(() => {
    wide = true
    turned = []
    Reflect.set(globalThis, 'matchMedia', (query: string) => ({
      matches: query === WIDE && wide,
      addEventListener: (_: string, hear: () => void) => turned.push(hear),
    }))
  })
  afterEach(() => Reflect.set(globalThis, 'matchMedia', kept))

  it('is side by side, each line pressed once, and one column again on a phone', async () => {
    const all = page()
    await all.at()
    expect(all.all('.diff.is-split').length).toBeGreaterThan(0)
    expect(all.all('.dlp').length).toBeGreaterThan(0)
    // A line nobody changed is drawn on both sides and pressed only where it is now.
    const pressed = all.all('.dl[role="option"]')
    const lines = pressed.map((one) => `${one.classList.contains('is-del')}:${one.textContent}`)
    expect(new Set(lines).size).toBe(lines.length)
    for (const one of all.all('.dlp')) {
      const [left, right] = one.children
      if (left?.classList.contains('is-same')) expect(left.getAttribute('role')).toBeNull()
      if (right?.classList.contains('is-same')) expect(right.getAttribute('role')).toBe('option')
    }
    // Turned narrow, the same change is one column.
    wide = false
    for (const hear of turned) hear()
    await all.at()
    expect(all.all('.diff.is-split')).toEqual([])
    expect(all.all('.dlp')).toEqual([])
    expect(all.all('.diff .dl[role="option"]').length).toBeGreaterThan(0)
  })
})
