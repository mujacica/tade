import { spawn } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { taskDir } from '@tade/core'
import { lockHome, readTaskFile, Workbench } from '@tade/workbench'
import { takeTaskRequests } from '@tade/workbench/task-requests'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { endDurableHost } from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'

const bin = fileURLToPath(new URL('../src/bin.ts', import.meta.url))

/**
 * Until what another process does is so, asked again after each answer: the
 * test's own timeout is the ceiling, because a deadline of its own here was a
 * second clock that a loaded machine ran out while the agent host was still
 * letting go.
 */
async function until(what: () => Promise<boolean>): Promise<void> {
  while (!(await what())) await new Promise((resolve) => setTimeout(resolve, 100))
}

/**
 * How long a test that starts the real binary — and, starting an agent, its
 * agent host — may take: each start is a node loading the whole CLI, about a
 * second here and over ten on a machine running suites and agents beside it,
 * which ran these past their old thirty and sixty seconds with nothing wrong.
 * The suite's own ceiling (`vitest.config.ts`), where a test is stuck rather
 * than slow.
 */
const SPAWNS_MS = 180_000
const INTENT = 'the refund flow double-charges when the webhook retries'

// The CLI is spawned for real rather than called in-process: each invocation
// opens the workbench, does its work and closes it, which is the thing under
// test. Two of them at once would be refused, so they run one at a time.

describe('tade task and run commands', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let env: Record<string, string>

  interface Result {
    code: number | null
    stdout: string
    stderr: string
  }

  const tade = (...args: string[]): Promise<Result> =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [bin, ...args], {
        env: { ...process.env, ...env },
      })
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

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-cli-tasks-')
    // The point of the run commands is that the agent is still there when the
    // next command runs: three invocations, three processes, each lane ending
    // with its own under `pty` — the agent is its agent host's, not theirs.
    writeFileSync(
      join(home, 'config.yaml'),
      // Worktrees, because what these commands report and refuse is a worktree's.
      `agents:\n  workspace: worktree\nprojects:\n  app:\n    root: ${repo.root}\n`,
    )
    env = { TADE_HOME: home, TADE_NO_GH: '1', HOME: home }
  })

  afterEach(async () => {
    // These are real processes, the agent host among them: leave none behind.
    const tade = await Workbench.open({ home }).catch(() => null)
    await tade?.stopEverything().catch(() => {})
    endDurableHost(home)
  })

  it('creates a task and reports where it lives', async () => {
    const r = await tade('task', 'create', 'app/refunds', '--intent', INTENT)
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/^app\/refunds\s+tade\/refunds\s+\S+/)
    const worktree = r.stdout.split(/\s+/)[2]!
    expect(existsSync(worktree)).toBe(true)
    // The task's own file is in Tade's home, never in the worktree.
    expect(existsSync(join(taskDir(home, 'app/refunds'), 'task.yaml'))).toBe(true)
    expect(existsSync(join(worktree, '.tade'))).toBe(false)
  })

  it('rejects a task id that is not <project>/<name>', async () => {
    const r = await tade('task', 'create', 'refunds', '--intent', 'x')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('invalid task id')
  })

  it(
    'starts an agent that is still there for the next command',
    async () => {
      expect((await tade('task', 'create', 'app/refunds', '--intent', INTENT)).code).toBe(0)

      const started = await tade('run', 'start', 'app/refunds')
      expect(started.code).toBe(0)
      expect(started.stdout).toContain('app/refunds/agent  started')
      // It says how to go and look at it, which is the whole idea.
      expect(started.stdout).toContain('tade attach app/refunds/agent')

      // A different process entirely, the lane that started it gone with its
      // own, and the agent is still working: its agent host holds it.
      const listed = await tade('run', 'list')
      expect(listed.stdout).toContain('app/refunds/agent')

      expect((await tade('run', 'stop', 'app/refunds')).stdout).toBe('app/refunds stopped')
      // Ended on the host, not just forgotten here: it lets go of it as it closes.
      await until(async () => (await tade('run', 'list')).stdout === 'no agents running')
    },
    SPAWNS_MS,
  )

  it('refuses to start an agent for a task that does not exist', async () => {
    const r = await tade('run', 'start', 'app/ghost')
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('no such task')
  })

  it('reports nothing waiting when approvals are off', async () => {
    expect((await tade('approvals')).stdout).toBe('nothing waiting')
  })

  it('refuses to remove a task holding unmerged work, unless forced', async () => {
    const created = await tade('task', 'create', 'app/refunds', '--intent', INTENT)
    const worktree = created.stdout.split(/\s+/)[2]!
    repo.commit('unmerged work', { 'a.ts': '1' }, worktree)

    const kept = await tade('task', 'remove', 'app/refunds')
    expect(kept.code).toBe(1)
    expect(kept.stderr).toContain('not merged')
    expect(existsSync(worktree)).toBe(true)

    const forced = await tade('task', 'remove', 'app/refunds', '--force')
    expect(forced.code).toBe(0)
    expect(forced.stdout).toContain('1 commit kept: bring it back from the to-do list')
    expect(existsSync(worktree)).toBe(false)
  })

  it('says who has it open rather than interleaving with them', async () => {
    // A window is open on this home. Only one thing may write to it.
    const held = await lockHome(home)
    try {
      const r = await tade('run', 'list')
      expect(r.code).toBe(1)
      expect(r.stderr).toContain('already open')
      // Naming the pid is the difference between a refusal you can act on and
      // one you have to investigate.
      expect(r.stderr).toContain(String(process.pid))
    } finally {
      await held.release()
    }
  })

  it(
    'hands a task to the window holding the home, which makes it and answers',
    async () => {
      // A window — `tade serve`, on a server — holds the home, and takes what a
      // terminal asked for on its beat, as the heart does (`wire/task-requests.ts`).
      const window = await Workbench.open({ home })
      try {
        let exited = false
        const running = tade('task', 'create', 'app/hello', '--intent', INTENT, '--start').then(
          (r) => {
            exited = true
            return r
          },
        )
        while (!exited) {
          await takeTaskRequests(home, (request) => window.createTask(request))
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        const r = await running
        expect(r.stderr).toBe('')
        expect(r.code).toBe(0)
        expect(r.stdout).toMatch(/^app\/hello\s+tade\/hello\s+\S+/)
        expect(r.stdout).toContain('queued, ready now')
        // Written down by the window, which numbers the journal, as yours.
        const [created] = await window.events({ types: ['task_created'] })
        expect(created?.task).toBe('app/hello')
        expect(created?.detail).toMatchObject({ intent_spoken: INTENT, by: 'you' })
        expect((await readTaskFile(home, 'app/hello'))?.start).toBeDefined()
      } finally {
        await window.close()
      }
    },
    SPAWNS_MS,
  )

  it('reads what happened without taking the workbench', async () => {
    expect((await tade('task', 'create', 'app/refunds', '--intent', INTENT)).code).toBe(0)
    const held = await lockHome(home)
    try {
      // Questions stay answerable with a window open: this is the whole reason
      // the journal is a file rather than something a server owns.
      const r = await tade('logs', '--type', 'task_created')
      expect(r.code).toBe(0)
      expect(r.stdout).toContain('app/refunds')
    } finally {
      await held.release()
    }
  })
})
