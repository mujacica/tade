import { describe, expect, it } from 'vitest'
import {
  fitTodosSaid,
  TODO_RESULT_SAID,
  TODO_WORK_SAID,
  TODOS_READ_PAGE,
  TodoSaid,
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

  it('asks what came of each only where the hello reads it, beside or without the part', () => {
    expect(todosAskOf(ask('from=0'), false, true).query).toBe('from=0&work=1')
    expect(todosAskOf(ask('from=0'), true, true).query).toBe('from=0&parts=1&work=1')
    expect(todosAskOf(ask('from=0&work=1&parts=1'), true, false).query).toBe('from=0&parts=1')
    expect(todosAskOf(ask('from=0&work=1'), false, false).query).toBe('from=0')
  })

  it('asks what a removal kept only beside what came of each, where the hello reads both', () => {
    expect(todosAskOf(ask('from=0'), false, true, true).query).toBe('from=0&work=1&kept=1')
    expect(todosAskOf(ask('from=0&kept=1'), false, true, false).query).toBe('from=0&work=1')
    expect(todosAskOf(ask('from=0&kept=1'), false, false, true).query).toBe('from=0')
  })

  it('asks the closed-project count only where the hello reads it', () => {
    expect(todosAskOf(ask('from=0'), false, false, false, true).query).toBe('from=0&leftOut=1')
    expect(todosAskOf(ask('from=0&leftOut=1'), false, false, false, false).query).toBe('from=0')
    expect(
      TodosSaid.parse({ todos: [], all: 0, from: 0, next: null, leftOut: 2, why: null }),
    ).toMatchObject({ leftOut: 2 })
  })

  it('leaves every other read as it came', () => {
    expect(todosAskOf(ask('parts=1', 'documents'), false)).toEqual(ask('parts=1', 'documents'))
  })
})

describe('what came of one to-do, fitted to a frame', () => {
  const work = (n: number) => ({
    task: `demo/work-${n}`,
    project: 'demo',
    stage: 'finished' as const,
    summary: 's'.repeat(TODO_RESULT_SAID),
    tested: 'passed' as const,
    reviewed: { state: 'merged', url: `https://example.com/pull/${n}` },
    from: null,
  })
  const big: TodoSaid = {
    ...row(0),
    work: Array.from({ length: TODO_WORK_SAID }, (_, n) => work(n)),
    followUps: Array.from({ length: TODO_WORK_SAID }, (_, n) => work(100 + n)),
    until: null,
  }

  it('parses a row that says its work, follow-ups and time, and one that says none', () => {
    expect(TodoSaid.parse(big)).toEqual(big)
    expect(TodoSaid.parse(row(1))).toEqual(row(1))
    expect(() => TodoSaid.parse({ ...big, work: [{ ...work(0), stage: 'gone' }] })).toThrow()
    const kept = { ...big, work: [{ ...work(0), kept: '1 commit' }] }
    expect(TodoSaid.parse(kept)).toEqual(kept)
  })

  it('says less of it where one row alone is too long, the follow-ups first, never losing the row', () => {
    const page = (most: number) =>
      fitTodosSaid({ todos: [big], all: 1, from: 0, next: null, why: null }, most)
    const quiet = page(22_000)
    expect(bytes(JSON.stringify(quiet))).toBeLessThanOrEqual(22_000)
    expect(quiet.todos[0]?.followUps?.every((one) => one.summary === '')).toBe(true)
    expect(quiet.todos[0]?.work?.some((one) => one.summary !== '')).toBe(true)
    const tight = page(3_000)
    expect(bytes(JSON.stringify(tight))).toBeLessThanOrEqual(3_000)
    expect(tight.todos[0]?.task).toBe('demo/todo-0')
    expect(tight.todos[0]?.work?.length).toBeLessThan(TODO_WORK_SAID)
    expect(TodosSaid.parse(tight)).toEqual(tight)
  })
})
