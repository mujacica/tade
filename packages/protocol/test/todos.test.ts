import { describe, expect, it } from 'vitest'
import {
  fitTodosSaid,
  TODOS_READ_PAGE,
  type TodoSaid,
  TodosSaid,
  todosAskOf,
} from '../src/todos.ts'

const row = (n: number): TodoSaid => ({
  task: `demo/todo-${n}`,
  project: 'demo',
  asked: 'x'.repeat(240),
  at: '2026-12-31T09:00:00.000Z',
  marks: ['asked'],
  open: true,
  confirmed: false,
  rev: `r${n}`,
})

const bytes = (body: string) => new TextEncoder().encode(JSON.stringify(body)).length

describe('a to-do list read', () => {
  it('shortens a page to fit a frame and moves next back to the rows kept', () => {
    const all = Array.from({ length: TODOS_READ_PAGE }, (_, n) => row(n))
    const fitted = fitTodosSaid(
      { todos: all, all: all.length, from: 0, next: null, why: null },
      2_000,
    )
    expect(fitted.todos.length).toBeLessThan(all.length)
    expect(fitted.todos.length).toBeGreaterThan(0)
    expect(fitted.next).toBe(fitted.todos.length)
    expect(fitted.all).toBe(all.length)
    expect(bytes(JSON.stringify(fitted))).toBeLessThanOrEqual(2_000)
    expect(TodosSaid.parse(fitted)).toEqual(fitted)
  })

  it('says where a later page starts and that the last page has no next', () => {
    const all = Array.from({ length: TODOS_READ_PAGE + 3 }, (_, n) => row(n))
    const page = (from: number) =>
      fitTodosSaid(
        {
          todos: all.slice(from, from + TODOS_READ_PAGE),
          all: all.length,
          from,
          next: null,
          why: null,
        },
        56 * 1024,
      )
    expect(page(0).next).toBe(TODOS_READ_PAGE)
    expect(page(TODOS_READ_PAGE)).toMatchObject({ from: TODOS_READ_PAGE, next: null })
    expect(page(TODOS_READ_PAGE).todos).toHaveLength(3)
  })
})

describe('asking a Tade for each to-do’s part of the list', () => {
  const ask = (query: string, name = 'todos') => ({ name, task: 'here', n: null, query })

  it('asks it only for a device whose hello reads it, whatever the device wrote', () => {
    expect(todosAskOf(ask('from=40'), true).query).toBe('from=40&parts=1')
    expect(todosAskOf(ask('from=40'), false)).toEqual(ask('from=40'))
    expect(todosAskOf(ask('from=40&parts=1'), false).query).toBe('from=40')
    expect(todosAskOf(ask('parts=0&parts=1'), true).query).toBe('parts=1')
  })

  it('leaves every other read as it came', () => {
    expect(todosAskOf(ask('parts=1', 'documents'), false)).toEqual(ask('parts=1', 'documents'))
  })
})
