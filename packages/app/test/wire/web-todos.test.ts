import { ConfigSchema, TODO_PARTS } from '@tade/core'
import { READ_MOST } from '@tade/protocol/place'
import { TODO_PARTS_SAID, TODOS_READ_PAGE, TodosSaid } from '@tade/protocol/todos'
import { byOf, Moved, NotThere } from '@tade/web'
import { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import type { Wiring } from '../../src/wire/context.ts'
import { changeTodoAs, tickTodo, todoReads, todosOut } from '../../src/wire/web-todos.ts'

// The to-do list a page reads, and the tick from a person's own device: over a real journal.

let client: Workbench | null = null
afterEach(async () => {
  await client?.close()
  client = null
})

async function opened() {
  client = await Workbench.open({ home: tmp('tade-web-todos-') })
  const { log } = client
  await log.append({
    type: 'task_created',
    task: 'app/login',
    detail: { intent_spoken: 'Fix the login with sekret-key-123456' },
  })
  await log.append({ type: 'task_done', task: 'app/login', detail: { by: 'agent' } })
  return { opts: { client }, now: () => Date.now() } as unknown as Wiring
}

describe('the to-do list for a page', () => {
  it('says each item in the words it was asked in, keys out, and ticks it once as that device', async () => {
    const wire = await opened()
    const [item] = (await todosOut(wire, ['sekret-key-123456'])).todos
    expect(item).toMatchObject({
      task: 'app/login',
      marks: ['finished'],
      open: true,
      part: 'look',
    })
    expect(item?.asked).toMatch(/^Fix the login with/)
    expect(item?.asked).not.toContain('sekret')
    // The protocol read is the very same cleaned row, with its page's cursors beside it.
    const said = TodosSaid.parse(
      JSON.parse(await todoReads(wire, () => ['sekret-key-123456']).list(0, READ_MOST)),
    )
    expect(said).toMatchObject({ all: 1, from: 0, next: null, why: null })
    expect(item).toMatchObject(said.todos[0] ?? {})
    // What an older device does not know is not sent to it.
    expect(Object.keys(said.todos[0] ?? {})).not.toContain('part')
    // And one that asks is told the part the page groups it under.
    const parted = TodosSaid.parse(
      JSON.parse(await todoReads(wire, () => []).list(0, READ_MOST, true)),
    )
    expect(parted.todos[0]?.part).toBe('look')
    expect([...TODO_PARTS_SAID]).toEqual(TODO_PARTS.map((one) => one.id))
    const by = byOf({ how: 'remote', device: 'd1' })
    const call = { item: 'app/login', was: item?.rev ?? '', confirmed: true }
    expect((await tickTodo(wire, call, by)).did).toBe(true)
    // The same press on the screen it was drawn from: it has moved, and nothing is written twice.
    await expect(tickTodo(wire, call, by)).rejects.toBeInstanceOf(Moved)
    const lines = await client?.events({ types: ['todo_confirmed'] })
    expect(lines?.map((one) => one.detail)).toEqual([
      { todo: 'app/login', confirmed: true, by: 'device d1' },
    ])
    expect((await todosOut(wire, [])).todos[0]).toMatchObject({ open: false, confirmed: true })
  })

  it('offers what a removal kept to a page, and brings back only what is kept', async () => {
    const wire = await opened()
    await client?.log.append({
      type: 'task_removed',
      task: 'app/login',
      detail: { kept_files: 2, kept_commits: 1, kept_bytes: 40 },
    })
    const item = (await todosOut(wire, [], 'app/login')).one
    expect(item?.work[0]?.kept).toMatch(/2 .*files/)
    // A `tade/1` row is strict, so an older device is never sent what it does not know.
    const said = TodosSaid.parse(
      JSON.parse(await todoReads(wire, () => []).list(0, READ_MOST, true, true)),
    )
    expect(said.todos[0]?.task).toBe('app/login')
    expect(said.todos[0]?.work?.[0]).not.toHaveProperty('kept')
    // One that asks is told it in the page's own words.
    const keeps = TodosSaid.parse(
      JSON.parse(await todoReads(wire, () => []).list(0, READ_MOST, false, true, true)),
    )
    expect(keeps.todos[0]?.work?.[0]?.kept).toBe(item?.work[0]?.kept)
    const by = byOf({ how: 'remote', device: 'd1' })
    const call = { item: 'app/login', was: item?.rev ?? '', back: 'app/other' }
    await expect(changeTodoAs(wire, call, by)).rejects.toThrow(/nothing of app\/other is kept/)
  })

  it('pages every row once and shortens a page to fit a frame', async () => {
    const wire = await opened()
    for (let n = 0; n < TODOS_READ_PAGE + 2; n++) {
      await client?.log.append({
        type: 'task_created',
        task: `app/todo-${n}`,
        detail: { intent_spoken: `Do row ${n}` },
      })
    }
    const reads = todoReads(wire, () => [])
    const first = TodosSaid.parse(JSON.parse(await reads.list(0, READ_MOST)))
    expect(first.all).toBeGreaterThan(TODOS_READ_PAGE)
    expect(first.todos).toHaveLength(TODOS_READ_PAGE)
    expect(first.next).toBe(TODOS_READ_PAGE)
    const seen = first.todos.map((row) => row.task)
    let from = first.next
    while (from !== null) {
      const page = TodosSaid.parse(JSON.parse(await reads.list(from, READ_MOST)))
      expect(page.from).toBe(from)
      expect(page.all).toBe(first.all)
      seen.push(...page.todos.map((row) => row.task))
      from = page.next
    }
    expect(seen).toHaveLength(first.all)
    expect(new Set(seen).size).toBe(first.all)

    const body = await reads.list(0, 1_000)
    const fitted = TodosSaid.parse(JSON.parse(body))
    expect(fitted.todos.length).toBeLessThan(first.todos.length)
    expect(fitted.todos.length).toBeGreaterThan(0)
    expect(fitted.next).toBe(fitted.todos.length)
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThanOrEqual(1_000)
  })

  it('says what came of each, its follow-ups and its time only where the read asks it', async () => {
    const wire = await opened()
    await client?.log.append({
      type: 'task_created',
      task: 'app/test',
      detail: { intent_spoken: 'Add a test', by: 'agent:app/login' },
    })
    const reads = todoReads(wire, () => ['sekret-key-123456'])
    const plain = TodosSaid.parse(JSON.parse(await reads.list(0, READ_MOST, true)))
    for (const key of ['work', 'followUps', 'until']) expect(plain.todos[0]).not.toHaveProperty(key)
    const said = TodosSaid.parse(JSON.parse(await reads.list(0, READ_MOST, false, true)))
    const login = said.todos.find((row) => row.task === 'app/login')
    expect(login).not.toHaveProperty('part')
    expect(login?.until).toBeNull()
    expect(login?.work).toEqual([
      {
        task: 'app/login',
        project: 'app',
        stage: 'finished',
        summary: '',
        tested: null,
        reviewed: null,
        from: null,
      },
    ])
    expect(login?.followUps?.map((one) => [one.task, one.from])).toEqual([
      ['app/test', 'app/login'],
    ])
    // The same words the page's opened one draws, keys out. What a removal kept is said only where it is asked.
    const one = (await todosOut(wire, ['sekret-key-123456'], 'app/login')).one
    expect(login?.work?.map((work) => ({ ...work, kept: null }))).toEqual(one?.work)
  })

  it('leaves closed projects out of aggregate reads, says the count, and restores them on reopening', async () => {
    const base = await opened()
    await client?.log.append({
      type: 'task_created',
      task: 'closed/old',
      detail: { intent_spoken: 'Old work' },
    })
    await client?.log.append({
      type: 'todo_added',
      task: null,
      detail: { todo: 'todo:mine', words: 'Call me', by: 'you' },
    })
    const wire = {
      ...base,
      opts: {
        ...base.opts,
        config: ConfigSchema.parse({ projects: { app: { root: '/tmp/app' } } }),
        configExists: true,
      },
    } as unknown as Wiring

    const listed = await todosOut(wire, [])
    expect(listed.todos.map((one) => one.task)).toEqual(['app/login', 'todo:mine'])
    expect(listed.leftOut).toBe(1)
    expect((await todosOut(wire, [], 'closed/old')).one?.task).toBe('closed/old')

    const reads = todoReads(wire, () => [])
    const older = TodosSaid.parse(JSON.parse(await reads.list(0, READ_MOST)))
    expect(older.all).toBe(2)
    expect(older.leftOut).toBeUndefined()
    expect(older.todos.map((one) => one.task)).not.toContain('closed/old')
    const capable = TodosSaid.parse(
      JSON.parse(await reads.list(0, READ_MOST, false, false, false, true)),
    )
    expect(capable.leftOut).toBe(1)

    const reopened = {
      ...wire,
      opts: {
        ...wire.opts,
        config: ConfigSchema.parse({
          projects: { app: { root: '/tmp/app' }, closed: { root: '/tmp/closed' } },
        }),
      },
    } as unknown as Wiring
    expect((await todosOut(reopened, [])).todos.map((one) => one.task)).toContain('closed/old')
    expect((await todosOut(reopened, [])).leftOut).toBeUndefined()

    const unknown = {
      ...wire,
      opts: { ...wire.opts, configExists: false },
    } as unknown as Wiring
    expect((await todosOut(unknown, [])).todos.map((one) => one.task)).toContain('closed/old')
    expect((await todosOut(unknown, [])).leftOut).toBeUndefined()
  })

  it('refuses work nobody asked for', async () => {
    const wire = await opened()
    const call = { item: 'app/none', was: 'x', confirmed: true }
    await expect(tickTodo(wire, call, 'you')).rejects.toBeInstanceOf(NotThere)
  })

  it('is one of it whole where it is asked for, and null where there is none', async () => {
    const wire = await opened()
    const one = (await todosOut(wire, [], 'app/login')).one
    expect(one).toMatchObject({ task: 'app/login', said: null, followUps: [] })
    expect(one?.work).toMatchObject([{ task: 'app/login', stage: 'finished', from: null }])
    expect((await todosOut(wire, [], 'app/none')).one).toBeNull()
    expect((await todosOut(wire, [])).one).toBeUndefined()
  })
})
