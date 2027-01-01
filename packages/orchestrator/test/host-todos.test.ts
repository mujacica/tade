import { type Arm, ConfigSchema, type TadeEvent } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { todoMethods } from '../src/host-todos.ts'

let seq = 0
const line = (type: string, task: string | null, detail: Record<string, unknown> = {}): TadeEvent =>
  ({
    seq: ++seq,
    ts: new Date(Date.UTC(2026, 11, 30, 9, seq)).toISOString(),
    type,
    urgency: 'notable',
    task,
    lane: null,
    run: null,
    detail,
  }) as TadeEvent

const events = [
  line('task_created', 'closed/old', { intent_spoken: 'Old work' }),
  line('task_created', 'open/new', { intent_spoken: 'New work' }),
  line('task_created', 'open/wait', { intent_spoken: 'Waiting work' }),
  line('todo_added', null, { todo: 'todo:mine', words: 'Call me', by: 'you' }),
]

async function read(projects: Record<string, { root: string }>, exists = true, project?: string) {
  const tade = {
    config: ConfigSchema.parse({ projects }),
    configExists: exists,
    log: { read: async () => ({ events }) },
  } as unknown as Workbench
  const handler = todoMethods(tade)['todos/read']
  if (!handler) throw new Error('no to-do read')
  const answer = String(await handler(project === undefined ? {} : { project }, {} as Arm))
  const start = answer.indexOf('[')
  return {
    said: start < 0 ? '' : answer.slice(0, start).trim(),
    rows: JSON.parse(start < 0 ? answer : answer.slice(start)) as {
      id: string
      part: string
      stands: string
    }[],
  }
}

describe('the orchestrator to-do read', () => {
  it('uses the same closed-project rule, keeps no-project items and names waiting work', async () => {
    const open = { open: { root: '/tmp/open' } }
    const listed = await read(open)
    expect(listed.rows.map((one) => one.id)).toEqual(['open/wait', 'open/new', 'todo:mine'])
    expect(listed.said).toBe('1 to-do left out in closed projects')
    expect(listed.rows.find((one) => one.id === 'open/wait')).toMatchObject({
      part: 'look',
      stands: 'waiting to start',
    })

    const own = await read(open, true, 'closed')
    expect(own.rows.map((one) => one.id)).toEqual(['closed/old'])
    expect(own.said).toBe('')

    const reopened = await read({ ...open, closed: { root: '/tmp/closed' } })
    expect(reopened.rows.map((one) => one.id)).toContain('closed/old')
    expect(reopened.said).toBe('')

    const unknown = await read(open, false)
    expect(unknown.rows.map((one) => one.id)).toContain('closed/old')
    expect(unknown.said).toBe('')

    const allClosed = await read({})
    expect(allClosed.rows.map((one) => one.id)).toEqual(['todo:mine'])
    expect(allClosed.said).toBe('3 to-dos left out in closed projects')
  })
})
