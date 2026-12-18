import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { personaFor } from '../src/persona-for.ts'
import { taskSaid } from '../src/task-said.ts'
import { taskFilePath } from '../src/tasks.ts'

// What an agent is told about saying it is done reads the task's own rule: a
// `settled` one (a boxed task may ask for it) finishes when its review settles, and
// an agent that said so on opening the review stopped its box with it.

describe('taskSaid', () => {
  let home: string
  beforeEach(() => {
    home = tmp()
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const write = (task: string, yaml: string) => {
    const path = taskFilePath(home, task)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, yaml)
  }

  it('says a task settles only where its file says done: settled', async () => {
    write('app/boxed', 'intent_spoken: fix it\ndone: settled\n')
    write('app/merged', 'intent_spoken: fix it\ndone: merged\n')
    write('app/plain', 'intent_spoken: fix it\n')
    expect((await taskSaid(home, 'app/boxed')).settles).toBe(true)
    expect((await taskSaid(home, 'app/merged')).settles).toBe(false)
    expect((await taskSaid(home, 'app/plain')).settles).toBe(false)
    // No task file at all: nothing to settle.
    expect((await taskSaid(home, 'app/gone')).settles).toBe(false)
  })
})

describe('the persona a task was made with', () => {
  let home: string
  beforeEach(() => {
    home = tmp()
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  const write = (task: string, yaml: string) => {
    const path = taskFilePath(home, task)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, yaml)
  }

  it('is read back as it was written, and a broken one is none rather than a stopped agent', async () => {
    write(
      'app/followed',
      'intent_spoken: check it\npersona:\n  name: follow-up\n  title: Follow-up\n  prompt: First find out.\n  why: another agent reported it\n',
    )
    write('app/broken', 'intent_spoken: check it\npersona:\n  name: follow-up\n')
    write('app/none', 'intent_spoken: check it\n')
    expect((await taskSaid(home, 'app/followed')).persona).toEqual({
      name: 'follow-up',
      title: 'Follow-up',
      prompt: 'First find out.',
      why: 'another agent reported it',
    })
    expect((await taskSaid(home, 'app/broken')).persona).toBeNull()
    expect((await taskSaid(home, 'app/none')).persona).toBeNull()
  })

  it('is chosen by where the task came from, snapshotted from the persona there is', async () => {
    const followed = await personaFor(home, { by: 'agent:app/other' })
    expect(followed?.name).toBe('follow-up')
    expect(followed?.prompt).toMatch(/another agent reported/)
    expect(await personaFor(home, { by: 'orchestrator' })).toBeUndefined()
  })
})
