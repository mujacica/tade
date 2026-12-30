import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { confirmTodo, readTodos } from '../src/todos.ts'
import { Workbench } from '../src/workbench.ts'

// The to-do list's tick: the person's own press, written once, and the
// orchestrator's only on a line of theirs.

let client: Workbench | null = null
afterEach(async () => {
  await client?.close()
  client = null
})

async function opened(): Promise<Workbench> {
  client = await Workbench.open({ home: tmp('tade-todos-') })
  await client.log.append({
    type: 'task_created',
    task: 'app/login',
    detail: { intent_spoken: 'Fix the login' },
  })
  await client.log.append({ type: 'task_done', task: 'app/login', detail: { by: 'agent' } })
  return client
}

describe('confirming a to-do item', () => {
  it('reads the list from the journal, and ticks it on the person’s press once', async () => {
    const tade = await opened()
    expect((await readTodos(tade.log)).map((one) => [one.task, one.stage])).toEqual([
      ['app/login', 'finished'],
    ])
    const ticked = await confirmTodo(tade.log, { task: 'app/login', confirmed: true, by: 'you' })
    expect(ticked.confirmed?.by).toBe('you')
    // A tick already there writes nothing.
    await confirmTodo(tade.log, { task: 'app/login', confirmed: true, by: 'you' })
    expect(await tade.log.read({ types: ['todo_confirmed'] })).toHaveLength(1)
    expect((await readTodos(tade.log))[0]?.confirmed?.by).toBe('you')

    const back = await confirmTodo(tade.log, { task: 'app/login', confirmed: false, by: 'you' })
    expect(back.confirmed).toBeNull()
    expect((await readTodos(tade.log))[0]?.confirmed).toBeNull()
  })

  it('refuses work the list has no item for', async () => {
    const tade = await opened()
    await expect(
      confirmTodo(tade.log, { task: 'app/nothing', confirmed: true, by: 'you' }),
    ).rejects.toThrow(/no to-do item for app\/nothing/)
  })

  it('refuses the orchestrator without a line the person said, and takes it with one', async () => {
    const tade = await opened()
    await expect(
      confirmTodo(tade.log, {
        task: 'app/login',
        confirmed: true,
        by: 'orchestrator',
        said: 'the login fix is good',
      }),
    ).rejects.toThrow(/not their confirmation/)
    expect(await tade.log.read({ types: ['todo_confirmed'] })).toHaveLength(0)

    await tade.log.append({ type: 'said', detail: { text: 'Yes, the login fix is good, tick it' } })
    const ticked = await confirmTodo(tade.log, {
      task: 'app/login',
      confirmed: true,
      by: 'orchestrator',
      said: 'the login fix is good',
    })
    expect(ticked.confirmed?.by).toBe('orchestrator')
  })
})
