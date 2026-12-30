import type { Todo } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { todoChoices, todosClick, todosKey, todosPanel } from '../src/panels/todos/state.ts'

// The to-do panel: moving, narrowing, widening the scope, and the tick it
// hands the window to write.

const item = (task: string, over: Partial<Todo> = {}): Todo => ({
  task,
  project: task.split('/')[0] ?? task,
  asked: `do ${task}`,
  by: 'you',
  at: '2026-12-30T09:00:00.000Z',
  stage: 'finished',
  finished: null,
  tested: null,
  reviewed: null,
  built: true,
  confirmed: null,
  ...over,
})

const items = [
  item('app/login'),
  item('app/signup', { confirmed: { at: '2026-12-30T10:00:00.000Z', by: 'you' } }),
  item('shop/refunds', { stage: 'working' }),
]

describe('the to-do panel', () => {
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
    expect(typed?.kind === 'todos' && todoChoices(items, typed).map((one) => one.task)).toEqual([
      'shop/refunds',
    ])
    const open = todosKey(todosPanel(), 'shift+tab', '', items).panel
    expect(open?.kind === 'todos' && todoChoices(items, open).map((one) => one.task)).toEqual([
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
})
