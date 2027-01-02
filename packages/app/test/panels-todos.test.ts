import type { Todo, TodoWork } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { drawPanel } from '../src/panels/context.ts'
import { todoChoices, todosClick, todosKey, todosPanel } from '../src/panels/todos/state.ts'
import { context, plainRows } from './settings-panel.ts'

// The to-do panel: moving, narrowing, widening the scope, and the tick it
// hands the window to write.

const workOf = (task: string, stage: TodoWork['stage'], built: boolean): TodoWork => ({
  task,
  project: task.split('/')[0] ?? task,
  asked: `do ${task}`,
  by: 'you',
  at: '2026-09-13T13:00:00.000Z',
  stage,
  finished: null,
  tested: null,
  reviewed: null,
  built,
})
const item = (
  task: string,
  over: Partial<Todo> = {},
  stage: TodoWork['stage'] = 'finished',
  built = true,
): Todo => ({
  id: task,
  kind: 'asked',
  asked: `do ${task}`,
  by: 'you',
  at: '2026-12-30T09:00:00.000Z',
  said: null,
  project: task.split('/')[0] ?? task,
  projects: [task.split('/')[0] ?? task],
  work: [workOf(task, stage, built)],
  followUps: [],
  until: null,
  confirmed: null,
  ...over,
})

const items = [
  item('app/login'),
  item('app/signup', { confirmed: { at: '2026-12-30T10:00:00.000Z', by: 'you' } }),
  item('shop/refunds', {}, 'working'),
]

describe('the to-do panel', () => {
  it('says what closed projects left out and calls asked work waiting to start', () => {
    const now = Date.parse('2026-12-30T09:00:00.000Z')
    const empty = plainRows(
      drawPanel(
        todosPanel('all'),
        context({ todos: { items: [], now, talks: [], over: null, reading: false, leftOut: 2 } }),
      ).panel,
    ).join('\n')
    expect(empty).toContain('Nothing else asked for here.')
    expect(empty).toContain('2 to-dos left out in closed projects')

    const waiting = plainRows(
      drawPanel(
        todosPanel('all'),
        context({
          todos: {
            items: [item('open/wait', {}, 'asked')],
            now,
            talks: [],
            over: null,
            reading: false,
            leftOut: 0,
          },
        }),
      ).panel,
    ).join('\n')
    expect(waiting).toContain('waiting to start')
    expect(waiting).not.toContain('Working')
  })

  it('brings back what a removal kept, by ctrl+b or its button, and only where there is some', () => {
    const work = {
      ...workOf('app/gone', 'removed', false),
      kept: { files: 1, commits: 0, bytes: 9 },
    }
    const list = [item('app/gone', { work: [work] }), item('app/login')]
    expect(todosKey(todosPanel(), 'ctrl+b', '', list)).toMatchObject({
      submit: true,
      choice: 'back:0',
    })
    expect(todosClick(todosPanel(), 'back:0', list)).toMatchObject({ choice: 'back:0' })
    expect(todosClick(todosPanel(), 'back:1', list).submit).toBeFalsy()
  })

  it('opens on the project, and tab widens it to the group and then everything', () => {
    let panel = todosPanel()
    expect(panel.scope).toBe('project')
    for (const scope of ['group', 'all', 'project']) {
      const next = todosKey(panel, 'tab', '', items).panel
      expect(next?.kind === 'todos' && next.scope).toBe(scope)
      if (next?.kind === 'todos') panel = next
    }
  })

  it('narrows by what is typed, and shift+tab leaves only what is not confirmed', () => {
    const typed = todosKey(todosPanel(), undefined, 'refund', items).panel
    expect(typed?.kind === 'todos' && todoChoices(items, typed).map((one) => one.id)).toEqual([
      'shop/refunds',
    ])
    const open = todosKey(todosPanel(), 'shift+tab', '', items).panel
    expect(open?.kind === 'todos' && todoChoices(items, open).map((one) => one.id)).toEqual([
      'app/login',
      'shop/refunds',
    ])
  })

  it('hands the tick of the row it is on to the window, and holds still while it is written', () => {
    const down = todosKey(todosPanel(), 'down', '', items).panel
    if (down?.kind !== 'todos') throw new Error('no panel')
    const ticked = todosKey(down, 'space', ' ', items)
    expect(ticked.submit).toBe(true)
    expect(ticked.choice).toBe('tick:1')
    if (ticked.panel?.kind !== 'todos') throw new Error('no panel')
    expect(ticked.panel.busy).toBe(true)
    expect(todosKey(ticked.panel, 'space', ' ', items).submit).toBe(false)
  })

  it('ticks a box that was clicked, and closes on escape or Close', () => {
    expect(todosClick(todosPanel(), 'tick:2', items).choice).toBe('tick:2')
    expect(todosClick(todosPanel(), 'tick:9', items).submit).toBe(false)
    expect(todosKey(todosPanel(), 'escape', '', items).panel).toBeNull()
    expect(todosClick(todosPanel(), 'close', items).panel).toBeNull()
    const scoped = todosClick(todosPanel(), 'scope:all', items).panel
    expect(scoped?.kind === 'todos' && scoped.scope).toBe('all')
  })

  it('adds what was typed from the row under what it narrows to, spaces and all', () => {
    let panel = todosPanel()
    for (const [key, data] of [
      [undefined, 'call'],
      ['space', ' '],
      [undefined, 'shop'],
    ] as const) {
      const next = todosKey(panel, key, data, items)
      expect(next.submit).toBe(false)
      if (next.panel?.kind === 'todos') panel = next.panel
    }
    expect(panel.query).toBe('call shop')
    expect(todosKey(panel, 'enter', '', items)).toMatchObject({ submit: true, choice: 'add' })
    expect(todosClick(todosPanel(), 'add', items).submit).toBe(false)
  })
})

describe('the list of every to-do', () => {
  const now = Date.parse('2026-12-31T09:00:00.000Z')
  const mine = item('call', { kind: 'yours', projects: [], project: '', work: [] })
  const every = [...items, mine]
  const talks = [
    { id: '@tade', name: 'Tade', projects: ['app'] },
    { id: 'northwind', name: 'Northwind', projects: ['shop'] },
  ]
  const by = { now, talks }
  const view = { items: every, now, talks, over: null, reading: false, leftOut: 0 }
  type Every = ReturnType<typeof todosPanel>
  const panelOf = (outcome: ReturnType<typeof todosKey>): Every => {
    if (outcome.panel?.kind !== 'todos') throw new Error('no panel')
    return outcome.panel
  }
  const press = (panel: Every, ...keys: string[]) =>
    keys.reduce((was, key) => panelOf(todosKey(was, key, '', every, by)), panel)
  const click = (panel: Every, ...controls: string[]) =>
    controls.reduce((was, control) => panelOf(todosClick(was, control, every, by)), panel)
  const ids = (panel: Every) => todoChoices(every, panel, by).map((one) => one.id)
  const text = (panel: Every, over: Partial<typeof view> = {}) =>
    plainRows(drawPanel(panel, context({ todos: { ...view, ...over } })).panel).join('\n')

  it('folds what is done until it is pressed or a filter finds it', () => {
    const all = todosPanel('all')
    expect(ids(all)).toEqual(['app/login', 'shop/refunds', 'call'])
    expect(text(all)).toContain('▸ Done 1')
    expect(ids(press(all, 'ctrl+d'))).toContain('app/signup')
    expect(ids(click(all, 'done'))).toContain('app/signup')
    expect(ids(panelOf(todosKey(all, undefined, 'signup', every, by)))).toEqual(['app/signup'])
  })

  it('filters by where it stands, its project and whose list, by key and by press', () => {
    const all = todosPanel('all')
    const open = press(all, 'ctrl+s', 'down', 'enter')
    expect(open).toMatchObject({ part: 'open', picking: null })
    expect(press(open, 'shift+tab').part).toBe('')
    // Every project, app, shop, No project.
    const shop = click(all, 'filter:project', 'pick:2')
    expect(ids(shop)).toEqual(['shop/refunds'])
    expect(ids(click(all, 'filter:project', 'pick:3'))).toEqual(['call'])
    const northwind = press(all, 'ctrl+o', 'down', 'down', 'space')
    expect(northwind.whose).toBe('northwind')
    expect(ids(northwind)).toEqual(['shop/refunds'])
  })

  it('leaves the options by escape or the same press, with nothing changed', () => {
    const picking = press(todosPanel('all'), 'ctrl+p')
    expect(picking.picking).toBe('project')
    expect(press(picking, 'escape')).toMatchObject({ picking: null, project: '' })
    expect(click(picking, 'filter:project').picking).toBeNull()
  })

  it('says how many were found or that nothing matches, and clears them all at once', () => {
    const shop = click(todosPanel('all'), 'filter:project', 'pick:2')
    expect(text(shop)).toContain('1 found')
    const none = { ...shop, query: 'nowhere' }
    expect(text(none)).toContain('Nothing on this list matches.')
    // And on a narrow window the way out of it is still whole.
    const narrow = plainRows(drawPanel(none, context({ width: 60, todos: view })).panel).join('\n')
    expect(narrow).toContain('Nothing on this list matches.')
    expect(narrow).toContain('Clear the filter')
    for (const clear of [press(none, 'ctrl+u'), click(none, 'clear')])
      expect(clear).toMatchObject({ query: '', part: '', project: '', whose: '' })
    expect(text(todosPanel('all'))).not.toContain('found')
  })

  it('offers whose list only where there are several orchestrators', () => {
    const one = { now, talks: [] }
    const key = todosKey(todosPanel('all'), 'ctrl+o', '', every, one)
    expect(panelOf(key).picking).toBeNull()
    expect(text(todosPanel('all'), { talks: [] })).not.toContain('Every orchestrator')
    expect(text(todosPanel('all'))).toContain('Every orchestrator')
  })

  it('has the filters only on the list of every one, and drops them with its scope', () => {
    expect(press(todosPanel('project'), 'ctrl+p').picking).toBeNull()
    expect(press(todosPanel('all', 'northwind'), 'ctrl+p').picking).toBeNull()
    const shop = click(todosPanel('all'), 'filter:project', 'pick:2')
    expect(press(shop, 'tab')).toMatchObject({ scope: 'project', project: '' })
  })
})
