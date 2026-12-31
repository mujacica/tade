import type { Todo, TodoWork } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { PLAIN } from '../../src/skin.ts'
import { NO_POINTER } from '../../src/ui.ts'
import { renderSidebar } from '../../src/view/sidebar.ts'
import { base, frame } from '../screens/scenarios/fixtures.ts'

// TO-DO down the side: what is still open of what was asked for in the project in front, each
// with the box that is the person's, folded until it is opened.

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
  at: '2026-09-13T13:00:00.000Z',
  said: null,
  project: 'checkout',
  projects: ['checkout'],
  work: [workOf(task, stage, built)],
  followUps: [],
  until: null,
  confirmed: null,
  ...over,
})
const side = (todos: Todo[] | null, opened: string[]) =>
  renderSidebar({ ...base(), opened }, frame({ todos }), 44, 60, PLAIN, NO_POINTER)

describe('the side’s to-do list', () => {
  it('is folded with its count, and opened, a row each with a box that ticks it', () => {
    const todos = Array.from({ length: 7 }, (_, n) => item(`checkout/t${n}`))
    const shut = side(todos, []).rows.join('\n')
    expect(shut).toMatch(/▸ TO-DO \(7\)/)
    expect(shut).not.toContain('do checkout/t0')
    const open = side(todos, ['todos'])
    const text = open.rows.join('\n')
    expect(text).toContain('□ do checkout/t0')
    expect(text).toContain('+ 2 more')
    const names = open.hits.flatMap((hit) =>
      hit.target.kind === 'action' ? [hit.target.name] : [],
    )
    expect(names).toContain('todo-tick:checkout/t0')
    expect(names).toContain('todos')
  })

  it('says a request whose task was removed with nothing built, and when nothing is open', () => {
    const gone = item('checkout/gone', {}, 'removed', false)
    expect(side([gone], ['todos']).rows.join('\n')).toContain('not built')
    expect(side([], ['todos']).rows.join('\n')).toContain('nothing open')
  })

  it('has its heading before it is read, so nothing under it moves as it arrives', () => {
    const row = (todos: Todo[] | null) =>
      side(todos, []).rows.findIndex((one) => one.includes('SMART QUEUE'))
    expect(side(null, []).rows.join('\n')).toContain('▸ TO-DO ')
    expect(row(null)).toBe(row([item('checkout/a')]))
  })
})
