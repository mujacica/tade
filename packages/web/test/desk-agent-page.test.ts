import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { doingOf, shownItems } from '../src/assets/next/agent-head.js'
import { agentHeadRead } from '../src/assets/next/agent-head-later.js'
import { agentItems } from '../src/assets/next/agent-items.js'
import { agentRows } from '../src/assets/next/agent-row.js'
import { everyRow, keyOf } from '../src/assets/next/folds.js'
import { MAYBE_WENT, paneOf } from '../src/assets/next/pane.js'
import { boxName, unsentOf } from '../src/assets/next/unsent.js'
import { applySnapshot, emptyStore } from '../src/assets/store.js'
import { projector } from '../src/reading.ts'
import type { WorkOut } from '../src/work.ts'
import { DeskRecord, deskHelper, deskWork, deskWorkOf } from './desk-work-world.ts'
import { deskInput } from './desk-world.ts'
import { NOW, reach } from './fixtures.ts'

// How its steps and what it is doing are drawn is read the first time an agent is
// opened (`agent-head-later.js`): read here once, as a page that opened one has it.
await agentHeadRead()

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
/** Whether Stop belongs in the phone composer rather than the head. */
let phone = true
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
  phone = true
  turned = []
  Reflect.set(globalThis, 'matchMedia', (query: string) => ({
    get matches() {
      if (query.includes('700px')) return low || lowAsked
      if (query.includes('max-width: 720px')) return phone
      return true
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
  return shownItems(items).map((item) => {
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
      // What it thought is no row, as its lane draws none: it is the line under what it is doing.
      ['calls', 'helper', 'line', 'problem', 'question', 'reply', 'you'].sort(),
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
    // What it was sent is on its lane's band; whose it was, said only of its opening.
    expect(you.querySelector('.you.is-band')).not.toBe(null)
    expect(you.querySelector('.from-tade')?.hidden).toBe(true)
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
      ['/api/pic/0-1?thumb=1', '…/a.png'],
      ['/api/pic/0-3?thumb=1', '…/c.jpg'],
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

  it('that is a run of steps folds as its lane folds it, and a step opens onto what came of it', async () => {
    const { node, rows, item } = kind(await drawn(deskWork()), 'calls')
    const names = () => node.querySelectorAll('.steps-list .ac').length
    expect(item.calls).toHaveLength(5)
    // One grey line of what it did, in its lane's words, with what failed under it.
    expect(node.querySelector('.steps-said')?.textContent).toBe(
      'Read retry.ts and retry.test.ts, searched 1 time, ran 2 commands',
    )
    expect(node.querySelector('.steps-bad')?.textContent).toBe(' · 1 failed')
    expect(node.querySelectorAll('.steps-failed .ac')).toHaveLength(1)
    expect(names()).toBe(0)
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

  it('that is going is the line over the box, with how far it is and what it printed last', async () => {
    const record = deskWork({ going: true })
    record.add({ kind: 'progress', call: 'going', text: 'one\nhalf of it\n', done: 3, of: 9 })
    const events = await eventsOf(record)
    const made = agentItems(events, { working: true })
    // Not a row of its own: its lane says what is going over its box.
    expect(made.items.at(-1)?.kind).toBe('calls')
    expect(shownItems(made.items).at(-1)?.kind).not.toBe('calls')
    // From when the step that is going was called.
    const at = Date.parse(events.findLast((one) => one.kind === 'call')?.at ?? '')
    const said = doingOf(made, events, null, at + 36_000)
    expect(said.what).toMatch(/^Running the tests \(3 of 9\) · 36s$/)
    expect(said.line).toBe('half of it')
  })

  it('that is still being written says what it is about to do, and for how long', async () => {
    const events = await eventsOf(deskWork())
    const made = agentItems(events, { working: true })
    const at = Date.parse(events.at(-1)?.at ?? '')
    const task = {
      doing: { tool: 'edit', about: '', at: '', ok: null, next: 'About to edit a file' },
    }
    const said = doingOf(made, events, task, at + 9_000)
    expect(said.what).toMatch(/^About to edit a file/)
    expect(said.line).toBe('')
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
  const announced: string[] = []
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
    announce: (words: string) => announced.push(words),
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
    announced,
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
    // What it is doing is said once, as its lane says it: the live line at the foot of
    // its work, the last row over its box; its pill says only its state's word.
    expect(page.saidIn('.head-state')).toBe('Working')
    expect(page.saidIn('.ti-doing')).toMatch(/ · \d/)
    expect(page.node.querySelectorAll('.tlist > .ti').at(-1)?.classList.contains('ti-doing')).toBe(
      true,
    )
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
    // Queued work whose task is not on this device: no conversation.
    const queued = {
      kind: 'queue',
      key: '\u001ffieldnotes-ios/later',
      id: 'fieldnotes-ios/later',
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
    // As it opens, not at the interval's first beat: a phone drew an empty band there.
    await settled()
    expect(page.node.querySelector('.tlist')?.textContent).toContain('Told in words')
    vi.advanceTimersByTime(3_000)
    await settled()
    expect(page.node.querySelector('.tlist')?.textContent).toContain('Told in words')
    // Said in what is known of it, never a standing row over its box.
    expect(page.saidIn('.work-quiet')).toBe('')
    expect(page.saidIn('.about-notes')).toContain('not told step by step')
    expect(page.saidIn('.about-notes')).toContain('it says nothing of its own work.')
    // There is nothing to search through.
    page.it.search()
    expect((page.node.querySelector('.wfind') as StillElement).hidden).toBe(true)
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

  it('carries what went with it by the ids `/api/ask/file` gave, handed over first (steerFiles)', async () => {
    const kept = { id: 'c0ffee00c0ffee00c0ffee00' }
    const page = pane({ [WORKING]: deskWork() }, (path) => (path === '/api/ask/file' ? kept : null))
    await page.open('refill-limiter')
    const dock = page.node.querySelector('.dock') as StillElement
    const field = dock.querySelector('.composer') as StillElement
    const writing = field.querySelector('.talk-row') as StillElement
    // Tade's field and writing row; the agent-only actions are in its More menu.
    expect(field.classList.contains('talk-field')).toBe(true)
    expect(writing.querySelector('.talk-clip')?.getAttribute('aria-label')).toBe(
      'Add a picture or a file',
    )
    expect(writing.querySelector('.agent-slash')).toBeNull()
    expect(writing.querySelector('.send-now')).toBeNull()
    expect(field.querySelector('.agent-composer-files')).not.toBeNull()
    // Nothing of what picks one is read until the clip is pressed (`box-clip.js`).
    expect(dock.querySelector('.box-files')).toBeNull()
    const clip = dock.querySelector('.talk-clip') as StillElement
    clip.dispatchEvent(new StillEvent('click'))
    await vi.waitUntil(() => dock.querySelector('input[type=file]') !== null)
    expect(dock.querySelector('.box-files')?.hidden).toBe(true)
    expect(field.querySelector('.agent-composer-files .box-files')).not.toBeNull()
    const picker = dock.querySelector('input[type=file]') as StillElement
    const reader = Reflect.get(globalThis, 'FileReader')
    Reflect.set(
      globalThis,
      'FileReader',
      class {
        result = `data:text/plain;base64,${Buffer.from('trace').toString('base64')}`
        onload: (() => void) | null = null
        readAsDataURL() {
          queueMicrotask(() => this.onload?.())
        }
      },
    )
    try {
      Object.defineProperty(picker, 'files', {
        value: [{ name: 'trace.txt', type: 'text/plain', size: 5 }],
        configurable: true,
      })
      picker.dispatchEvent(new StillEvent('change'))
      await settled()
      expect(dock.querySelector('.box-files .chip-name')?.textContent).toBe('trace.txt')
      await page.send('what does this trace say?')
    } finally {
      Reflect.set(globalThis, 'FileReader', reader)
    }
    const [handed, steered] = page.posts()
    expect(handed?.path).toBe('/api/ask/file')
    expect(handed?.body).toMatchObject({ name: 'trace.txt' })
    expect(steered?.body).toMatchObject({ said: 'what does this trace say?', files: [kept.id] })
    // Gone with the words.
    expect(dock.querySelector('.box-files')?.hidden).toBe(true)
  })

  it('keeps skills and Send now in More, out of the writing row', async () => {
    const page = pane({ [WORKING]: deskWork({ going: true }) }, (path) => {
      if (path.endsWith('/menu')) return { items: [], why: null }
      if (path.endsWith('/skills')) return { skills: [], commands: [], why: null }
      return null
    })
    await page.open('refill-limiter')
    page.input.value = 'read this now'
    page.input.dispatchEvent(new StillEvent('input'))
    page.it.menu()
    await vi.waitUntil(() => doc.querySelector('.agent-actions[open] .action-row') !== null)
    const rows = doc.querySelectorAll('.agent-actions[open] .action-row')
    const named = (word: string) =>
      rows.find((one) => one.querySelector('.action-label')?.textContent === word)
    const skills = named('Skills and commands')
    const now = named('Send now')
    expect(skills?.textContent).toContain('❯')
    expect(now?.textContent).toContain('→')
    expect(now?.getAttribute('title')).toContain('a running command too')
    // StillDOM has no caret API: open from an empty box; the browser walk covers a draft's caret.
    page.input.value = ''
    page.input.dispatchEvent(new StillEvent('input'))
    skills?.click()
    await settled()
    expect(page.input.value).toBe('/')
    await vi.waitUntil(() => page.asked.some((one) => one.path.endsWith('/skills')))
    expect(page.node.querySelector('.dock .trigger')).not.toBeNull()
    const writing = page.node.querySelector('.composer .talk-row') as StillElement
    expect(writing.querySelector('.agent-slash')).toBeNull()
    expect(writing.querySelector('.send-now')).toBeNull()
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

  it('walks what this agent was sent with ↑ and ↓, and back to what was typed', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const key = (name: string, over: object = {}) =>
      page.input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: name, ...over }))
    await page.send('use the other one')
    page.input.value = 'half'
    page.input.dispatchEvent(new StillEvent('input'))
    Object.assign(page.input, { selectionStart: 0, selectionEnd: 0 })
    // Newest first: what was sent from here, then what its record says it was sent.
    key('ArrowUp')
    expect(page.input.value).toBe('use the other one')
    key('ArrowUp')
    expect(page.input.value).toBe('Go on')
    key('ArrowUp')
    expect(page.input.value).toBe('Can you keep the change small?')
    key('ArrowDown')
    key('ArrowDown')
    expect(page.input.value).toBe('use the other one')
    key('ArrowDown')
    expect(page.input.value).toBe('half')
    // ctrl+r searches it, and enter sends what it found.
    key('r', { ctrlKey: true })
    for (const letter of 'small') key(letter)
    expect(page.input.value).toBe('Can you keep the change small?')
    expect(page.saidIn('.said-search')).toContain('search: small')
    key('Enter')
    await settled()
    expect(page.posts().at(-1)?.body).toMatchObject({ said: 'Can you keep the change small?' })
    // Another agent's box never offers what this one was sent.
    await page.open('camera-crash')
    page.input.value = ''
    key('ArrowUp')
    expect(page.input.value).not.toBe('use the other one')
  })

  it('sends it to be read now on ctrl+enter or ctrl+s, as its lane in the window does', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const key = (name: string, over: object = {}) =>
      page.input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: name, ...over }))
    const typed = (words: string) => {
      page.input.value = words
      page.input.dispatchEvent(new StillEvent('input'))
    }
    typed('stop that')
    key('Enter', { ctrlKey: true })
    await settled()
    expect(page.posts().at(-1)?.body).toMatchObject({ said: 'stop that', now: true })
    typed('and this')
    key('s', { ctrlKey: true })
    await settled()
    expect(page.posts().at(-1)?.body).toMatchObject({ said: 'and this', now: true })
    // Enter, at the turn's next boundary: no `now`.
    await page.send('then that')
    expect(page.posts().at(-1)?.body).not.toHaveProperty('now')
  })

  it('with nothing typed, has it read now on ctrl+enter or ctrl+s what it was told and has not read yet', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const key = (name: string, over: object = {}) =>
      page.input.dispatchEvent(Object.assign(new StillEvent('keydown'), { key: name, ...over }))
    const before = page.posts().length
    key('Enter', { ctrlKey: true })
    await settled()
    expect(page.posts().length).toBe(before + 1)
    expect(page.posts().at(-1)?.path).toBe('/api/act/hurry')
    expect(page.posts().at(-1)?.body).not.toHaveProperty('said')
    key('s', { ctrlKey: true })
    await settled()
    expect(page.posts().at(-1)?.path).toBe('/api/act/hurry')
    // Enter on an empty box still sends nothing.
    const after = page.posts().length
    key('Enter')
    await settled()
    expect(page.posts().length).toBe(after)
  })

  it('says its keys where somebody asks: on its send press and to a screen reader', async () => {
    const page = pane({ [WORKING]: deskWork() })
    await page.open('refill-limiter')
    const send = page.node.querySelector('.dock button[type="submit"]') as StillElement
    expect(send.getAttribute('title')).toBe(
      'Send (Enter) · read it now, stopping its turn (Ctrl+Enter or Ctrl+S) · new line (Shift+Enter)',
    )
    expect(page.input.getAttribute('aria-keyshortcuts')).toBe('Enter Control+Enter Control+S')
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
    const last = await open()
    expect(last.input.value).toBe('half a thou')
  })

  it('has what was said of a line after it, for that agent, and sends nothing', async () => {
    const page = await open()
    type(page, 'half a thou\n')
    page.it.put(keyOf(WORKING), 'src/a.ts:12: Why this?')
    expect(page.input.value).toBe('half a thou\nsrc/a.ts:12: Why this?')
    // One that is not open has it once it is.
    page.it.put(keyOf('fieldnotes-ios/camera-crash'), 'src/b.ts:3: And this?')
    expect(page.input.value).toBe('half a thou\nsrc/a.ts:12: Why this?')
    await page.open('camera-crash')
    expect(page.input.value).toBe('src/b.ts:3: And this?')
    expect(page.posts()).toEqual([])
    // In a browser that keeps nothing too, while the page is open.
    full = true
    page.it.put(keyOf('fieldnotes-ios/camera-crash'), 'src/b.ts:4: This?')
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
    tell('tade.next.sizes')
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
      // The message box is its own.
      expect(two.page.input.value).toBe('')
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
    page.it.menu()
    await settled()
    const dialog = doc.querySelector('.agent-actions[open]') as StillElement
    const followup = () => doc.querySelector('.wmenu[open]') as StillElement
    const pick = async (words: string) => {
      const press = doc
        .querySelectorAll('dialog[open] button')
        .find(
          (one) => (one.querySelector('.action-label')?.textContent ?? one.textContent) === words,
        )
      if (!press) throw new Error(`No ${words} in the open menu or follow-up`)
      press.click()
      await settled()
    }
    return { page, dialog, followup, pick }
  }

  it('is the machine’s own, with what is off and why', async () => {
    const { dialog, page } = await menu()
    expect(page.asked.at(-1)?.path).toBe('/api/agent/parcel-api/refill-limiter/menu')
    const off = dialog.querySelectorAll('[aria-disabled="true"] .action-label')
    expect(off.map((one) => one.textContent)).toEqual(['Start', 'Changes', 'Edit'])
    expect(dialog.textContent).toContain('n · it is running')
    expect(dialog.querySelectorAll('.action-value').map((one) => one.textContent)).toContain('high')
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
    const under = boxName(keyOf(WORKING), 'line', 'a.ts:1: ')
    unsentOf(under, () => DEVICE.device).setDraft('of a line of its work', 0)
    await page.open('camera-crash')
    type('to one that stays')
    await page.open('refill-limiter')
    page.it.menu()
    await settled()
    await pick('Remove agent')
    expect(stored.get('tade.next.unsent')).toContain('to one that is closed')
    await pick('Remove agent')
    expect(page.posts().at(-1)?.path).toBe('/api/act/remove')
    expect(stored.get('tade.next.unsent')).not.toContain('to one that is closed')
    expect(stored.get('tade.next.unsent')).not.toContain('of a line of its work')
    expect(stored.get('tade.next.unsent')).toContain('to one that stays')
  })

  it('goes to what it changed, from the menu and from the head', async () => {
    const changes = item('changes', 'Changes', { kind: 'page', does: 'changes' })
    const { dialog, page } = await menu({ items: [changes], why: null })
    const href = '/?v=changes&j=parcel-api&w=parcel-api/refill-limiter'
    const inMenu = dialog.querySelectorAll('a').find((one) => one.textContent === 'Changes')
    expect(inMenu?.getAttribute('href')).toBe(href)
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

  it('opens its dev server in a tab of its own, at its preview', async () => {
    // `previews.ts`: the port in the address, the task's two parts encoded, and
    // a new tab with no opener, so the Desk stays where it was.
    const preview = item(
      'preview:5173',
      'Open preview',
      { kind: 'page', does: 'preview', port: 5173 },
      { note: ':5173' },
    )
    const { dialog } = await menu({ items: [preview], why: null })
    const link = dialog
      .querySelectorAll('a')
      .find((one) => one.textContent?.includes('Open preview'))
    expect(link?.getAttribute('href')).toBe('/p/parcel-api/refill-limiter/5173/')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(dialog.textContent).toContain(':5173')
  })

  it('goes to what happened to it, on its Timeline, from its menu', async () => {
    const { page, dialog } = await menu()
    const link = () => dialog.querySelectorAll('a').find((one) => one.textContent === 'Timeline')
    // The window has no tab for it, so it is in the menu and not among the tabs.
    expect(page.node.querySelector('.mtabs .to-timeline')).toBe(null)
    expect(link()?.getAttribute('href')).toBe(
      '/?v=timeline&j=parcel-api&w=parcel-api/refill-limiter',
    )
    await page.open('camera-crash')
    page.it.menu()
    await settled()
    expect(link()?.getAttribute('href')).toBe(
      '/?v=timeline&j=fieldnotes-ios&w=fieldnotes-ios/camera-crash',
    )
  })

  it('goes to a terminal where it works', async () => {
    const { page } = await menu()
    const link = () => page.node.querySelectorAll('a').find((one) => one.textContent === 'terminal')
    expect(link()?.getAttribute('href')).toBe(
      '/?v=terminals&j=parcel-api&w=parcel-api/refill-limiter',
    )
    expect(link()?.hidden).toBe(false)
    await page.open('refill-limiter', { kind: 'asked' })
    expect(link()?.hidden).toBe(true)
  })

  const items = (dialog: StillElement) =>
    dialog.querySelectorAll('.action-label').map((one) => one.textContent)

  it('offers composer actions only while its field can take words', async () => {
    const page = pane({ [WORKING]: deskWork() }, (path) =>
      path.endsWith('/menu') ? { items: [], why: null } : null,
    )
    const task = rowNamed('refill-limiter').task
    await page.open('refill-limiter', {
      task: { ...task, can: [], cannot: [{ verb: 'steer', why: 'it is asleep' }] },
    })
    page.it.menu()
    await settled()
    const dialog = doc.querySelector('.agent-actions[open]') as StillElement
    expect(items(dialog)).not.toContain('Skills and commands')
    expect(items(dialog)).not.toContain('Send now')
  })
  const onHead = (node: StillElement) =>
    node.querySelectorAll('.acts > *').map((one) => one.textContent)
  const onDock = (node: StillElement) =>
    node.querySelectorAll('.agent-dock-stop > .head-primary').map((one) => one.textContent)

  const tabsOf = (node: StillElement) =>
    node.querySelectorAll('.mtabs > .tree-tab').map((one) => one.textContent)

  it('has one press on its head for the state it is in, where to look as tabs, and the rest in its menu', async () => {
    const upright = await menu()
    // Working: Stop is in the phone composer, never beside where to look.
    expect(onHead(upright.page.node)).toEqual([])
    expect(onDock(upright.page.node)).toEqual(['Stop'])
    // Named and grouped as the window's pane names its tabs.
    expect(tabsOf(upright.page.node)).toEqual(['agent', 'terminal', 'actions'])
    expect(items(upright.dialog).slice(0, 4)).toEqual(['Start', 'Done', 'Set aside', 'Changes'])
    expect(items(upright.dialog)).not.toContain('Stop')
  })

  it('keeps Stop in the composer at laptop width too', async () => {
    phone = false
    const { page } = await menu()
    expect(onHead(page.node)).toEqual([])
    expect(onDock(page.node)).toEqual(['Stop'])
  })

  it('has what the line on a phone on its side has no room for, and each once', async () => {
    low = true
    const { page, dialog, pick } = await menu({
      items: [...MENU, item('done', 'Mark finished', { kind: 'verb', verb: 'done' })],
      why: null,
    })
    expect(onHead(page.node)).toEqual([])
    expect(onDock(page.node)).toEqual(['Stop'])
    expect(items(dialog).slice(0, 4)).toEqual(['Start', 'Mark finished', 'Set aside', 'Changes'])
    expect(items(dialog).filter((one) => one === 'Changes')).toHaveLength(1)
    expect(items(dialog)).not.toContain('Done')
    expect(items(dialog)).toContain('Remove agent')
    const link = dialog.querySelectorAll('a').find((one) => one.textContent === 'terminal')
    expect(link?.getAttribute('href')).toContain('v=terminals')
    // One press, as the window marks it finished in one keypress: no confirm.
    await pick('Mark finished')
    expect(doc.querySelector('.confirm[open]')).toBeNull()
    expect(page.posts().at(-1)?.path).toBe('/api/act/done')
    expect([dialog.open, page.saidIn('.head-came')]).toEqual([false, 'done'])
  })

  it('has them where the machine’s own is not answered', async () => {
    low = true
    const none = await menu({ items: [], why: 'the machine took too long' })
    expect(items(none.dialog)).toEqual([
      'Done',
      'Set aside',
      'terminal',
      'actions',
      'Timeline',
      'Skills and commands',
    ])
    expect(none.dialog.textContent).toContain('the machine took too long')
    low = false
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
    short.page.it.menu() // dismiss before opening the other fixture
    const { page, dialog, pick } = await menu()
    await page.open('refill-limiter', {
      name: 'the-duo-s-small-screen-on-its-side-gives-the-heading',
    })
    expect(page.node.querySelector('.wtop.is-line.is-long')).not.toBe(null)
    page.it.menu() // close the list that was read for its earlier header
    page.it.menu()
    await settled()
    expect(page.node.querySelector('.wfind')?.hidden).toBe(true)
    await pick('Search this conversation')
    expect([dialog.open, page.node.querySelector('.wfind')?.hidden]).toEqual([false, false])
  })

  // The Duo's screens: under the top bar and the strip its pane was 360px, and two
  // lines of head, the tabs and the box left an agent that asked nothing 44px of work.
  it('is a line on a screen up to 700px high, whether or not it asks', async () => {
    lowAsked = true
    const { page } = await menu()
    const isLine = () => page.node.querySelector('.wtop.is-line') !== null
    expect(isLine()).toBe(true)
    await page.open('webhook-retries')
    expect([isLine(), page.saidIn('.about summary h2')]).toEqual([true, 'webhook-retries'])
    await page.open('refill-limiter')
    expect([isLine(), page.saidIn('.about summary h2')]).toEqual([true, 'refill-limiter'])
    expect(page.node.querySelector('.wtop > .todo-list')).not.toBe(null)
  })

  // browser-desk.ts's 'held' at duo-large and phone-side: the title went into the
  // fold a queued task hides, and the page was left with no top heading.
  it('keeps a queued task’s title in its head on such a screen, never in the hidden fold', async () => {
    low = true
    const { page } = await menu()
    await page.open('refill-limiter', { queued: { state: { kind: 'waiting', on: [] } } })
    expect(page.node.querySelector('.wtop.is-line')).toBe(null)
    expect(page.saidIn('.mh h2')).toBe('refill-limiter')
  })

  it('has its head over the work on a screen taller than that', async () => {
    const { page } = await menu()
    expect(page.node.querySelector('.wtop.is-line')).toBe(null)
    expect(page.saidIn('.mh h2')).toBe('refill-limiter')
    expect(page.node.querySelector('.todo > .todo-list')).not.toBe(null)
    expect(page.node.querySelector('.about > .about-body')).not.toBe(null)
  })

  it('is as it was once the phone is upright again', async () => {
    const { page } = await menu()
    const was = [
      onHead(page.node),
      onDock(page.node),
      page.saidIn('.mh h2'),
      page.saidIn('.todo summary'),
    ]
    const turn = (is: boolean) => {
      low = is
      for (const hear of turned) hear()
    }
    turn(true)
    expect(onHead(page.node)).toEqual([])
    expect(onDock(page.node)).toEqual(['Stop'])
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
    expect([
      onHead(page.node),
      onDock(page.node),
      page.saidIn('.mh h2'),
      page.saidIn('.todo summary'),
    ]).toEqual(was)
    expect(page.node.querySelector('.wtop .todo')).toBe(null)
    // A request has no line of its own there.
    turn(true)
    await page.open('refill-limiter', { kind: 'asked' })
    expect(page.saidIn('.mh h2')).toBe('refill-limiter')
  })

  it('renames, and picks a level, and closes when it is done', async () => {
    const { followup, page, pick } = await menu()
    await pick('Rename')
    const rename = followup()
    const input = rename.querySelector('input') as StillElement
    expect(input.value).toBe('old')
    input.value = ' new name '
    rename.querySelector('form')?.dispatchEvent(new StillEvent('submit'))
    await settled()
    expect(page.posts().at(-1)).toMatchObject({
      path: '/api/act/rename',
      body: { title: 'new name' },
    })
    expect(rename.open).toBe(false)
    expect(page.saidIn('.head-came')).toBe('done')
    page.it.menu()
    await settled()
    await pick('Thinking')
    const dialog = followup()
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
    await pick('Close')
    page.it.menu()
    await settled()
    await pick('Account')
    expect(followup().textContent).toContain('It has one.')
  })

  it('asks once more before it closes an agent for good, saying it is not finished', async () => {
    const { page, pick } = await menu()
    await pick('Remove agent')
    expect(page.posts()).toEqual([])
    await pick('Remove agent')
    expect(page.posts().at(-1)).toMatchObject({ path: '/api/act/remove', body: { confirm: true } })
  })

  it('says why there is none, and is closed with its agent', async () => {
    const { dialog, page } = await menu({ items: [], why: 'the machine took too long' })
    expect(dialog.textContent).toContain('the machine took too long')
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
    const { page, pick } = await menu()
    await pick('Copy branch')
    expect(written).toHaveLength(1)
    expect(page.announced.at(-1)).toBe('Copied.')
    lets = false
    page.it.menu()
    await settled()
    await pick('Copy branch')
    expect(page.announced.at(-1)).toContain('did not let it be copied')
    vi.unstubAllGlobals()
  })
})
