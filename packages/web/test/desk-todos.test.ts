import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { agentsSideOf, agentsView } from '../src/assets/next/agents.js'
import { onMachine } from '../src/assets/next/machine-at.js'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import { everyTodoCount } from '../src/assets/next/todo-read.js'
import { leftSaid, siftTodos } from '../src/assets/next/todo-sift.js'
import { backAt, standsSaid, wordsSplit } from '../src/assets/next/todo-words.js'
import { projectsOfTalk, todoList, todosFor, todosScreen } from '../src/assets/next/todos.js'
import { emptyStore } from '../src/assets/store.js'
import type { TodoOut } from '../src/todos.ts'

// The to-do list on the Desk (30 Dec: "it is not in the UI? lets add them in the UI"): beside an
// orchestrator's agents over the projects that are its, and in a project's side over that one.

let now = Date.parse('2026-12-30T12:00:00Z')
const item = (task: string, over: Partial<TodoOut> = {}): TodoOut => ({
  task,
  project: task.split('/')[0] ?? '',
  asked: `do ${task}`,
  at: '2026-12-30T11:00:00.000Z',
  marks: ['working'],
  open: true,
  confirmed: false,
  rev: `r-${task}`,
  kind: 'asked',
  part: over.open === false ? 'done' : 'working',
  projects: [task.split('/')[0] ?? ''],
  with: null,
  until: null,
  asks: null,
  ...over,
})
const TODOS = [
  item('ledger/refunds'),
  item('tides/maps', { marks: ['removed', 'not built'] }),
  item('ledger/old', { open: false, confirmed: true, marks: ['finished', 'confirmed'] }),
]
const PARTS = [
  { id: 'look', label: 'For you to look at' },
  { id: 'working', label: 'Working' },
  { id: 'done', label: 'Done' },
]
const TALKS = [
  { id: null, name: 'Tade', projects: ['notebook'] },
  { id: 'northwind', name: 'Northwind', projects: ['ledger'] },
]

let doc: StillDocument
beforeEach(() => {
  // The page keeps its last answer: each test is later than it stands.
  now += 60_000
  doc = new StillDocument()
  vi.stubGlobal('document', doc)
})
afterEach(async () => {
  // The side reads its extensions' sections lazily, and draws them in this document.
  await vi.dynamicImportSettled()
  vi.unstubAllGlobals()
})

const settled = async () => {
  for (let n = 0; n < 40; n += 1) await Promise.resolve()
}

function page(
  machine = 'here',
  place: object = {},
  todos = TODOS,
  one?: object,
  over: { left?: number; leftOut?: number; status?: number; why?: 'off' | null } = {},
) {
  const asked: { method: string; path: string; body?: Record<string, unknown> }[] = []
  let painted = 0
  const ctx = {
    ask: async (method: string, path: string, body?: Record<string, unknown>) => {
      asked.push({ method, path, ...(body ? { body } : {}) })
      if (method === 'POST') return { status: 200, body: { did: true, said: 'Ticked off.' } }
      const status = over.status ?? 200
      return status === 200
        ? {
            status,
            body: {
              todos,
              parts: PARTS,
              left: over.left ?? 0,
              ...(over.leftOut === undefined ? {} : { leftOut: over.leftOut }),
              one,
              why: over.why ?? null,
            },
          }
        : { status, body: null }
    },
    now: () => now,
    paint: () => {
      painted += 1
    },
    revOf: () => 3,
    sentence: () => 'no',
    announce: vi.fn(),
    rows: () => [{ id: 'ledger/refunds' }],
    place: () => ({ ...HOME, machine, ...place }),
    session: () => ({ acts: { steer: true } }),
  }
  return { ctx, asked, painted: () => painted }
}
const words = (node: unknown) =>
  ((node as StillElement).querySelectorAll('.todo-w') as StillElement[]).map(
    (one) => one.children[0]?.textContent,
  )

function sideOf(ctx: unknown) {
  const side = agentsSideOf(ctx)
  const view = agentsView(emptyStore(), [], 'ledger', HOME, now)
  if (view === null) throw new Error('no project side')
  side.update(view)
  const node = side.node as StillElement
  const section = node.querySelector('[data-section="todos"]')
  const head = section?.querySelector('.sb-h')
  if (section === null || head === null || head === undefined) throw new Error('no to-do heading')
  return { side, view, section, head, count: () => head.querySelector('.sb-n')?.textContent ?? '' }
}

describe('whose items a list holds', () => {
  it('is its projects’ alone, open ones apart from what is over', () => {
    expect(todosFor(TODOS, ['ledger'])).toEqual({ open: [TODOS[0]], over: [TODOS[2]] })
    expect(todosFor(TODOS, null).open).toHaveLength(2)
  })

  it('is an orchestrator’s own projects, and every one where there is one orchestrator', () => {
    expect(projectsOfTalk(TALKS, 'northwind')).toEqual(['ledger'])
    expect(projectsOfTalk(TALKS, '')).toEqual(['notebook'])
    expect(projectsOfTalk(TALKS, 'gone')).toEqual([])
    expect(projectsOfTalk([], '')).toBeNull()
  })

  it('has an address of its own, by the orchestrator', () => {
    const at = { ...HOME, view: 'todos', at: 'northwind' }
    expect(placeOf(pathOf(at).slice(1))).toMatchObject({ view: 'todos', at: 'northwind' })
  })
})

describe('the list', () => {
  it('says what was asked and where it stands, opens the to-do and no agent, and ticks', async () => {
    const { ctx, asked } = page()
    const list = todoList(ctx)
    list.update('ledger')
    await settled()
    list.update('ledger')
    expect(words(list.node)).toEqual(['do ledger/refunds'])
    const node = list.node as StillElement
    expect(node.querySelector('.todo-s')?.textContent).toMatch(/^Working · /)
    const href = node.querySelector('.todo-w')?.getAttribute('href') ?? ''
    expect(placeOf(href.slice(1))).toMatchObject({
      view: 'todos',
      item: 'ledger/refunds',
      task: null,
    })
    node.querySelector('input')?.dispatchEvent(new StillEvent('change'))
    await settled()
    expect(asked.find((one) => one.method === 'POST')).toMatchObject({
      path: '/api/act/todo',
      body: { item: 'ledger/refunds', confirmed: true, was: 'r-ledger/refunds', machine: 'here' },
    })
    expect(ctx.announce).toHaveBeenCalledWith('Ticked off.')
  })

  it('is by part, each with its count, what is done folded', async () => {
    const { ctx } = page('here', { view: 'todos', at: 'northwind' })
    const { screen, shell, view } = screenOf(ctx, { at: 'northwind' })
    screen.update(view)
    await settled()
    screen.update(view)
    expect(shell.title.textContent).toBe('To-do')
    expect(shell.sub.textContent).toBe('Northwind · 1 open')
    const parts = (screen.node as StillElement).querySelectorAll('.td-part-h')
    expect(parts.map((one) => one.textContent)).toEqual(['›Working1', '›Done1'])
    expect(parts.map((one) => one.getAttribute('aria-expanded'))).toEqual(['true', 'false'])
    expect(words(screen.node)).toEqual(['do ledger/refunds'])
  })

  it('shows the one the address names beside it, with what came of it', async () => {
    const work = (task: string, stage: string) => ({
      ...{ task, project: 'ledger', stage, summary: '', tested: null, reviewed: null, from: null },
    })
    const one = {
      ...item('ledger/refunds'),
      words: 'Refund twice',
      by: 'you',
      said: { at: '2026-12-30T11:00:00.000Z', words: 'Refund twice, please' },
      work: [work('ledger/refunds', 'working'), work('ledger/refunds-2', 'finished')],
      followUps: [work('ledger/tests', 'finished')],
      names: '(to-do ledger/refunds)',
    }
    const at = { view: 'todos', at: 'p:ledger', item: 'ledger/refunds' }
    const { ctx, asked } = page('here', at, TODOS, one)
    const { screen, view } = screenOf(ctx, at)
    screen.update(view)
    await settled()
    screen.update(view)
    expect(asked[0]?.path).toBe('/api/todos?item=ledger%2Frefunds')
    const node = screen.node as StillElement
    expect(node.querySelector('.td-title')?.textContent).toBe('Refund twice')
    expect(node.querySelector('.td-came')?.textContent).toContain('1 of 2 finished')
    expect(node.querySelector('.td-follow')?.textContent).toContain('ledger')
    expect(node.querySelectorAll('.td-work')).toHaveLength(3)
  })

  it('says the closed-project count on an aggregate, not as a project’s global count', async () => {
    const { ctx } = page('here', {}, TODOS, undefined, { leftOut: 2 })
    const list = todoList(ctx)
    list.update('ledger')
    await settled()
    expect((list.node as StillElement).textContent).not.toContain('left out in closed projects')

    const whole = page('here', { view: 'todos', at: '' }, [], undefined, { leftOut: 2 })
    const { screen, view } = screenOf(whole.ctx, { at: '' })
    view.store.you.talks = []
    screen.update(view)
    await settled()
    screen.update(view)
    expect((screen.node as StillElement).textContent).toContain(
      '2 to-dos left out in closed projects',
    )

    now += 60_000
    const none = page('here', { view: 'todos', at: '' }, [], undefined, { leftOut: 0 })
    const empty = screenOf(none.ctx, { at: '' })
    empty.view.store.you.talks = []
    empty.screen.update(empty.view)
    await settled()
    empty.screen.update(empty.view)
    expect((empty.screen.node as StillElement).textContent).not.toContain('0 to-dos left out')
  })

  it('never draws this machine’s list as another’s', () => {
    const { ctx, asked } = page('build-box')
    const list = todoList(ctx)
    list.update('ledger')
    expect(words(list.node)).toEqual([])
    expect((list.node as StillElement).textContent).toContain('is read on it')
    expect(asked).toEqual([])
  })
})

describe('every to-do on this machine', () => {
  const EVERY = { view: 'todos', at: '*' }
  const own = { projects: [], project: '', part: 'yours' as const, marks: ['yours'] }
  const MIXED = [
    ...TODOS,
    item('notebook/index', { asked: 'Index the pages', part: 'look', marks: ['finished'] }),
    item('todo:milk', { ...own, asked: 'Buy milk' }),
    item('todo:call', { ...own, asked: 'Call the bank', with: 'northwind' }),
  ]
  const ids = (sift: object | null, talks = TALKS) =>
    siftTodos(MIXED, sift, talks, now).map((one) => one.task)

  it('has an address no orchestrator has, which keeps its filter with one open or none', () => {
    const sift = { q: 'pay twice', project: 'ledger', part: 'open', whose: '@tade' }
    for (const open of [null, 'ledger/refunds']) {
      const at = { ...HOME, ...EVERY, sift, item: open }
      expect(placeOf(pathOf(at).slice(1))).toEqual(at)
    }
    expect(pathOf({ ...HOME, ...EVERY })).toBe('/?v=todos&at=*')
    expect(placeOf('?v=todos&at=*')).not.toHaveProperty('sift')
  })

  it('leaves every other list’s address as it was, a filter in it read by none', () => {
    const was = '/?v=todos&at=p:api&i=api/alert-keys-removal-query'
    const place = placeOf(was.slice(1))
    expect(place).toMatchObject({ at: 'p:api', item: 'api/alert-keys-removal-query' })
    expect(pathOf(place)).toBe(was)
    expect(placeOf('?v=todos&at=p:api&q=x')).not.toHaveProperty('sift')
  })

  it('is this machine’s, whichever one it is opened from', () => {
    const there = { ...HOME, view: 'agents', machine: 'build-box' }
    expect(onMachine({ ...HOME, ...EVERY }, there).machine).toBe('here')
    expect(onMachine({ ...HOME, view: 'todos', at: 'p:ledger' }, there).machine).toBe('build-box')
  })

  it('is narrowed by words, project, where it stands and whose it is', () => {
    expect(ids(null)).toHaveLength(MIXED.length)
    expect(ids({ q: 'PAGES index' })).toEqual(['notebook/index'])
    expect(ids({ q: 'ledger' })).toEqual(['ledger/refunds', 'ledger/old'])
    expect(ids({ project: 'ledger', part: 'open' })).toEqual(['ledger/refunds'])
    expect(ids({ project: '@none' })).toEqual(['todo:milk', 'todo:call'])
    expect(ids({ part: 'look' })).toEqual(['notebook/index'])
    expect(ids({ whose: 'northwind' })).toEqual(['ledger/refunds', 'ledger/old', 'todo:call'])
    expect(ids({ whose: '@tade' })).toEqual(['notebook/index', 'todo:milk'])
    // A link from a machine with several, read on one with a single orchestrator.
    expect(ids({ whose: 'northwind' }, [])).toHaveLength(MIXED.length)
    expect(ids({ whose: 'gone' })).toEqual([])
  })

  async function shown(over: object, answer: object = {}, todos = MIXED) {
    // Later than the last answer stands, so each is read anew.
    now += 60_000
    const at = { ...EVERY, ...over }
    const { ctx } = page('here', at, todos, undefined, answer)
    const go = vi.fn()
    Object.assign(ctx, { go })
    const made = screenOf(ctx, at)
    made.screen.update(made.view)
    await settled()
    made.screen.update(made.view)
    return { ...made, go, node: made.screen.node as StillElement }
  }

  it('lists them all, and opening one keeps the filter', async () => {
    const all = await shown({})
    expect(all.shell.sub.textContent).toBe('5 open')
    expect(all.node.querySelector('.td-found')?.hidden).toBe(true)
    const { node } = await shown({ sift: { q: 'refunds' } })
    expect(words(node)).toEqual(['do ledger/refunds'])
    expect(node.querySelector('.td-found')?.textContent).toContain('1 found')
    const href = node.querySelector('.todo-w')?.getAttribute('href') ?? ''
    expect(placeOf(href.slice(1))).toMatchObject({
      at: '*',
      item: 'ledger/refunds',
      sift: { q: 'refunds' },
    })
  })

  it('offers whose list only where there are several orchestrators', async () => {
    const { node, screen, view } = await shown({})
    const whose = node.querySelector('.td-sift [aria-label="Orchestrator"]') as StillElement
    expect(whose.hidden).toBe(false)
    expect(whose.children.map((one) => one.getAttribute('value'))).toEqual([
      '',
      '@tade',
      'northwind',
    ])
    screen.update({ ...view, store: { ...view.store, you: { talks: [] } } })
    expect(whose.hidden).toBe(true)
  })

  it('opens what is done where a filter found it there', async () => {
    const { node } = await shown({ sift: { part: 'done' } })
    expect(words(node)).toEqual(['do ledger/old'])
  })

  it('says nothing matches, and clears the filter', async () => {
    const { node, go } = await shown({ sift: { q: 'nowhere', project: 'ledger' } })
    expect(words(node)).toEqual([])
    const found = node.querySelector('.td-found') as StillElement
    expect(found.textContent).toContain('Nothing on this list matches.')
    found.querySelector('button')?.dispatchEvent(new StillEvent('click'))
    expect(go).toHaveBeenCalledWith(expect.objectContaining({ at: '*', sift: null }), 'replace')
  })

  it('puts what is picked in the address at once, and what is typed once it rests', async () => {
    const { node, go } = await shown({ sift: { part: 'open' } })
    const project = node.querySelector('.td-sift [aria-label="Project"]') as StillElement
    project.value = 'ledger'
    project.dispatchEvent(new StillEvent('change'))
    expect(go).toHaveBeenLastCalledWith(
      expect.objectContaining({ sift: { part: 'open', project: 'ledger' } }),
      'replace',
    )
    const typed = node.querySelector('.td-sift input') as StillElement
    typed.value = 'refund'
    typed.dispatchEvent(new StillEvent('input'))
    expect(go).toHaveBeenCalledTimes(1)
    await expect.poll(() => go.mock.calls.length).toBe(2)
    expect(go.mock.lastCall?.[0]).toMatchObject({ sift: { q: 'refund', part: 'open' } })
  })

  it('never says it looked through what was not sent', async () => {
    const { node } = await shown({ sift: { q: 'nowhere' } }, { left: 40 })
    expect(node.textContent).toContain('40 more are not on this page and were not')
    expect(leftSaid(1, null)).toBe('1 more is not on this page.')
    expect(leftSaid(0, null)).toBe('')
    // Cut off among the open ones, the count is the least there are.
    const open = MIXED.filter((one) => one.open)
    const cut = await shown({}, { left: 40 }, open)
    expect(cut.shell.sub.textContent).toBe('≥5 open')
  })

  it('has no filter on a project’s or an orchestrator’s list', async () => {
    const { node } = await shown({ at: 'p:ledger' })
    expect(node.querySelector('.td-sift')?.hidden).toBe(true)
  })

  it('is counted beside its name over every project, and not where that is a guess', async () => {
    const counted = async (todos: typeof TODOS, over = {}, machine = 'here') => {
      now += 60_000
      const { ctx } = page(machine, {}, todos, undefined, over)
      everyTodoCount(ctx)
      await settled()
      return everyTodoCount(ctx)
    }
    const open = MIXED.filter((one) => one.open)
    expect(await counted(MIXED)).toBe(5)
    expect(await counted(MIXED, { left: 9 })).toBe(5)
    expect(await counted(open, { left: 9 })).toBeNull()
    expect(await counted(MIXED, { status: 500 })).toBeNull()
    expect(await counted(MIXED, { why: 'off' })).toBeNull()
    expect(await counted(MIXED, {}, 'build-box')).toBeNull()
  })
})

describe('the open count beside the side heading', () => {
  it('is there while folded, and opening the list shares its one read', async () => {
    const { ctx, asked, painted } = page()
    const { side, view, section, head, count } = sideOf(ctx)
    const reads = () => asked.filter((one) => one.method === 'GET' && one.path === '/api/todos')
    expect(head.getAttribute('aria-expanded')).toBe('false')
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('1')
    expect(reads()).toHaveLength(1)
    side.update(view)
    expect(reads()).toHaveLength(1)

    head.dispatchEvent(new StillEvent('click'))
    await expect.poll(() => section.querySelector('.todos') !== null).toBe(true)
    side.update(view)
    expect(head.getAttribute('aria-expanded')).toBe('true')
    expect(count()).toBe('1')
    expect(reads()).toHaveLength(1)
  })

  it('drops the count when the open to-do is ticked', async () => {
    const todos = [...TODOS]
    const { ctx, asked, painted } = page('here', {}, todos)
    const { side, view, section, head, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('1')
    head.dispatchEvent(new StillEvent('click'))
    await expect.poll(() => section.querySelector('.todo input') !== null).toBe(true)
    const box = section.querySelector('.todo input')
    if (box === null) throw new Error('no open to-do to tick')
    todos[0] = item('ledger/refunds', {
      open: false,
      confirmed: true,
      marks: ['finished', 'confirmed'],
    })
    box.dispatchEvent(new StillEvent('change'))
    await expect.poll(painted).toBe(2)
    side.update(view)
    expect(count()).toBe('')
    expect(asked.filter((one) => one.method === 'POST')).toHaveLength(1)
    expect(asked.filter((one) => one.method === 'GET' && one.path === '/api/todos')).toHaveLength(2)
  })

  it('counts one added since the last answer', async () => {
    const todos = [...TODOS]
    const { ctx, asked, painted } = page('here', {}, todos)
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('1')
    todos.push(item('ledger/new'))
    now += 5_000
    side.update(view)
    await expect.poll(painted).toBe(2)
    side.update(view)
    expect(count()).toBe('2')
    expect(asked.filter((one) => one.path === '/api/todos')).toHaveLength(2)
  })

  it('draws no nought when none is open', async () => {
    const { ctx, painted } = page('here', {}, TODOS.slice(2))
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('')
  })

  it('draws nothing when the list could not be read', async () => {
    const { ctx, painted } = page('here', {}, TODOS, undefined, { status: 500 })
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('')
  })

  it('draws nothing when this Tade keeps no to-do list', async () => {
    const { ctx, painted } = page('here', {}, TODOS, undefined, { why: 'off' })
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('')
  })

  it('counts every open one where the rows left over are all over', async () => {
    const rows = [...TODOS.filter((one) => one.open), ...TODOS.filter((one) => !one.open)]
    expect(rows.at(-1)?.open).toBe(false)
    const { ctx, painted } = page('here', {}, rows, undefined, { left: 3_378 })
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    const open = rows.filter((one) => one.open && one.projects.includes(view.project)).length
    expect(open).toBeGreaterThan(0)
    expect(count()).toBe(String(open))
  })

  it('never counts an answer whose rows left over may be open', async () => {
    const some = TODOS.filter((one) => one.open).slice(0, 1)
    const { ctx, asked, painted } = page('here', {}, some, undefined, { left: 1 })
    const { side, view, count } = sideOf(ctx)
    await expect.poll(painted).toBe(1)
    side.update(view)
    expect(count()).toBe('')
    expect(asked.filter((one) => one.path === '/api/todos')).toHaveLength(1)
  })

  it('draws nothing and reads nothing for another machine', () => {
    const { ctx, asked, painted } = page('build-box')
    const { side, view, count } = sideOf(ctx)
    side.update(view)
    expect(count()).toBe('')
    expect(asked.filter((one) => one.path === '/api/todos')).toEqual([])
    expect(painted()).toBe(0)
  })
})

describe('what is said of one', () => {
  const at = new Date(2026, 11, 30, 12).getTime()
  const said = (over: Partial<TodoOut>) => standsSaid(item('ledger/a', over), at)

  it('is where it stands, and a reminder that came due first of all', () => {
    expect(said({ confirmed: true }).said).toBe('Done')
    expect(said({ kind: 'yours', marks: ['yours'] }).said).toBe('Yours, no agent')
    expect(said({ until: new Date(2026, 11, 31, 9).getTime() }).said).toBe('Back tomorrow 09:00')
    const due = new Date(2026, 11, 30, 9).getTime()
    expect(said({ kind: 'yours', until: due })).toEqual({
      said: 'Reminder, due today 09:00',
      tone: 'need',
    })
    expect(said({ marks: ['stopped'] }).tone).toBe('fail')
  })

  it('comes back at nine tomorrow, and never on the Monday it already is', () => {
    expect(new Date(backAt('morning', at))).toEqual(new Date(2026, 11, 31, 9))
    expect(new Date(backAt('monday', at))).toEqual(new Date(2027, 0, 4, 9))
    expect(new Date(backAt('monday', new Date(2027, 0, 4, 12).getTime()))).toEqual(
      new Date(2027, 0, 11, 9),
    )
    expect(backAt('hour', at)).toBe(at + 3_600_000)
  })

  it('is headed by its first line, a long one cut and whole below', () => {
    expect(wordsSplit('One\ntwo\nthree')).toEqual({ title: 'One', rest: 'two\nthree' })
    const long = wordsSplit('x'.repeat(300))
    expect(long.title).toHaveLength(200)
    expect(long.rest).toHaveLength(300)
  })
})

function screenOf(ctx: unknown, at: object) {
  const make = (tag: string) => doc.createElement(tag)
  const shell = {
    node: make('div'),
    scroll: make('div'),
    acts: make('div'),
    title: make('h2'),
    sub: make('span'),
  }
  shell.node.append(shell.scroll)
  const screen = todosScreen(ctx, shell)
  const view = {
    store: { ...emptyStore(), you: { talks: TALKS } },
    place: { ...HOME, view: 'todos', ...at },
    now,
  }
  return { screen, shell, view }
}
