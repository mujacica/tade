import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { EventInput } from '@tade/core'
import { beforeEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { answerAgentTool } from '../src/agent-tools.ts'
import { Schedules } from '../src/schedules.ts'
import { taskFilePath } from '../src/tasks.ts'
import { agentWaits, WAIT } from '../src/wait.ts'

// An agent's `tade_wait`, against a real home on disk: what it writes, and
// every way it is refused where nothing could ever wake it.

const NOW = Date.UTC(2026, 11, 22, 10, 0, 0)

describe('tade_wait', () => {
  let home: string
  let lines: EventInput[]
  const log = {
    append: async (input: EventInput) => {
      lines.push(input)
    },
  }
  const call = (input: Record<string, unknown>, task = 'app/fix') => ({
    run: `${task}/agent`,
    task,
    input,
  })
  const task = (id: string, more = ''): void => {
    const path = taskFilePath(home, id)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(
      path,
      `project: ${id.split('/')[0]}\nintent_spoken: x\ncreated: 2026-12-22T09:00:00.000Z\n${more}`,
    )
  }

  const watchCi = (project = 'app'): Schedules => {
    const schedules = Schedules.open(home)
    schedules.set(
      {
        id: `ci-${project}`,
        name: 'CI finishing',
        project,
        said: '',
        when: { every: '5m' },
        does: { kind: 'watch', watch: 'review.ci-waits', input: {}, found: 'ask', most: 2 },
        missed: 'once',
        by: 'you',
        created: '2026-12-22T09:00:00.000Z',
      },
      'you',
      NOW,
    )
    return schedules
  }

  beforeEach(() => {
    home = tmp('tade-wait-')
    lines = []
  })

  it('refuses to wait on CI where nothing watches it, and says what to do instead', async () => {
    const wait = () => agentWaits({ home, log }, call({ for: 'ci', what: 'CI on #12' }), NOW)
    await expect(wait()).rejects.toThrow('nothing here watches CI in this project')
    watchCi('other')
    await expect(wait()).rejects.toThrow('gh pr checks')
    const schedules = watchCi()
    await expect(wait()).resolves.toContain('end your turn now')
    schedules.pause('ci-app', true, 'you', NOW)
    await expect(wait()).rejects.toThrow('nothing here watches CI in this project')
    expect(lines).toHaveLength(1)
  })

  it('writes what it waits for and its deadline, an hour for CI where it names none', async () => {
    watchCi()
    const said = await agentWaits(
      { home, log },
      call({ for: 'ci', what: 'CI on #12' }),
      NOW,
      () => 'w1',
    )
    expect(said).toContain('end your turn now')
    expect(lines).toEqual([
      {
        type: 'agent_waiting',
        task: 'app/fix',
        run: 'app/fix/agent',
        detail: { id: 'w1', for: 'ci', what: 'CI on #12', until: NOW + 3_600_000 },
      },
    ])
  })

  it('needs the branch where the checkout is shared, and writes the one it named', async () => {
    watchCi()
    task('app/fix', 'workspace: checkout\n')
    const wait = (more: Record<string, unknown>) =>
      agentWaits({ home, log }, call({ for: 'ci', what: 'CI on #12', ...more }), NOW)
    await expect(wait({})).rejects.toThrow('say which branch you pushed')
    expect(lines).toEqual([])
    await wait({ branch: 'origin/fix/sto-1' })
    expect(lines[0]?.detail).toMatchObject({ for: 'ci', branch: 'fix/sto-1' })
    // A worktree of its own is on its own branch, which Tade knows.
    task('app/fix', 'workspace: worktree\n')
    await wait({})
    expect(lines[1]?.detail).not.toHaveProperty('branch')
  })

  it('reads a task named alone as one of its own project, and refuses one that is not there', async () => {
    await expect(
      agentWaits({ home, log }, call({ for: 'task', what: 'x', task: 'schema' }), NOW),
    ).rejects.toThrow('there is no task app/schema here')
    task('app/schema')
    await agentWaits({ home, log }, call({ for: 'task', what: 'x', task: 'schema' }), NOW)
    expect(lines[0]?.detail).toMatchObject({ for: 'task', on: 'app/schema' })
  })

  it('refuses another project’s task in the words of one that is not there, and writes nothing', async () => {
    task('blog/posts')
    const asked = (named: string) =>
      agentWaits({ home, log }, call({ for: 'task', what: 'x', task: named }), NOW)
    await expect(asked('blog/posts')).rejects.toThrow('there is no task blog/posts here to wait on')
    await expect(asked('blog/nothing')).rejects.toThrow(
      'there is no task blog/nothing here to wait on',
    )
    expect(lines).toEqual([])
  })

  it('refuses what nothing could wake: no kind, no time, past a day, itself, a chat', async () => {
    const deps = { home, log }
    await expect(agentWaits(deps, call({ what: 'x' }), NOW)).rejects.toThrow(
      'ci, review, task, time',
    )
    await expect(agentWaits(deps, call({ for: 'time', what: 'x' }), NOW)).rejects.toThrow('minutes')
    await expect(
      agentWaits(deps, call({ for: 'review', what: 'x', minutes: 1_441 }), NOW),
    ).rejects.toThrow('a day at most')
    await expect(
      agentWaits(deps, call({ for: 'task', what: 'x', task: 'app/fix' }), NOW),
    ).rejects.toThrow('cannot wait on itself')
    await expect(agentWaits(deps, call({ for: 'ci', what: 'x' }, 'chats/3'), NOW)).rejects.toThrow(
      'conversation with the person',
    )
    expect(lines).toEqual([])
  })

  it('is answered by Tade itself, never handed to an extension', async () => {
    const said = await answerAgentTool(
      { home, log, extensions: { call: async () => 'an extension answered' } },
      {
        ...call({ for: 'time', what: 'the deploy window', minutes: 30 }),
        run: 'app/fix/agent' as never,
        task: 'app/fix' as never,
        cwd: '/w',
        callId: 'c1',
        tool: WAIT,
      },
    )
    expect(said).toContain('Tade has it')
    expect(lines[0]?.type).toBe('agent_waiting')
  })
})
