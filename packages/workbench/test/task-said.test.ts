import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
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
