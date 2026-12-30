import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { ciWaitingIn, recordCiSettled } from '../src/ci-waits.ts'
import { EventLog } from '../src/events.ts'
import { taskFilePath } from '../src/tasks.ts'

// A ci wait's half in the workbench, over a real journal on disk: which tasks
// wait on CI and on which branch, and the line that wakes one written once.

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)

let log: EventLog | null = null
afterEach(async () => {
  await log?.close()
  log = null
})

async function home() {
  const at = tmp('tade-ci-waits-')
  log = await EventLog.open({ path: join(at, 'events.jsonl') })
  const task = async (id: string, detail: Record<string, unknown>) => {
    const path = taskFilePath(at, id)
    mkdirSync(dirname(path), { recursive: true })
    const shared = detail.workspace === 'checkout' ? 'workspace: checkout\n' : ''
    writeFileSync(
      path,
      `project: ${id.split('/')[0]}\nintent_spoken: x\ncreated: 2026-12-22T09:00:00.000Z\n${shared}`,
    )
    await log?.append({ type: 'task_created', task: id, detail })
  }
  return { at, log, task }
}

const waits = (task: string, id: string, until = NOW + 3_600_000, kind = 'ci') => ({
  type: 'agent_waiting' as const,
  task,
  detail: { id, for: kind, what: 'CI on my push', until },
})

describe('the tasks waiting on CI', () => {
  it('are those with a ci wait open, in this project, each with its branch', async () => {
    const { at, log, task } = await home()
    await task('api/fix', { branch: 'tade/fix', workspace: 'worktree' })
    await task('api/shared', { branch: 'main', workspace: 'checkout' })
    await task('api/named', { branch: '', workspace: 'worktree' })
    await task('api/review', { branch: 'tade/review', workspace: 'worktree' })
    await task('web/other', { branch: 'tade/other', workspace: 'worktree' })
    await log.append({ type: 'task_named', task: 'api/named', detail: { branch: 'tade/named' } })
    for (const one of ['api/fix', 'api/shared', 'api/named', 'web/other']) {
      await log.append(waits(one, `w-${one}`))
    }
    await log.append(waits('api/review', 'w-review', NOW + 60_000, 'review'))
    expect(await ciWaitingIn(log, at, 'api', NOW)).toEqual([
      { task: 'api/fix', wait: 'w-api/fix', branch: 'tade/fix' },
      { task: 'api/shared', wait: 'w-api/shared', branch: null },
      { task: 'api/named', wait: 'w-api/named', branch: 'tade/named' },
    ])
    // Past its deadline it is the deadline's, and nothing to ask a forge about.
    expect(await ciWaitingIn(log, at, 'api', NOW + 3_600_000)).toEqual([])
  })

  it('are asked about the branch their wait named, wherever the task’s own work is', async () => {
    const { at, log, task } = await home()
    await task('api/shared', { branch: 'main', workspace: 'checkout' })
    await task('api/fix', { branch: 'tade/fix', workspace: 'worktree' })
    for (const id of ['api/shared', 'api/fix']) {
      const wait = waits(id, `w-${id}`)
      await log.append({ ...wait, detail: { ...wait.detail, branch: 'fix/sto-1' } })
    }
    expect((await ciWaitingIn(log, at, 'api', NOW)).map((one) => one.branch)).toEqual([
      'fix/sto-1',
      'fix/sto-1',
    ])
  })

  it('writes CI settled once per wait, and the wait is no longer open', async () => {
    const { at, log, task } = await home()
    await task('api/fix', { branch: 'tade/fix', workspace: 'worktree' })
    await log.append(waits('api/fix', 'w1'))
    const ci = {
      wait: 'w1',
      state: 'passed' as const,
      commit: 'a'.repeat(40),
      branch: 'tade/fix',
      failed: [],
    }
    expect(await recordCiSettled(log, 'api/fix', ci)).toBe(true)
    expect(await recordCiSettled(log, 'api/fix', ci)).toBe(false)
    const lines = await log.read({ types: ['ci_settled'] })
    expect(lines.map((one) => [one.task, one.detail.wait, one.detail.state])).toEqual([
      ['api/fix', 'w1', 'passed'],
    ])
    expect(await ciWaitingIn(log, at, 'api', NOW)).toEqual([])
  })
})
