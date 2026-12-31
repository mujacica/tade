import { spawn } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

// `tade todos` reads the journal and nothing else; `tade todo confirm` opens
// the workbench, writes the person's tick, and closes it.

interface Result {
  code: number | null
  stdout: string
  stderr: string
}

describe('tade todos and todo confirm', () => {
  let home: string
  let env: Record<string, string>

  const tade = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], { env: { ...process.env, ...env } })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (d: string) => {
        stdout += d
      })
      child.stderr.on('data', (d: string) => {
        stderr += d
      })
      child.on('exit', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
    })

  let seq = 0
  const line = (type: string, task: string, detail: Record<string, unknown>) =>
    appendFileSync(
      join(home, 'events.jsonl'),
      `${JSON.stringify({
        seq: ++seq,
        ts: new Date(Date.UTC(2026, 11, 30, 9, seq)).toISOString(),
        type,
        urgency: 'notable',
        task,
        lane: null,
        run: null,
        detail,
      })}\n`,
    )

  beforeEach(() => {
    home = tmp('tade-cli-todos-')
    env = { TADE_HOME: home, TADE_NO_GH: '1', HOME: home }
    seq = 0
  })

  it('has nothing to say before anything was asked for', async () => {
    const result = await tade('todos')
    expect(result.code).toBe(0)
    expect(result.stdout).toBe('nothing asked for yet')
  })

  it('lists what was asked, how far it got, and takes the person’s tick', async () => {
    line('task_created', 'app/login', { intent_spoken: 'Fix the login' })
    line('task_done', 'app/login', { by: 'agent' })
    line('task_created', 'shop/refunds', { intent_spoken: 'Refunds', by: 'orchestrator' })

    const listed = await tade('todos')
    expect(listed.code).toBe(0)
    expect(listed.stdout.split('\n')).toEqual([
      'For you to look at (1)',
      '[ ] app/login  finished  (you)  Fix the login',
      'Working (1)',
      '[ ] shop/refunds  asked · message not found  (orchestrator)  Refunds',
    ])

    const ticked = await tade('todo', 'confirm', 'app/login')
    expect(ticked.stderr).toBe('')
    expect(ticked.stdout).toBe('app/login confirmed')

    const open = await tade('todos', '--open', '--json')
    expect((JSON.parse(open.stdout) as { id: string }[]).map((one) => one.id)).toEqual([
      'shop/refunds',
    ])
  })

  it('narrows to a group’s projects, and refuses a name that is neither', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      `groups:\n  work: {}\nprojects:\n  app:\n    root: ${home}\n    group: work\n  shop:\n    root: ${home}\n`,
    )
    line('task_created', 'app/login', { intent_spoken: 'Fix the login' })
    line('task_created', 'shop/refunds', { intent_spoken: 'Refunds' })
    const work = await tade('todos', 'work')
    expect(work.stderr).toBe('')
    expect(work.stdout).toBe('Working (1)\n[ ] app/login  asked  (you)  Fix the login')
    const none = await tade('todos', 'nowhere')
    expect(none.code).toBe(2)
    expect(none.stderr).toBe('no project or group called nowhere')
  })

  it('adds one of their own, and a reminder only for a time still to come', async () => {
    const added = await tade('todo', 'add', 'Call', 'the', 'shop')
    expect(added.stderr).toBe('')
    expect(added.stdout).toMatch(/^todo:[0-9a-f]{8} added$/)
    const listed = await tade('todos')
    expect(listed.stdout).toMatch(
      /^Yours \(1\)\n\[ \] todo:\S+ {2}yours {2}\(you\) {2}Call the shop$/,
    )
    const late = await tade('todo', 'add', 'Late', '--at', '2020-01-01T09:00')
    expect(late.code).toBe(2)
    expect(late.stderr).toContain('give a time still to come')
  })
})
