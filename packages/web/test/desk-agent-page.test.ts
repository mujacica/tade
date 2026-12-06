import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { agentItems } from '../src/assets/next/agent-items.js'
import { agentRows } from '../src/assets/next/agent-row.js'
import { everyRow, keyOf } from '../src/assets/next/folds.js'
import { MAYBE_WENT, paneOf } from '../src/assets/next/pane.js'
import { boxName, unsentOf } from '../src/assets/next/unsent.js'
import { applyCopy, applySnapshot, emptyStore } from '../src/assets/store.js'
import { copyFrame } from '../src/copies.ts'
import { PROTOCOL_VERSION } from '../src/protocol.ts'
import { projector } from '../src/reading.ts'
import type { WorkOut } from '../src/work.ts'
import { DeskRecord, deskHelper, deskWork, deskWorkOf } from './desk-work-world.ts'
import { deskCopies, deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// The nodes of an agent's screen on the Desk, in the stand-in document. How it
// looks and scrolls in a real browser is `scripts/browser-desk-agent.ts`.

const KEPT = [
  'document',
  'requestAnimationFrame',
  'matchMedia',
  'EventSource',
  'addEventListener',
  'localStorage',
] as const
const was = KEPT.map((name) => [name, Reflect.get(globalThis, name)] as const)
let frames: (() => void)[] = []
let heard: Map<string, ((event: object) => void)[]> = new Map()
/** What this browser keeps, and whether it is full. */
let stored: Map<string, string> = new Map()
let full = false
/** A phone on its side, and who is told when it is turned. */
let low = false
/** Low enough for the line only while it asks, as the Duo's small screen. */
let lowAsked = false
let turned: (() => void)[] = []
let doc: StillDocument
let made: { path: string; on: Map<string, (event: { data: string }) => void>; closed: boolean }[] =
  []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearTimeout', 'clearInterval'] })
  frames = []
  made = []
  doc = new StillDocument()
  // What a field is asked for that a drawing has no use for.
  const make = doc.createElement.bind(doc)
  Object.assign(doc, {
    createElement: (tag: string) =>
      Object.assign(make(tag), {
        select: () => {},
        getBoundingClientRect: () => ({ height: 40 }),
      }),
  })
  Object.defineProperty(doc, 'visibilityState', { value: 'visible' })
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Reflect.set(globalThis, 'requestAnimationFrame', (run: () => void) => frames.push(run))
  heard = new Map()
  Reflect.set(globalThis, 'addEventListener', (kind: string, hear: (event: object) => void) =>
    heard.set(kind, [...(heard.get(kind) ?? []), hear]),
  )
  stored = new Map()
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
  full = false
  low = false
  lowAsked = false
  turned = []
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    get matches() {
      if (query.includes('520px')) return low
      return query.includes('700px') ? low || lowAsked : true
    },
    addEventListener: (_kind: string, hear: () => void) => turned.push(hear),
  }))
  Reflect.set(
    globalThis,
    'EventSource',
    class {
      readonly one: (typeof made)[number]
      constructor(path: string) {
        this.one = { path, on: new Map(), closed: false }
        made.push(this.one)
      }
      addEventListener(kind: string, hear: (event: { data: string }) => void) {
        this.one.on.set(kind, hear)
      }
      close() {
        this.one.closed = true
      }
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  for (const [name, value] of was)
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
})

/** Everything asked for answered, and every frame after it. */
async function settled() {
  for (let n = 0; n < 40; n += 1) {
    await Promise.resolve()
    for (const run of frames.splice(0)) run()
  }
}
const click = (node: StillElement | null | undefined) =>
  node?.dispatchEvent(new StillEvent('click'))
const found = (node: StillElement, words: string) =>
  node.querySelectorAll('button').find((one) => one.textContent === words)

// ── the rows ───────────────────────────────────────────────────────────────

const VIEW = {
  now: NOW,
  whole: (text: { words: string; more: number }) => ({ ...text, busy: false, failed: false }),
  rest: vi.fn(),
  helper: vi.fn(),
  opens: vi.fn(),
}

async function eventsOf(record: DeskRecord): Promise<WorkOut[]> {
  const body = await deskWorkOf(() => record).page(
    't/t',
    { thread: null, record: null, before: null, after: null, limit: 500 },
    new AbortController().signal,
  )
  return JSON.parse(body).events
}

async function drawn(record: DeskRecord, view: object = VIEW) {
  const rows = agentRows({ retry: () => {} })
  const { items } = agentItems(await eventsOf(record), {
    working: true,
    threads: record.threads ?? [],
  })
  return items.map((item) => {
    const node = rows.create(item) as StillElement
    rows.fill(node, item, view)
    return { item, node, rows }
  })
}
type Drawn = Awaited<ReturnType<typeof drawn>>
const kind = (all: Drawn, name: string, at = 0) => {
  const one = all.filter((each) => each.item.kind === name)[at]
  if (one === undefined) throw new Error(`no ${name}`)
  return one
}

describe('an item of an agent’s work', () => {
  it('is drawn for every kind there is, and takes about the room it was guessed to', async () => {
    const all = await drawn(deskWork({ question: true, going: true }))
    const kinds = new Set(all.map((one) => one.item.kind))
    expect([...kinds].sort()).toEqual(
      ['calls', 'helper', 'line', 'problem', 'question', 'reply', 'thought', 'you'].sort(),
    )
    for (const { item, node, rows } of all) {
      expect(node.classList.contains(`ti-${item.kind}`)).toBe(true)
      expect(node.textContent.length).toBeGreaterThan(0)
      expect(rows.guess(item)).toBeGreaterThan(20)
    }
  })

  it('that was said is markdown, and nothing in it is ever markup', async () => {
    const all = await drawn(
      new DeskRecord('r', [
        { kind: 'reply', message: null, text: 'It is **done**. <script>x</script>', part: null },
        { kind: 'sent', text: '<b>hi</b>', images: ['picture', 'a.png'] },
        { kind: 'thought', message: null, text: 'maybe **so**', part: null },
      ]),
    )
    const reply = kind(all, 'reply').node
    expect(reply.querySelector('strong')?.textContent).toBe('done')
    expect(reply.querySelector('script')).toBeNull()
    const you = kind(all, 'you').node
    expect(you.querySelector('b')).toBeNull()
    expect(you.textContent).toContain('<b>hi</b>')
    expect(you.querySelectorAll('.file').map((one) => one.textContent)).toEqual([
      'A picture',
      'a.png',
    ])
    // What it thought is drawn once somebody opens it.
    const thought = kind(all, 'thought').node
    expect(thought.querySelector('strong')).toBeNull()
    const fold = thought.querySelector('details')
    if (fold === null) throw new Error('no fold')
    fold.open = true
    fold.dispatchEvent(new StillEvent('toggle'))
    expect(thought.querySelector('strong')?.textContent).toBe('so')
  })

  it('that has a picture sent to it shows it, and its name where it cannot be shown', async () => {
    const record = new DeskRecord('r', [
      { kind: 'sent', text: 'look', images: ['picture', '/w/a.png', '/w/b.txt', '/w/c.jpg'] },
    ])
    const picture = vi.fn((n: number, at: number) => `/api/pic/${n}-${at}`)
    const { node, rows } = kind(await drawn(record, { ...VIEW, picture }), 'you')
    expect(picture.mock.calls).toEqual([
      [0, 1],
      [0, 3],
    ])
    const shown = node.querySelectorAll('a')
    expect(shown.map((one) => one.getAttribute('href'))).toEqual(['/api/pic/0-1', '/api/pic/0-3'])
    expect(shown.map((one) => one.getAttribute('rel'))).toEqual(['noreferrer', 'noreferrer'])
    const images = node.querySelectorAll('img')
    expect(images.map((one) => [one.getAttribute('src'), one.getAttribute('alt')])).toEqual([
      ['/api/pic/0-1', '…/a.png'],
      ['/api/pic/0-3', '…/c.jpg'],
    ])
    const names = () => node.querySelectorAll('.file').map((one) => one.textContent)
    expect(names()).toEqual(['A picture', '…/b.txt'])
    // Kept while it is off the screen, so it is not asked for again.
    expect(rows.keeps(node)).toBe(true)
    // Where it is refused or gone its name stays, and leads nowhere.
    images[0]?.dispatchEvent(new StillEvent('error'))
    expect(node.querySelector('.pic .quiet')?.textContent).toBe('…/a.png')
    expect(node.querySelectorAll('a').map((one) => one.getAttribute('href'))).toEqual([
      null,
      '/api/pic/0-3',
    ])
    // Another machine's, a helper's and one that has not arrived are names alone.
    for (const view of [VIEW, { ...VIEW, picture: () => null }]) {
      const bare = kind(await drawn(record, view), 'you').node
      expect(bare.querySelectorAll('img')).toHaveLength(0)
      expect(bare.querySelectorAll('.file')).toHaveLength(4)
    }
  })

  it('that is a run of steps folds all but the last, and a step opens onto what came of it', async () => {
    const { node, rows, item } = kind(await drawn(deskWork()), 'calls')
    const names = () => node.querySelectorAll('.ac').length
    expect(item.calls).toHaveLength(5)
    expect(names()).toBeLessThan(5)
    expect(rows.keeps(node)).toBe(false)
    rows.show(node, item.calls[2].result.n)
    expect(names()).toBe(5)
    expect(rows.keeps(node)).toBe(true)
    const failed = node.querySelectorAll('.ac').find((one) => one.classList.contains('is-failed'))
    expect(failed?.querySelector('.ui-call-body')?.textContent).toContain('expected 312 to be 0')
    // Whether it worked was not said: it is said to be that, and is not green.
    rows.show(node, item.calls[3].n)
    const unknown = node
      .querySelectorAll('.ac')
      .find((one) => one.textContent.includes('not written down'))
    expect(unknown?.querySelector('.t-done')).toBeNull()
    click(failed?.querySelector('.ui-call-press'))
    expect(failed?.querySelector('.ui-call-press')?.getAttribute('aria-expanded')).toBe('false')
  })

  it('says how much of a long text is not here, and asks for it', async () => {
    const { node, rows, item } = kind(await drawn(deskWork()), 'calls')
    rows.show(node, item.calls[4].n)
    const more = node.querySelectorAll('.more-text').find((one) => one.hidden !== true)
    expect(more?.textContent).toMatch(/^Show more: [\d,]+ more characters$/)
    click(more)
    expect(VIEW.rest).toHaveBeenCalledWith(item.calls[4].result)
  })

  it('that is going says so, and how far it is', async () => {
    const record = deskWork({ going: true })
    record.add({ kind: 'progress', call: 'going', text: 'half of it', done: 3, of: 9 })
    const { node, rows, item } = kind(await drawn(record), 'calls', 2)
    expect(node.querySelector('.ui-call-state')?.textContent).toBe('3 of 9')
    rows.show(node, item.calls.at(-1).n)
    expect(node.querySelector('.ui-call-body')?.textContent).toContain('So far')
    expect(node.querySelector('.ui-call-body')?.textContent).toContain('half of it')
  })

  it('that is a question shows every option, and what it was answered', async () => {
    const record = deskWork({ question: true })
    const open = kind(await drawn(record), 'question').node
    expect(open.querySelectorAll('li').map((one) => one.querySelector('b')?.textContent)).toEqual([
      'iOS 16 and later',
      'iOS 17 and later',
    ])
    expect(open.querySelector('.answered')?.hidden).toBe(true)
    record.add(
      {
        kind: 'answered',
        call: 'q1',
        ok: true,
        answers: [{ ask: 'Which?', answer: 'iOS 16 and later' }],
        text: '',
      },
      {
        kind: 'question',
        call: 'q2',
        plan: 'First **this**.',
        asks: [],
      },
      { kind: 'answered', call: 'q2', ok: false, answers: [], text: 'Not like this.' },
      { kind: 'answered', call: 'q9', ok: null, answers: [], text: 'Something.' },
    )
    const all = await drawn(record)
    expect(kind(all, 'question').node.querySelector('.answered')?.textContent).toContain(
      'AnswerediOS 16 and later',
    )
    const plan = kind(all, 'question', 1).node
    expect(plan.querySelector('.plan strong')?.textContent).toBe('this')
    expect(plan.querySelector('.answered')?.textContent).toContain('Not answeredNot like this.')
    expect(kind(all, 'answer').node.textContent).toContain('What came of itSomething.')
  })
})

// ── the pane ───────────────────────────────────────────────────────────────

const DEVICE = { device: 'dev_7f3a9c21' }
const store = emptyStore()
applySnapshot(store, projector(deskInput({ reach: reach() }), NOW).snapshot())
for (const { machine, snapshot } of deskCopies())
  applyCopy(store, copyFrame({ v: PROTOCOL_VERSION, machine, kind: 'whole', snapshot }).data)
const rowNamed = (name: string) => {
  const row = everyRow(store).find((one) => one.name === name)
  if (row === undefined) throw new Error(`no row ${name}`)
  return row
}

/** The pane over records, with everything it asked for. */
function pane(
  records: Record<string, DeskRecord | null>,
  over: (path: string) => unknown = () => null,
) {
  const asked: { method: string; path: string; body: Record<string, unknown> | undefined }[] = []
  let answer: { status: number; body: unknown } = { status: 200, body: { ok: true, said: 'done' } }
  let first = () => {}
  const work = deskWorkOf((task, thread) =>
    thread !== null ? deskHelper() : (records[task] ?? null),
  )
  const ctx = {
    ask: async (
      method: string,
      path: string,
      body?: Record<string, unknown>,
      signal?: AbortSignal,
    ) => {
      asked.push({ method, path, body })
      const own = over(path)
      if (own !== null) return { status: 200, body: own }
      if (method === 'POST') {
        first()
        return answer
      }
      const url = new URL(path, 'http://here')
      const task = /agent\/(?:cellar\/)?([^/]+\/[^/]+)\/work/.exec(url.pathname)?.[1]
      if (task === undefined) return { status: 200, body: { conversation: null } }
      const query = url.searchParams
      const number = (name: string) => (query.has(name) ? Number(query.get(name)) : null)
      const wanted = {
        thread: query.get('thread'),
        record: query.get('record'),
        before: number('before'),
        after: number('after'),
        limit: number('limit') ?? 100,
      }
      const quit = signal ?? new AbortController().signal
      const words = (query.get('q') ?? '').split(' ')
      const json = url.pathname.endsWith('/find')
        ? await work.find(task, { ...wanted, words }, quit)
        : await work.page(task, wanted, quit)
      return { status: 200, body: JSON.parse(json) }
    },
    session: () => DEVICE,
    store: () => store,
    revOf: () => 7,
    sentence: () => 'It said no',
    announce: () => {},
    back: () => {},
  }
  const it = paneOf(ctx)
  const node = it.node as StillElement
  doc.body.append(node)
  const scroll = node.querySelector('.work-scroll') as StillElement
  const list = scroll.querySelector('.tlist') as StillElement
  let at = 0
  Object.defineProperty(scroll, 'clientHeight', { get: () => 600 })
  Object.defineProperty(list, 'clientWidth', { get: () => 700 })
  Object.defineProperty(scroll, 'scrollHeight', { get: () => 600 })
  Object.defineProperty(scroll, 'scrollTop', { get: () => at, set: (to: number) => (at = to) })
  const input = node.querySelector('.dock textarea') as StillElement
  return {
    it,
    node,
    asked,
    input,
    answered: (next: typeof answer) => {
      answer = next
    },
    /** Done as a press reaches the machine, before it answers. */
    before: (does: () => void) => {
      first = does
    },
    async open(name: string | null, change: object = {}) {
      const row = name === null ? null : { ...rowNamed(name), ...change }
      it.update({ row, now: NOW, none: 'Pick something' })
      await settled()
    },
    posts: () => asked.filter((one) => one.method === 'POST'),
    async send(words: string) {
      input.value = words
      input.dispatchEvent(new StillEvent('input'))
      node.querySelector('.dock')?.dispatchEvent(new StillEvent('submit'))
      await settled()
    },
    saidIn: (selector: string) => node.querySelector(selector)?.textContent ?? '',
  }
}
const WORKING = 'parcel-api/refill-limiter'

describe('an agent’s screen', () => {
  it('draws its work, follows it, and lets go of it when nobody looks', async () => {
    const page = pane({ [WORKING]: deskWork({ going: true }) })
    await page.open('refill-limiter')
    expect(page.node.querySelectorAll('.ti').length).toBeGreaterThan(8)
    expect(made).toHaveLength(1)
    expect(made[0]?.path).toContain('/api/agent/parcel-api/refill-limiter/work/stream?')
    made[0]?.on.get('work')?.({
      data: JSON.stringify({
        record: 'wk',
        next: 99,
        events: [
          {
            n: 99,
            at: null,
            taken: 1,
            kind: 'reply',
            message: null,
            part: null,
            text: { words: 'A new word', more: 0, text: 0 },
          },
        ],
      }),
    })
    await settled()
    expect(page.node.textContent).toContain('A new word')
    expect(page.saidIn('.about-notes')).toContain('1 secret was taken out.')
    page.it.rest()
    expect(made[0]?.closed).toBe(true)
    await page.open('refill-limiter')
    expect(made).toHaveLength(2)
    // Another agent: nothing of this one is left.
    await page.open('camera-crash')
    expect(made[1]?.closed).toBe(true)
    expect(page.node.textContent).not.toContain('A new word')
    expect(page.saidIn('.work-quiet')).toBe('No agent has run here yet.')
    await page.open(null)
    expect(page.saidIn('.pane-empty')).toBe('Pick something')
  })

  it('has its to-do list on a line, and all of it once opened', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const todo = page.node.querySelector('.todo')
    if (todo === null) throw new Error('no list')
    expect(todo.querySelector('summary')?.textContent).toBe(
      'To do: 1 of 3 done. Now: Keep the body in memory',
    )
    todo.open = true
    todo.dispatchEvent(new StillEvent('toggle'))
    expect(todo.querySelectorAll('li').map((one) => one.lastElementChild?.textContent)).toEqual([
      'Done',
      'Doing',
      'To do',
      'Dropped',
    ])
  })

  it('opens a helper’s own work where it was started', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const helper = page.node.querySelector('.helper') as StillElement
    expect(helper.querySelector('summary')?.textContent).toContain('Explore')
    helper.open = true
    helper.dispatchEvent(new StillEvent('toggle'))
    await settled()
    expect(page.asked.some((one) => one.path.includes('thread=side1'))).toBe(true)
    expect(helper.querySelector('.helper-list')?.textContent).toContain('Three places send one')
    helper.open = false
    helper.dispatchEvent(new StillEvent('toggle'))
    const before = page.asked.length
    vi.advanceTimersByTime(10_000)
    await settled()
    expect(page.asked.length).toBe(before)
  })

  it('shows what it asks at the bottom, whole, and says where to answer', async () => {
    const asks = 'fieldnotes-ios/camera-crash'
    const page = pane({ [asks]: deskWork({ question: true }) })
    await page.open('camera-crash')
    const box = page.node.querySelector('.decide') as StillElement
    expect(box.hidden).not.toBe(true)
    expect(box.querySelector('h3')?.textContent).toBe('It asks you')
    const opts = box.querySelectorAll('button.opt')
    expect(opts).toHaveLength(2)
    expect(page.saidIn('.decide .cut')).toContain('Press your answer, or write other words below.')
    // Those words only say how to answer, so where room is short they are a screen reader's.
    expect(box.classList.contains('only-how')).toBe(true)
    // One press answers it, and it is drawn as sent until its record has it.
    click(opts[1])
    await settled()
    expect(page.posts().at(-1)).toMatchObject({
      path: '/api/act/steer',
      body: { said: 'iOS 17 and later' },
    })
    expect(page.saidIn('.decide .came')).toBe('Answered: iOS 17 and later')
    const plan = new DeskRecord('p', [{ kind: 'question', call: 'q', asks: [], plan: 'This.' }])
    const other = pane({ [asks]: plan })
    await other.open('camera-crash')
    expect(other.saidIn('.decide h3')).toBe('Its plan waits for you')
    expect(other.saidIn('.decide .cut')).toContain('Answer it in the box below.')
    // With nothing to press, where to answer is said wherever it is drawn.
    expect(
      (other.node.querySelector('.decide') as StillElement).classList.contains('only-how'),
    ).toBe(false)
  })

  it('never draws, or answers, one agent’s question under another row', async () => {
    const asks = 'fieldnotes-ios/camera-crash'
    const page = pane({ [asks]: deskWork({ question: true }) })
    await page.open('camera-crash')
    const box = () => page.node.querySelector('.decide') as StillElement
    expect(box().querySelectorAll('button.opt')).toHaveLength(2)
    // Queued work that is not on this device, as another machine's copy has it: no conversation.
    const queued = {
      kind: 'queue',
      key: 'ipax\u001ffieldnotes-ios/later',
      id: 'fieldnotes-ios/later',
      machine: 'ipax',
      name: 'later',
      group: 'queue',
      task: null,
      queued: { state: { kind: 'waiting', on: [] } },
    }
    const request = {
      ...queued,
      kind: 'ask',
      key: 'ask:1',
      id: 'ask:1',
      queued: null,
      group: 'need',
      asked: { source: 'github', externalId: '#1', url: null, who: null, material: null },
    }
    for (const other of [queued, request]) {
      await page.open('camera-crash', other)
      // Hidden, or the request's own heading: never the question of the agent before it.
      if (other.kind === 'queue') expect(box().hidden).toBe(true)
      else expect(page.saidIn('.decide h3')).toBe('A request from outside')
      for (const opt of box().querySelectorAll('button.opt')) click(opt)
      await settled()
      expect(page.posts(), other.kind).toEqual([])
    }
    // Back on the agent that asks, it is its own question again.
    await page.open('camera-crash')
    expect(box().hidden).not.toBe(true)
    expect(page.saidIn('.decide h3')).toBe('It asks you')
  })

  it('draws the command it waits on above its presses, as before', async () => {
    const page = pane({ 'parcel-api/webhook-retries': deskWork() })
    await page.open('webhook-retries')
    expect(page.saidIn('.decide .cmdline')).toBe('npm install undici@8')
    page.it.allow()
    await settled()
    expect(page.posts().at(-1)?.body).toMatchObject({ allow: true })
    page.it.deny()
    await settled()
    expect(page.posts().at(-1)?.body).toMatchObject({ allow: false })
  })

  it('shows the conversation as it is told where its harness gives no events, and says so', async () => {
    const none = new DeskRecord('n')
    none.can = { messages: 'it says nothing of its own work', helpers: null }
    const page = pane({ [WORKING]: none }, (path) =>
      path.startsWith('/api/agent/parcel-api/refill-limiter') && !path.includes('/work')
        ? {
            here: true,
            conversation: {
              rev: '1',
              before: 'x',
              taken: 0,
              turns: [{ id: 'a', kind: 'reply', at: null, text: { words: 'Told in words' } }],
            },
          }
        : null,
    )
    await page.open('refill-limiter')
    vi.advanceTimersByTime(3_000)
    await settled()
    expect(page.node.querySelector('.tlist')?.textContent).toContain('Told in words')
    expect(page.saidIn('.work-quiet')).toContain('not told step by step')
    expect(page.saidIn('.about-notes')).toContain('it says nothing of its own work.')
    // There is nothing to search through.
    page.it.search()
    expect((page.node.querySelector('.wfind') as StillElement).hidden).toBe(true)
  })

  it('is read over the link from another machine, with only what may be done there', async () => {
    const page = pane({ 'tally-billing/tax-rounding': deskWork() })
    await page.open('tax-rounding')
    expect(page.asked[0]?.path).toMatch(
      /^\/api\/there\/agent\/cellar\/tally-billing\/tax-rounding\/work/,
    )
    expect(made).toEqual([])
    expect(page.node.querySelectorAll('.ti').length).toBeGreaterThan(5)
    // It asks, so it is answered where it asks: its head has no press, and its menu has the rest.
    const words = page.node.querySelectorAll('.acts button').map((one) => one.textContent)
    expect(words).toEqual([])
    expect(page.saidIn('.dock-why')).toContain('You cannot message it from here')
    page.it.menu()
    expect(page.asked.some((one) => one.path.includes('/menu'))).toBe(false)
    const listed = page.node
      .querySelectorAll('.wmenu-item')
      .map((one) => one.firstElementChild?.textContent)
    expect(listed).toEqual(['Set aside', 'Stop'])
    vi.advanceTimersByTime(3_000)
    await settled()
    expect(page.asked.at(-1)?.path).toContain('after=')
  })

  it('searches the whole of it, and goes to what was found', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    page.it.search()
    const bar = page.node.querySelector('.wfind') as StillElement
    expect(bar.hidden).toBe(false)
    const input = bar.querySelector('input') as StillElement
    input.value = 'duplex'
    input.dispatchEvent(new StillEvent('input'))
    vi.advanceTimersByTime(300)
    await settled()
    expect(bar.querySelector('.wfind-count')?.textContent).toBe('2 found')
    expect(bar.querySelectorAll('.whit')).toHaveLength(2)
    click(bar.querySelector('.whit'))
    await settled()
    expect(bar.querySelector('.wfind-count')?.textContent).toBe('1 of 2')
    expect((bar.querySelector('.wfound') as StillElement).hidden).toBe(true)
    bar.querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    await settled()
    expect(bar.querySelector('.wfind-count')?.textContent).toBe('2 of 2')
    click(
      bar
        .querySelectorAll('button')
        .find((one) => one.getAttribute('aria-label') === 'Close the search'),
    )
    expect(bar.hidden).toBe(true)
  })
})

describe('what is up in its own lane', () => {
  const asks = 'camera-crash'
  const yesNo = {
    id: 'prompt-1',
    kind: 'permission',
    says: 'Bash: cat ~/notes.txt',
    tool: 'Bash',
    questions: [
      {
        ask: 'Do you want to proceed?',
        header: null,
        many: false,
        options: [
          { label: 'Yes', detail: null },
          { label: 'No', detail: null },
        ],
      },
    ],
    pressable: true,
    why: null,
  }
  const form = {
    id: 'q1',
    kind: 'question',
    says: 'Which colour? (+1 more)',
    tool: null,
    questions: [
      {
        ask: 'Which colour?',
        header: 'Colour',
        many: false,
        options: [
          { label: 'Red', detail: 'warm' },
          { label: 'Blue', detail: 'cool' },
        ],
      },
      {
        ask: 'Which toppings?',
        header: null,
        many: true,
        options: [
          { label: 'Cheese', detail: null },
          { label: 'Ham', detail: null },
          { label: 'Olives', detail: null },
        ],
      },
    ],
    pressable: true,
    why: null,
  }
  /** The row as a machine sends it with something up, and whether `reply` may be asked. */
  const upOn = (inLane: object, change: object = {}, may = true) => {
    const task = rowNamed(asks).task as unknown as Record<string, unknown> & {
      can: { verb: string }[]
    }
    const can = may ? [...task.can, { verb: 'reply', how: 'now' }] : task.can
    return { group: 'need', task: { ...task, approval: null, inLane, can }, ...change }
  }
  const presses = (page: ReturnType<typeof pane>) =>
    page.node.querySelectorAll('.lane-qs button') as StillElement[]

  it('answers its yes/no in one press, by the option’s place', async () => {
    const page = pane({ [`fieldnotes-ios/${asks}`]: null })
    await page.open(asks, upOn(yesNo))
    expect((page.node.querySelector('.decide') as StillElement).hidden).not.toBe(true)
    expect(page.saidIn('.lane-reply pre')).toBe('Bash: cat ~/notes.txt')
    expect(presses(page).map((one) => one.textContent)).toEqual(['Yes', 'No'])
    click(presses(page)[1])
    await settled()
    expect(page.posts().at(-1)).toMatchObject({
      path: '/api/act/reply',
      body: { asked: 'prompt-1', picks: [[1]] },
    })
  })

  it('picks each question of a form, and sends them together', async () => {
    const page = pane({ [`fieldnotes-ios/${asks}`]: null })
    await page.open(asks, upOn(form))
    expect(page.saidIn('.decide h3')).toBe('It asks you')
    const send = found(page.node, 'Answer') as StillElement
    expect(send.disabled).toBe(true)
    const [, blue, cheese, , olives] = presses(page)
    click(blue)
    click(cheese)
    click(olives)
    await settled()
    expect(send.disabled).toBe(false)
    expect(cheese?.getAttribute('aria-pressed')).toBe('true')
    click(send)
    await settled()
    expect(page.posts().at(-1)).toMatchObject({
      path: '/api/act/reply',
      body: { asked: 'q1', picks: [[1], [0, 2]] },
    })
  })

  it('says why where it is answered elsewhere, and presses nothing', async () => {
    const page = pane({ [`fieldnotes-ios/${asks}`]: null })
    const plan = {
      ...form,
      kind: 'plan',
      questions: [],
      pressable: false,
      why: 'Approve it there.',
    }
    await page.open(asks, upOn(plan, {}, false))
    expect(page.saidIn('.lane-reply .quiet')).toBe('Approve it there.')
    expect(presses(page)).toEqual([])
    await page.open(asks, upOn(yesNo, { machine: 'ipax' }))
    expect(page.saidIn('.lane-reply .quiet')).toContain('ipax')
    expect(page.posts()).toEqual([])
  })
})

describe('a message to it', () => {
  it('is drawn as sent until its own record has it, and is drawn once then', async () => {
    const record = deskWork()
    const page = pane({ [WORKING]: record })
    await page.open('refill-limiter')
    await page.send('use the other one')
    expect(page.posts()).toHaveLength(1)
    expect(page.posts()[0]?.body).toMatchObject({ said: 'use the other one' })
    expect(page.input.value).toBe('')
    const waiting = () => page.node.querySelectorAll('.is-waiting').length
    expect(waiting()).toBe(1)
    made.at(-1)?.on.get('work')?.({
      data: JSON.stringify({
        record: 'wk',
        next: 99,
        events: [
          {
            n: 99,
            at: null,
            taken: 0,
            kind: 'sent',
            images: [],
            text: { words: 'They said: use the  other one', more: 0, text: 0 },
          },
        ],
      }),
    })
    await settled()
    expect(waiting()).toBe(0)
  })

  it('keeps its words and its key where there was no answer, and is the same one again', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    page.answered({ status: 0, body: null })
    await page.send('once')
    expect(page.input.value).toBe('once')
    expect(page.saidIn('.dock')).toContain('Your words are still here')
    page.answered({ status: 200, body: { said: 'done' } })
    await page.send('once')
    const [first, second] = page.posts()
    expect(second?.body?.key).toBe(first?.body?.key)
    expect(page.input.value).toBe('')
  })

  it('is another one where its words changed, or where the machine does not know', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    page.answered({ status: 0, body: null })
    await page.send('once')
    page.answered({ status: 503, body: { error: 'unsure', said: 'x' } })
    await page.send('once, changed')
    expect(page.saidIn('.dock')).toContain('Look whether it is above')
    await page.send('once, changed')
    const keys = page.posts().map((one) => one.body?.key)
    expect(new Set(keys).size).toBe(3)
  })

  it('is kept for each agent, and one too long is never sent', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    page.input.value = 'half a thou'
    page.input.dispatchEvent(new StillEvent('input'))
    await page.open('camera-crash')
    expect(page.input.value).toBe('')
    await page.open('refill-limiter')
    expect(page.input.value).toBe('half a thou')
    await page.send('a'.repeat(2_001))
    expect(page.posts()).toEqual([])
    expect(page.saidIn('.dock')).toContain('1 character too long to send. Nothing is cut.')
  })
})

describe('what is typed to it and not sent', () => {
  const type = (page: ReturnType<typeof pane>, words: string) => {
    page.input.value = words
    page.input.dispatchEvent(new StillEvent('input'))
  }
  const kept = () => stored.get('tade.next.unsent') ?? ''
  /** Whether closing the page now would ask first. */
  const warns = () => {
    const event = { defaultPrevented: false, preventDefault: () => {} }
    event.preventDefault = () => {
      event.defaultPrevented = true
    }
    for (const hear of heard.get('beforeunload') ?? []) hear(event)
    return event.defaultPrevented
  }
  const open = async (over: Record<string, DeskRecord | null> = { [WORKING]: deskWork() }) => {
    heard = new Map()
    const page = pane(over)
    await page.open('refill-limiter')
    return page
  }
  const came = (page: ReturnType<typeof pane>) =>
    page.node.querySelector('.dock .came:not([hidden])')?.textContent ?? ''

  it('is there when the page opens again, for that agent alone', async () => {
    const first = await open()
    type(first, 'half a thou')
    expect(warns()).toBe(false)
    const page = await open()
    expect(page.input.value).toBe('half a thou')
    expect(page.posts()).toEqual([])
    await page.open('camera-crash')
    expect(page.input.value).toBe('')
    // The same name on another machine is another agent.
    await page.open('refill-limiter', { key: 'cellar\u001fparcel-api/refill-limiter' })
    expect(page.input.value).toBe('')
    type(page, 'for the other machine')
    const last = await open()
    expect(last.input.value).toBe('half a thou')
  })

  it('has what was said of a line after it, for that agent, and sends nothing', async () => {
    const page = await open()
    type(page, 'half a thou\n')
    page.it.put(keyOf('', WORKING), 'src/a.ts:12: Why this?')
    expect(page.input.value).toBe('half a thou\nsrc/a.ts:12: Why this?')
    // One that is not open has it once it is.
    page.it.put(keyOf('', 'fieldnotes-ios/camera-crash'), 'src/b.ts:3: And this?')
    expect(page.input.value).toBe('half a thou\nsrc/a.ts:12: Why this?')
    await page.open('camera-crash')
    expect(page.input.value).toBe('src/b.ts:3: And this?')
    expect(page.posts()).toEqual([])
    // In a browser that keeps nothing too, while the page is open.
    full = true
    page.it.put(keyOf('', 'fieldnotes-ios/camera-crash'), 'src/b.ts:4: This?')
    expect(page.input.value).toBe('src/b.ts:3: And this?\nsrc/b.ts:4: This?')
    expect(warns()).toBe(true)
  })

  it('goes once it is sent or cleared', async () => {
    const page = await open()
    await page.send('say this')
    expect(page.posts()).toHaveLength(1)
    expect(kept()).toBe('')
    type(page, 'not this')
    type(page, '')
    expect(kept()).toBe('')
  })

  it('may have been sent where what came back was not Tade’s, and is never two', async () => {
    for (const answer of [
      { status: 0, body: null },
      { status: 502, body: null },
      { status: 502, body: { error: 'Bad gateway' } },
      { status: 503, body: null },
      { status: 504, body: null },
      { status: 200, body: null },
    ]) {
      stored.clear()
      const page = await open()
      page.answered(answer)
      await page.send('once')
      const key = page.posts()[0]?.body?.key
      expect(page.input.value).toBe('once')
      expect(came(page)).toContain('may have been sent already')
      expect(came(page)).toContain('Your words are still here')
      expect(page.posts()).toHaveLength(1)
      // Refused by the machine now is not refused then, here and in a page opened later.
      page.answered({ status: 409, body: { error: 'stale', said: 'x' } })
      await page.send('once')
      const later = await open()
      expect(came(later)).toBe(MAYBE_WENT)
      later.answered({ status: 409, body: { error: 'stale', said: 'x' } })
      await later.send('once')
      later.answered({ status: 200, body: { did: true, said: 'sent' } })
      await later.send('once')
      const keys = [...page.posts(), ...later.posts()].map((one) => one.body?.key)
      expect(keys).toEqual([key, key, key, key])
      expect(kept()).toBe('')
    }
  })

  it('may have been sent where the page closed before an answer, says so, and is never two', async () => {
    const first = await open()
    first.answered({ status: 0, body: null })
    await first.send('once')
    const key = first.posts()[0]?.body?.key
    const page = await open()
    expect(page.input.value).toBe('once')
    expect(came(page)).toBe(MAYBE_WENT)
    // Nothing goes by itself, and on a press it is the same message.
    expect(page.posts()).toEqual([])
    await page.send('once')
    expect(page.posts()[0]?.body?.key).toBe(key)
    expect(kept()).toBe('')
    await page.open('camera-crash')
    await page.open('refill-limiter')
    expect(came(page)).toBe('')
  })

  it('is written down before it is asked, so a page that is gone by then still knows', async () => {
    const page = await open()
    let held = ''
    page.before(() => {
      held = kept()
    })
    await page.send('in the air')
    expect(JSON.parse(held).talks[`agent:\u001f${WORKING}`].waiting).toEqual([
      expect.objectContaining({ words: 'in the air', maybe: true, files: 0 }),
    ])
    expect(kept()).toBe('')
  })

  it('that the machine refused is a draft again; that it cannot tell about is asked about', async () => {
    const first = await open()
    first.answered({ status: 409, body: { error: 'stale' } })
    await first.send('not now')
    let page = await open()
    expect([page.input.value, came(page)]).toEqual(['not now', ''])
    page.answered({ status: 503, body: { error: 'unsure', said: 'x' } })
    await page.send('not now')
    page = await open()
    expect([page.input.value, came(page)]).toEqual(['not now', MAYBE_WENT])
    // Cleared, what may have gone is cleared with it.
    type(page, '')
    expect(kept()).toBe('')
    expect(came(await open())).toBe('')
  })

  it('follows another tab that sent it, and one that typed on', async () => {
    const page = await open()
    type(page, 'the same box')
    const tell = (key: string | null) => {
      for (const hear of heard.get('storage') ?? []) hear({ key })
    }
    const other = JSON.parse(kept())
    other.talks[`agent:\u001f${WORKING}`].draft.words = 'the same box, and more'
    stored.set('tade.next.unsent', JSON.stringify(other))
    tell('tade.next.theme')
    expect(page.input.value).toBe('the same box')
    tell('tade.next.unsent')
    expect(page.input.value).toBe('the same box, and more')
    stored.clear()
    tell(null)
    expect(page.input.value).toBe('')
  })

  describe('in the boxes of its question', () => {
    const ASKS = 'fieldnotes-ios/camera-crash'
    const ask = (said: string, ...labels: string[]) => ({
      ask: said,
      short: '',
      many: true,
      options: labels.map((label) => ({ label, about: null })),
    })
    const asking = (call: string) => ({
      kind: 'question' as const,
      call,
      plan: null,
      asks: [ask('Which?', 'This', 'That'), ask('When?', 'Now')],
    })
    const record = (...calls: string[]) => new DeskRecord('r', calls.map(asking))
    const start = async (its: DeskRecord | null, name = 'camera-crash') => {
      heard = new Map()
      const page = pane({ [ASKS]: its, [WORKING]: deskWork() })
      await page.open(name)
      const inputs = () =>
        page.node.querySelectorAll('.opt-other').filter((one) => one.closest('[hidden]') === null)
      return {
        page,
        words: () => inputs().map((one) => one.value),
        write(at: number, words: string) {
          const input = inputs()[at] as StillElement
          input.value = words
          input.dispatchEvent(new StillEvent('input'))
        },
        async answer() {
          click(found(page.node, 'Answer'))
          await settled()
        },
        came: () => page.node.querySelector('.decide .came:not([hidden])')?.textContent ?? '',
      }
    }

    it('is back when another agent was opened, and when the page opens again', async () => {
      const one = await start(record('q1'))
      one.write(1, 'tomorrow')
      expect(warns()).toBe(false)
      await one.page.open('refill-limiter')
      await one.page.open('camera-crash')
      expect(one.words()).toEqual(['', 'tomorrow'])
      const two = await start(record('q1'))
      expect(two.words()).toEqual(['', 'tomorrow'])
      // The message box is its own, and so is the same name on another machine.
      expect(two.page.input.value).toBe('')
      const key = 'cellar\u001ffieldnotes-ios/camera-crash'
      await two.page.open('camera-crash', { key })
      expect(two.words()).toEqual(['', ''])
      expect(two.page.posts()).toEqual([])
      expect(one.page.posts()).toEqual([])
    })

    it('goes once it is sent or cleared, and is not another question’s', async () => {
      const one = await start(record('q1'))
      one.write(0, 'neither')
      one.write(0, '')
      expect(kept()).toBe('')
      one.write(0, 'neither')
      one.write(1, 'later')
      await one.answer()
      expect(one.page.posts()[0]?.body?.said).toBe('Which?\nneither\n\nWhen?\nlater')
      expect(kept()).toBe('')
    })

    it('goes once its question is gone, and stays where that cannot be told', async () => {
      const one = await start(record('q1'))
      one.write(0, 'neither')
      type(one.page, 'in the box')
      // Its record could not be read: nothing is known of the question.
      await start(null)
      expect(kept()).toContain('neither')
      await start(record('q1', 'q2'))
      expect(kept()).not.toContain('neither')
      expect(kept()).toContain('in the box')
      const two = await start(record('q1'))
      two.write(1, 'later')
      const answered = record('q1')
      answered.add({ kind: 'answered', call: 'q1', ok: true, answers: [], text: 'Now' })
      await start(answered)
      expect(kept()).not.toContain('later')
      expect(kept()).toContain('in the box')
    })

    it('stays where its agent is not at it just now', async () => {
      const one = await start(record('q1'))
      one.write(0, 'neither')
      await one.page.open('refill-limiter')
      await one.page.open('camera-crash', { group: 'idle' })
      expect(one.words()).toEqual([])
      await one.page.open('camera-crash')
      expect(one.words()).toEqual(['neither', ''])
    })

    it('may have been sent where no answer came, says so, and is the same message again', async () => {
      const one = await start(record('q1'))
      one.page.answered({ status: 0, body: null })
      one.write(0, 'neither')
      one.write(1, 'later')
      await one.answer()
      const key = one.page.posts()[0]?.body?.key
      const two = await start(record('q1'))
      expect(two.words()).toEqual(['neither', 'later'])
      expect(two.came()).toBe(MAYBE_WENT)
      expect(two.page.posts()).toEqual([])
      await two.answer()
      expect(two.page.posts()[0]?.body?.key).toBe(key)
      expect(kept()).toBe('')
    })

    it('that was only pressed is no words, and is not kept', async () => {
      const one = await start(record('q1'))
      one.page.answered({ status: 0, body: null })
      const opts = one.page.node.querySelectorAll('button.opt')
      click(opts[0])
      click(opts[2])
      await one.answer()
      expect(one.page.posts()).toHaveLength(1)
      expect(kept()).toBe('')
    })

    it('in a browser that keeps nothing is there while the page is, and says so', async () => {
      full = true
      const one = await start(record('q1'))
      one.write(0, 'only here')
      expect(warns()).toBe(true)
      expect(one.page.node.querySelector('.dock .quiet:not([hidden])')?.textContent).toBe(
        'This browser is not keeping this. Closing the page loses it.',
      )
      await one.page.open('refill-limiter')
      expect(one.page.node.querySelector('.dock .quiet:not([hidden])')?.textContent ?? '').toBe('')
      await one.page.open('camera-crash')
      expect(one.words()).toEqual(['only here', ''])
      one.write(1, 'now')
      await one.answer()
      expect(warns()).toBe(false)
    })
  })

  it('in a browser that keeps nothing is there while the page is, and says so', async () => {
    full = true
    const page = await open()
    type(page, 'only here')
    expect(warns()).toBe(true)
    expect(page.saidIn('.dock')).toContain('This browser is not keeping this.')
    await page.open('camera-crash')
    expect(page.input.value).toBe('')
    expect(
      page.node.querySelectorAll('.dock .quiet').filter((one) => !one.hidden && one.textContent),
    ).toEqual([])
    await page.open('refill-limiter')
    expect(page.input.value).toBe('only here')
    await page.send('only here')
    expect(page.input.value).toBe('')
    expect(warns()).toBe(false)
  })
})

describe('its menu', () => {
  const item = (id: string, label: string, act: object, over: object = {}) => ({
    id,
    label,
    off: null,
    note: null,
    danger: false,
    divider: false,
    act,
    ...over,
  })
  const MENU = [
    item('open', 'Open', { kind: 'page', does: 'open' }),
    item('changes', 'Changes', { kind: 'page', does: 'changes' }, { off: 'it changed nothing' }),
    item('branch', 'Copy branch', { kind: 'page', does: 'copy-branch' }),
    item('start', 'Start', { kind: 'verb', verb: 'start' }, { off: 'it is running', note: 'n' }),
    item('rename', 'Rename', { kind: 'type', verb: 'rename', value: 'old' }),
    item('thinking', 'Thinking', {
      kind: 'choose',
      verb: 'thinking',
      why: null,
      choices: [
        { id: 'low', label: 'low', current: false, off: null, note: null },
        { id: 'high', label: 'high', current: true, off: null, note: null },
        { id: 'max', label: 'max', current: false, off: 'not on this model', note: null },
      ],
    }),
    item('account', 'Account', { kind: 'choose', verb: 'account', why: 'It has one', choices: [] }),
    item('edit', 'Edit', { kind: 'here' }, { divider: true }),
    item('remove', 'Remove agent', { kind: 'verb', verb: 'remove' }, { danger: true }),
  ]
  async function menu(body: unknown = { items: MENU, why: null }) {
    const page = pane({ [WORKING]: deskWork() }, (path) => (path.endsWith('/menu') ? body : null))
    await page.open('refill-limiter')
    const dialog = page.node.querySelector('.wmenu') as StillElement & {
      open: boolean
      close(): void
    }
    Object.assign(dialog, {
      open: false,
      showModal: () => (dialog.open = true),
      close: () => (dialog.open = false),
    })
    page.it.menu()
    await settled()
    const pick = async (words: string) => {
      click(found(dialog, words))
      await settled()
    }
    return { page, dialog, pick }
  }

  it('is the machine’s own, with what is off and why', async () => {
    const { dialog, page } = await menu()
    expect(page.asked.at(-1)?.path).toBe('/api/agent/parcel-api/refill-limiter/menu')
    const off = dialog.querySelectorAll('button').filter((one) => one.disabled === true)
    expect(off.map((one) => one.textContent)).toEqual(['Changes', 'Start', 'Edit'])
    expect(dialog.textContent).toContain('it is running. n')
    expect(dialog.textContent).toContain('only at the machine')
    // Opening it is this page, so nothing here does that.
    expect(dialog.textContent).not.toContain('whole screen')
  })

  it('closes an agent with what was typed to it, and with nobody else’s', async () => {
    const { page, pick } = await menu()
    const type = (words: string) => {
      page.input.value = words
      page.input.dispatchEvent(new StillEvent('input'))
    }
    type('to one that is closed')
    const under = boxName(keyOf('', WORKING), 'line', 'a.ts:1: ')
    unsentOf(under, () => DEVICE.device).setDraft('of a line of its work', 0)
    await page.open('camera-crash')
    type('to one that stays')
    await page.open('refill-limiter')
    page.it.menu()
    await settled()
    await pick('Remove agent')
    expect(stored.get('tade.next.unsent')).toContain('to one that is closed')
    await pick('Remove agent? Press again')
    expect(page.posts().at(-1)?.path).toBe('/api/act/remove')
    expect(stored.get('tade.next.unsent')).not.toContain('to one that is closed')
    expect(stored.get('tade.next.unsent')).not.toContain('of a line of its work')
    expect(stored.get('tade.next.unsent')).toContain('to one that stays')
  })

  it('goes to what it changed, from the menu and from the head', async () => {
    const changes = item('changes', 'Changes', { kind: 'page', does: 'changes' })
    const { dialog, page } = await menu({ items: [changes], why: null })
    const href = '/?v=changes&j=parcel-api&w=parcel-api/refill-limiter'
    expect(dialog.querySelector('a')?.getAttribute('href')).toBe(href)
    const link = page.node.querySelector('.to-changes')
    expect(link?.getAttribute('href')).toBe(href)
    expect(link?.hidden).toBe(false)
    // Of the agent that is open, and not of the one before it.
    await page.open('camera-crash')
    expect(page.node.querySelector('.to-changes')?.getAttribute('href')).toBe(
      '/?v=changes&j=fieldnotes-ios&w=fieldnotes-ios/camera-crash',
    )
    // A request from outside has no work to show.
    await page.open('refill-limiter', { kind: 'asked' })
    expect(page.node.querySelector('.to-changes')?.hidden).toBe(true)
  })

  it('goes to a terminal where it works, and of another machine to where that is opened', async () => {
    const { page } = await menu()
    const link = () => page.node.querySelectorAll('a').find((one) => one.textContent === 'Shells')
    expect(link()?.getAttribute('href')).toBe(
      '/?v=terminals&j=parcel-api&w=parcel-api/refill-limiter',
    )
    expect(link()?.hidden).toBe(false)
    // Another machine's shells are typed into at that machine.
    await page.open('refill-limiter', { machine: 'attic' })
    expect(link()?.hidden).toBe(false)
    expect(link()?.getAttribute('href')).toBe('/?v=terminals&wm=attic')
    await page.open('refill-limiter', { kind: 'asked' })
    expect(link()?.hidden).toBe(true)
  })

  const items = (dialog: StillElement) =>
    dialog.querySelectorAll('.wmenu-item').map((one) => one.firstElementChild?.textContent)
  const onHead = (node: StillElement) =>
    node.querySelectorAll('.acts > *').map((one) => one.textContent)

  const tabsOf = (node: StillElement) =>
    node.querySelectorAll('.mtabs > *').map((one) => one.textContent)

  it('has one press on its head for the state it is in, where to look as tabs, and the rest in its menu', async () => {
    const upright = await menu()
    // Working: Stop, and never beside where to look.
    expect(onHead(upright.page.node)).toEqual(['Stop'])
    expect(tabsOf(upright.page.node)).toEqual(['Conversation', 'Changes', 'Shells'])
    expect(items(upright.dialog).slice(0, 3)).toEqual(['Done', 'Set aside', 'Changes'])
    expect(items(upright.dialog)).not.toContain('Stop')
  })

  it('has what the line on a phone on its side has no room for, and each once', async () => {
    low = true
    const { page, dialog, pick } = await menu({
      items: [...MENU, item('done', 'Mark finished', { kind: 'verb', verb: 'done' })],
      why: null,
    })
    expect(onHead(page.node)).toEqual(['Stop'])
    expect([...items(dialog)].slice(0, 4)).toEqual(['Changes', 'Shells', 'Done', 'Set aside'])
    expect(items(dialog).filter((one) => one === 'Changes')).toHaveLength(1)
    expect(items(dialog)).not.toContain('Mark finished')
    expect(items(dialog)).toContain('Remove agent')
    const link = dialog.querySelectorAll('a').find((one) => one.textContent === 'Shells')
    expect(link?.getAttribute('href')).toContain('v=terminals')
    await pick('Done')
    expect(page.posts()).toEqual([])
    await pick('Done? Press again')
    expect(page.posts().at(-1)?.path).toBe('/api/act/done')
    expect([dialog.open, page.saidIn('.head-came')]).toEqual([false, 'done'])
  })

  it('has them where the machine’s own is not answered, or is another machine’s', async () => {
    low = true
    const none = await menu({ items: [], why: 'the machine took too long' })
    expect(items(none.dialog)).toEqual(['Changes', 'Shells', 'Done', 'Set aside'])
    expect(none.dialog.textContent).toContain('the machine took too long.')
    const { page, dialog } = none
    await page.open('tax-rounding')
    const more = page.node
      .querySelectorAll('button')
      .find((one) => one.getAttribute('aria-label') === 'More about this agent')
    expect(more?.hidden).toBe(false)
    const before = page.asked.filter((one) => one.path.endsWith('/menu')).length
    page.it.menu()
    await settled()
    expect(items(dialog)[0]).toBe('Changes')
    // Another machine's leads to the words that say where it is opened.
    const there = dialog.querySelectorAll('a').find((one) => one.textContent === 'Shells')
    expect(there?.getAttribute('href')).toMatch(/^\/\?v=terminals&wm=./)
    expect(page.asked.filter((one) => one.path.endsWith('/menu'))).toHaveLength(before)
    low = false
    for (const hear of turned) hear()
    // Upright it still has what its head does not: Set aside and Stop, while it asks.
    expect(more?.hidden).toBe(false)
    expect(onHead(page.node)).toEqual([])
  })

  it('names who its box is to only where the name fits whole, never cut mid-word', async () => {
    const { page } = await menu()
    const box = () =>
      page.node
        .querySelectorAll('textarea, input')
        .map((one) => one.getAttribute('placeholder'))
        .find((one) => one?.startsWith('Message') === true)
    expect(box()).toBe('Message refill-limiter')
    await page.open('refill-limiter', { name: 'away-acting-and-documents' })
    expect(box()).toBe('Message this agent')
  })

  it('has the search too where the name is long, and opens it from there', async () => {
    low = true
    const short = await menu()
    expect(items(short.dialog)).not.toContain('Search this conversation')
    expect(short.page.node.querySelector('.is-long')).toBe(null)
    const { page, dialog, pick } = await menu()
    await page.open('refill-limiter', {
      name: 'the-duo-s-small-screen-on-its-side-gives-the-heading',
    })
    expect(page.node.querySelector('.wtop.is-line.is-long')).not.toBe(null)
    dialog.close()
    page.it.menu()
    await settled()
    expect(page.node.querySelector('.wfind')?.hidden).toBe(true)
    await pick('Search this conversation')
    expect([dialog.open, page.node.querySelector('.wfind')?.hidden]).toEqual([false, false])
  })

  it('is a line on a screen a little taller only while it asks', async () => {
    lowAsked = true
    const { page } = await menu()
    const isLine = () => page.node.querySelector('.wtop.is-line') !== null
    expect(isLine()).toBe(false)
    await page.open('webhook-retries')
    expect([isLine(), page.saidIn('.about summary h2')]).toEqual([true, 'webhook-retries'])
    await page.open('refill-limiter')
    expect([isLine(), page.saidIn('.mh h2')]).toEqual([false, 'refill-limiter'])
    expect(page.node.querySelector('.todo > .todo-list')).not.toBe(null)
    expect(page.node.querySelector('.about > .about-body')).not.toBe(null)
  })

  it('is as it was once the phone is upright again', async () => {
    const { page } = await menu()
    const was = [onHead(page.node), page.saidIn('.mh h2'), page.saidIn('.todo summary')]
    const turn = (is: boolean) => {
      low = is
      for (const hear of turned) hear()
    }
    turn(true)
    expect(onHead(page.node)).toEqual(['Stop'])
    expect(page.saidIn('.wtop .about summary h2')).toBe('refill-limiter')
    expect(page.node.querySelector('.wtop .todo')).not.toBe(null)
    expect(page.node.querySelector('.wtop > .todo-list')).not.toBe(null)
    // One of the two is open over the work, and never both.
    const about = page.node.querySelector('.about') as StillElement
    const todo = page.node.querySelector('.todo') as StillElement
    about.open = true
    about.dispatchEvent(new StillEvent('toggle'))
    todo.open = true
    todo.dispatchEvent(new StillEvent('toggle'))
    expect([about.open, todo.open]).toEqual([false, true])
    turn(false)
    expect([onHead(page.node), page.saidIn('.mh h2'), page.saidIn('.todo summary')]).toEqual(was)
    expect(page.node.querySelector('.wtop .todo')).toBe(null)
    // A request has no line of its own there.
    turn(true)
    await page.open('refill-limiter', { kind: 'asked' })
    expect(page.saidIn('.mh h2')).toBe('refill-limiter')
  })

  it('renames, and picks a level, and closes when it is done', async () => {
    const { dialog, page, pick } = await menu()
    await pick('Rename')
    const input = dialog.querySelector('input') as StillElement
    expect(input.value).toBe('old')
    input.value = ' new name '
    dialog.querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    await settled()
    expect(page.posts().at(-1)).toMatchObject({
      path: '/api/act/rename',
      body: { title: 'new name' },
    })
    expect(dialog.open).toBe(false)
    expect(page.saidIn('.head-came')).toBe('done')
    page.it.menu()
    await settled()
    await pick('Thinking')
    const max = found(dialog, 'max')
    expect(max?.disabled).toBe(true)
    page.answered({ status: 409, body: { error: 'gone', said: 'It said no' } })
    await pick('low')
    expect(page.posts().at(-1)).toMatchObject({ path: '/api/act/thinking', body: { level: 'low' } })
    // Refused: it stays, and says why.
    expect([dialog.open, dialog.querySelector('.wmenu-came')?.textContent]).toEqual([
      true,
      expect.stringContaining('It said no'),
    ])
    await pick('Back')
    await pick('Account')
    expect(dialog.textContent).toContain('It has one.')
  })

  it('asks once more before it closes an agent for good', async () => {
    const { page, pick } = await menu()
    await pick('Remove agent')
    expect(page.posts()).toEqual([])
    await pick('Remove agent? Press again')
    expect(page.posts().at(-1)).toMatchObject({ path: '/api/act/remove', body: { confirm: true } })
  })

  it('says why there is none, and is closed with its agent', async () => {
    const { dialog, page } = await menu({ items: [], why: 'the machine took too long' })
    expect(dialog.textContent).toContain('the machine took too long.')
    await page.open('camera-crash')
    expect(dialog.open).toBe(false)
  })

  it('copies a branch, and says the name where the browser did not let it', async () => {
    const written: string[] = []
    let lets = true
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: async (words: string) => {
          if (!lets) throw new Error('no')
          written.push(words)
        },
      },
    })
    const { dialog, pick } = await menu()
    await pick('Copy branch')
    expect(written).toHaveLength(1)
    expect(dialog.querySelector('.wmenu-came')?.textContent).toBe('Copied.')
    lets = false
    await pick('Copy branch')
    expect(dialog.querySelector('.wmenu-came')?.textContent).toContain('did not let it be copied')
    vi.unstubAllGlobals()
  })
})
