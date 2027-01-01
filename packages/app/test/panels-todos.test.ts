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
        context({ todos: { items: [], now, over: null, reading: false, leftOut: 2 } }),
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
