import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StillDocument, type StillElement, StillEvent } from '../scripts/still-dom.ts'
import { HOME, pathOf, placeOf } from '../src/assets/next/place.js'
import { projectsOfTalk, todoList, todosFor, todosScreen } from '../src/assets/next/todos.js'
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
  ...over,
})
const TODOS = [
  item('ledger/refunds'),
  item('tides/maps', { marks: ['removed', 'not built'] }),
  item('ledger/old', { open: false, confirmed: true, marks: ['finished', 'confirmed'] }),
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
afterEach(() => vi.unstubAllGlobals())

const settled = async () => {
  for (let n = 0; n < 40; n += 1) await Promise.resolve()
}

function page(machine = 'here') {
  const asked: { method: string; path: string; body?: Record<string, unknown> }[] = []
  const ctx = {
    ask: async (method: string, path: string, body?: Record<string, unknown>) => {
      asked.push({ method, path, ...(body ? { body } : {}) })
      if (method === 'POST') return { status: 200, body: { did: true, said: 'Ticked off.' } }
      return { status: 200, body: { todos: TODOS, left: 0, why: null } }
    },
    now: () => now,
    paint: () => {},
    revOf: () => 3,
    sentence: () => 'no',
    announce: vi.fn(),
    rows: () => [{ id: 'ledger/refunds' }],
    place: () => ({ ...HOME, machine }),
  }
  return { ctx, asked }
}
const words = (node: unknown) =>
  ((node as StillElement).querySelectorAll('.todo-w') as StillElement[]).map(
    (one) => one.children[0]?.textContent,
  )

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
  it('says what was asked and how far it got, hides what is done, and ticks as the person', async () => {
    const { ctx, asked } = page()
    const list = todoList(ctx)
    list.update(['ledger'])
    await settled()
    list.update(['ledger'])
    expect(words(list.node)).toEqual(['do ledger/refunds'])
    const node = list.node as StillElement
    expect(node.querySelector('.todo-s')?.textContent).toMatch(/^working · \d+ (min|h)$/)
    expect(node.querySelector('.todo-w')?.getAttribute('href')).toContain('ledger/refunds')
    const more = node.querySelector('.todos-more') as StillElement
    expect(more.textContent).toBe('Show 1 done')
    more.dispatchEvent(new StillEvent('click'))
    list.update(['ledger'])
    expect(words(list.node)).toEqual(['do ledger/refunds', 'do ledger/old'])
    node.querySelector('input')?.dispatchEvent(new StillEvent('change'))
    await settled()
    expect(asked.find((one) => one.method === 'POST')).toMatchObject({
      path: '/api/act/todo',
      body: { item: 'ledger/refunds', confirmed: true, was: 'r-ledger/refunds', machine: 'here' },
    })
    expect(ctx.announce).toHaveBeenCalledWith('Ticked off.')
  })

  it('is headed by its orchestrator, with how many are open', async () => {
    const { ctx } = page()
    const make = (tag: string) => doc.createElement(tag)
    const shell = { node: make('div'), col: make('div'), title: make('h2'), sub: make('span') }
    const screen = todosScreen(ctx, shell)
    const view = { store: { you: { talks: TALKS } }, place: { ...HOME, at: 'northwind' } }
    screen.update(view)
    await settled()
    screen.update(view)
    expect(shell.title.textContent).toBe('To-do · Northwind')
    expect(shell.sub.textContent).toBe('1 open')
  })

  it('never draws this machine’s list as another’s', () => {
    const { ctx, asked } = page('build-box')
    const list = todoList(ctx)
    list.update(null)
    expect(words(list.node)).toEqual([])
    expect((list.node as StillElement).textContent).toContain('is read on it')
    expect(asked).toEqual([])
  })
})
