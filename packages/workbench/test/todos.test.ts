import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { addTodo, changeTodo, confirmTodo, readTodos, stillWorking } from '../src/todos.ts'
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
    expect((await readTodos(tade.log)).map((one) => [one.id, one.work[0]?.stage])).toEqual([
      ['app/login', 'finished'],
    ])
    expect(await readTodos(tade.log, new Set())).toEqual([])
    expect(await readTodos(tade.log, new Set(['app']))).toHaveLength(1)
    expect(await readTodos(tade.log, null)).toHaveLength(1)
    const ticked = await confirmTodo(tade.log, { item: 'app/login', confirmed: true, by: 'you' })
    expect(ticked.confirmed?.by).toBe('you')
    // A tick already there writes nothing.
    await confirmTodo(tade.log, { item: 'app/login', confirmed: true, by: 'you' })
    expect(await tade.log.read({ types: ['todo_confirmed'] })).toHaveLength(1)
    expect((await readTodos(tade.log))[0]?.confirmed?.by).toBe('you')

    const back = await confirmTodo(tade.log, { item: 'app/login', confirmed: false, by: 'you' })
    expect(back.confirmed).toBeNull()
    expect((await readTodos(tade.log))[0]?.confirmed).toBeNull()
  })

  it('refuses work the list has no item for', async () => {
    const tade = await opened()
    await expect(
      confirmTodo(tade.log, { item: 'app/nothing', confirmed: true, by: 'you' }),
    ).rejects.toThrow(/no to-do item for app\/nothing/)
  })

  it('refuses the orchestrator without a line the person said, and takes it with one', async () => {
    const tade = await opened()
    await expect(
      confirmTodo(tade.log, {
        item: 'app/login',
        confirmed: true,
        by: 'orchestrator',
        said: 'the login fix is good',
      }),
    ).rejects.toThrow(/not their confirmation/)
    expect(await tade.log.read({ types: ['todo_confirmed'] })).toHaveLength(0)

    await tade.log.append({ type: 'said', detail: { text: 'Yes, the login fix is good, tick it' } })
    const ticked = await confirmTodo(tade.log, {
      item: 'app/login',
      confirmed: true,
      by: 'orchestrator',
      said: 'the login fix is good',
    })
    expect(ticked.confirmed?.by).toBe('orchestrator')
  })
})

describe('one of their own', () => {
  it('is added, reworded and left until a time, and starts nothing', async () => {
    const tade = await opened()
    const made = await addTodo(tade.log, { words: '  Call the shop ', by: 'you' })
    expect(made).toMatchObject({ kind: 'yours', asked: 'Call the shop', work: [] })
    const until = Date.now() + 60_000
    const after = await changeTodo(tade.log, {
      item: made.id,
      words: 'Call them',
      until,
      by: 'you',
    })
    expect(after).toMatchObject({ id: made.id, asked: 'Call them', until })
    expect(await tade.log.read({ types: ['task_created'] })).toHaveLength(1)
    await expect(addTodo(tade.log, { words: ' ', by: 'you' })).rejects.toThrow(/needs words/)
  })

  it('never rewords what the person said, nor takes one from the orchestrator unasked', async () => {
    const tade = await opened()
    await expect(
      changeTodo(tade.log, { item: 'app/login', words: 'Else', by: 'you' }),
    ).rejects.toThrow(/its words stay/)
    await expect(
      addTodo(tade.log, { words: 'Buy milk', by: 'orchestrator', said: 'remind me to buy milk' }),
    ).rejects.toThrow()
    await tade.log.append({ type: 'said', detail: { text: 'remind me to buy milk' } })
    const made = await addTodo(tade.log, {
      words: 'Buy milk',
      by: 'orchestrator',
      said: 'remind me to buy milk',
    })
    expect(made.by).toBe('orchestrator')
  })

  it('says which agent a tick would be ahead of', async () => {
    const tade = await opened()
    const now = async () => (await readTodos(tade.log)).find((one) => one.id === 'app/login')
    const before = await now()
    expect(before && stillWorking(before)).toBeNull()
    // Only opened again after it finished, it is not at work: a tick is ahead of nothing.
    await tade.log.append({ type: 'run_started', task: 'app/login', detail: {} })
    const reopened = await now()
    expect(reopened && stillWorking(reopened)).toBeNull()
    // Told something, it is.
    await tade.log.append({ type: 'run_started', task: 'app/login', detail: { told: true } })
    const after = await now()
    expect(after && stillWorking(after)).toBe('login is still working. Tick it off anyway?')
  })
})
