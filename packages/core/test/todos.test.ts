import { describe, expect, it } from 'vitest'
import type { TadeEvent } from '../src/events.ts'
import {
  TODO_READS,
  todoAskedBy,
  todoMarks,
  todoOpen,
  todosFrom,
  todosIn,
  todoTitle,
} from '../src/todos.ts'

// The to-do list is a fold over the journal: every piece of work asked for is
// an item, every stage after it a line Tade already wrote, and the person's
// tick the one line that is theirs.

let seq = 0
const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 9, minute)).toISOString()
const line = (
  type: string,
  task: string | null,
  minute: number,
  detail: Record<string, unknown> = {},
): TadeEvent =>
  ({
    seq: ++seq,
    ts: at(minute),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

describe('todosFrom', () => {
  it('makes one item per piece of work asked for, newest first, in the words it was asked in', () => {
    const items = todosFrom([
      line('task_created', 'app/login', 0, {
        intent_spoken: 'Fix the login\nit drops the session',
      }),
      line('task_created', 'shop/refunds', 5, { intent_spoken: 'Refunds', by: 'orchestrator' }),
    ])
    expect(items.map((one) => one.task)).toEqual(['shop/refunds', 'app/login'])
    expect(items[1]?.asked).toBe('Fix the login\nit drops the session')
    expect(items[1]?.project).toBe('app')
    expect(todoTitle(items[1] ?? ({} as never))).toBe('Fix the login')
    expect(todoAskedBy(items[0] ?? ({} as never))).toBe('orchestrator')
    expect(items.every((one) => one.stage === 'asked' && one.confirmed === null)).toBe(true)
  })

  it('follows the work through working, finished, tested and merged, saying only what is so', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, { intent_spoken: 'Fix it' }),
      line('run_started', 'app/login', 1),
      line('check_ran', 'app/login', 2, { check: 'tests', state: 'failed' }),
      line('check_ran', 'app/login', 3, { check: 'tests', state: 'passed' }),
      line('check_ran', 'app/login', 3, { check: 'types', state: 'passed' }),
      line('task_done', 'app/login', 4, { by: 'agent', summary: 'fixed' }),
      line('review_settled', 'app/login', 5, { state: 'merged', url: 'https://x/1' }),
    ])
    expect(item?.stage).toBe('finished')
    expect(item?.finished).toEqual({ at: at(4), by: 'agent', summary: 'fixed' })
    expect(item?.tested).toBe('passed')
    expect(item?.reviewed).toEqual({ state: 'merged', url: 'https://x/1' })
    expect(item && todoMarks(item)).toEqual(['finished', 'tested', 'merged'])
    // Merged and green is not the person saying it is what they wanted.
    expect(item?.confirmed).toBeNull()
    expect(item && todoOpen(item)).toBe(true)
  })

  it('reads a check run in a shared checkout by whose it says it was', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('check_ran', null, 1, { by: 'app/login', check: 'tests', state: 'failed' }),
    ])
    expect(item?.tested).toBe('failed')
    expect(item && todoMarks(item)).toContain('checks red')
  })

  it('never calls work tested that no check ran on', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('check_ran', 'app/login', 1, { check: 'tests', state: 'skipped' }),
    ])
    expect(item?.tested).toBeNull()
  })

  it('takes the tick from the person, and back when the work starts again', () => {
    const ticked = [
      line('task_created', 'app/login', 0, {}),
      line('task_done', 'app/login', 1, { by: 'agent' }),
      line('todo_confirmed', 'app/login', 2, { confirmed: true, by: 'you' }),
    ]
    expect(todosFrom(ticked)[0]?.confirmed).toEqual({ at: at(2), by: 'you' })
    expect(todoOpen(todosFrom(ticked)[0] ?? ({} as never))).toBe(false)
    const again = [...ticked, line('run_started', 'app/login', 3)]
    expect(todosFrom(again)[0]?.confirmed).toBeNull()
    expect(todosFrom(again)[0]?.stage).toBe('working')
    const untick = [...ticked, line('todo_confirmed', 'app/login', 4, { confirmed: false })]
    expect(todosFrom(untick)[0]?.confirmed).toBeNull()
  })

  it('keeps removed work on the list as removed, and not open', () => {
    const [item] = todosFrom([
      line('task_created', 'app/login', 0, {}),
      line('task_removed', 'app/login', 1, {}),
    ])
    expect(item?.stage).toBe('removed')
    expect(item && todoOpen(item)).toBe(false)
  })

  it('leaves out a proposal nobody started, and lists it once it runs', () => {
    const made = line('task_created', 'app/ci-red', 0, { proposed: true, title: 'CI red' })
    expect(todosFrom([made])).toEqual([])
    expect(todosFrom([made, line('run_started', 'app/ci-red', 1)])).toHaveLength(1)
  })

  it('ignores lines about work it has no item for, and lines with no task', () => {
    expect(
      todosFrom([
        line('task_done', 'app/old', 0, {}),
        line('todo_confirmed', 'app/old', 1, {}),
        line('check_ran', null, 2, { by: 'unknown' }),
      ]),
    ).toEqual([])
  })

  it('reads every kind of line it folds, so a caller asking TODO_READS misses nothing', () => {
    for (const type of ['task_created', 'run_started', 'task_done', 'todo_confirmed'])
      expect(TODO_READS).toContain(type)
  })
})

describe('todosIn', () => {
  it('is every item for null, and those in the projects named otherwise', () => {
    const items = todosFrom([
      line('task_created', 'app/a', 0, {}),
      line('task_created', 'shop/b', 1, {}),
      line('task_created', 'docs/c', 2, {}),
    ])
    expect(todosIn(items, null)).toHaveLength(3)
    expect(todosIn(items, new Set(['app', 'shop'])).map((one) => one.task)).toEqual([
      'shop/b',
      'app/a',
    ])
  })
})
