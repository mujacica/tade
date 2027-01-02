import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import type { TodosAway, TodosJob } from '../src/journal-away.ts'
import { addTodo, readTodos } from '../src/todos.ts'
import { TodosHeld } from '../src/todos-held.ts'

// The to-dos are a fold over every line of theirs there is, and the side, the
// rail, the panel, a page and a device each ask for them every few seconds.
// What is counted here is how many times that fold is asked for.

function held(until: number | null = null) {
  const jobs: TodosJob[] = []
  const fold = async (job: TodosJob): Promise<TodosAway> => {
    jobs.push(job)
    return { items: [], until }
  }
  return { jobs, held: new TodosHeld(fold) }
}

it('folds once for everybody who asks, until a line of theirs is written', async () => {
  const { jobs, held: todos } = held()
  const first = await todos.read([], 1_000)
  const [second, third] = await Promise.all([todos.read([], 6_000), todos.read([], 11_000)])
  expect(second).toBe(first)
  expect(third).toBe(first)
  expect(jobs).toHaveLength(1)

  todos.heard({ type: 'output' })
  await todos.read([], 12_000)
  expect(jobs).toHaveLength(1)

  todos.heard({ type: 'task_created' })
  await todos.read([], 13_000)
  expect(jobs).toHaveLength(2)
})

it('folds again once a gate lets go by itself, and where another gate looks', async () => {
  const { jobs, held: todos } = held(5_000)
  await todos.read([], 1_000)
  await todos.read([], 4_999)
  expect(jobs).toHaveLength(1)
  await todos.read([], 5_000)
  expect(jobs).toHaveLength(2)
  await todos.read([['app', 'done-gate']], 1_000)
  expect(jobs).toHaveLength(3)
})

it('asks again after a fold that failed', async () => {
  let asked = 0
  const todos = new TodosHeld(async () => {
    asked++
    if (asked === 1) throw new Error('no thread')
    return { items: [], until: null }
  })
  await expect(todos.read([], 1)).rejects.toThrow('no thread')
  expect(await todos.read([], 2)).toEqual([])
})

it('says what was just written, and the same as folding it here would', async () => {
  const dir = tmp('tade-todos-held-')
  const log = await EventLog.open({
    path: join(dir, 'events.jsonl'),
    indexPath: join(dir, 'events.db'),
  })
  expect(await log.todosAway()).toEqual([])
  await addTodo(log, { words: 'ring the bank', project: 'app', by: 'you' })
  const away = await log.todosAway()
  expect(away).toHaveLength(1)
  expect(away).toEqual(await readTodos({ read: (filter) => log.read(filter) }))
  expect(await log.todosAway()).toBe(away)
  await log.close()
})
