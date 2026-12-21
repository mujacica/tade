import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { devServerPorts, type LaneId, taskDir } from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { parse, stringify } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  WORKTREE_PORT_FIRST,
  WORKTREE_PORT_LAST,
  withWorktreePort,
  worktreePortCandidate,
  worktreePortEnv,
} from '../src/ports.ts'
import { createTask } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

function listening(port: number): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

function closed(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

const fileOf = (home: string, id: string) =>
  parse(readFileSync(join(taskDir(home, id), 'task.yaml'), 'utf8'))

async function made(repo: ReturnType<typeof mkrepo>, slug: string, workspace?: 'checkout') {
  return createTask({
    home: repo.home,
    project: 'app',
    root: repo.root,
    slug,
    intent: 'serve it',
    worktreeRoot: tmp('tade-port-worktrees-'),
    ...(workspace ? { workspace } : {}),
  })
}

describe('a worktree’s PORT', () => {
  it('gives two tasks created together different free ports and keeps them in their files', async () => {
    const repo = mkrepo()
    const [first, second] = await Promise.all([made(repo, 'first'), made(repo, 'second')])
    const one = first.prepared?.port
    const two = second.prepared?.port
    expect(one).toBeGreaterThanOrEqual(WORKTREE_PORT_FIRST)
    expect(one).toBeLessThanOrEqual(WORKTREE_PORT_LAST)
    expect(two).toBeGreaterThanOrEqual(WORKTREE_PORT_FIRST)
    expect(two).toBeLessThanOrEqual(WORKTREE_PORT_LAST)
    expect(two).not.toBe(one)
    expect(fileOf(repo.home, first.id).port).toBe(one)
    expect(fileOf(repo.home, second.id).port).toBe(two)
    // Both were free when picked, not merely different numbers on paper.
    await closed(await listening(one!))
    await closed(await listening(two!))
  })

  it('walks past a port something is already listening on', async () => {
    const home = tmp('tade-port-busy-')
    let task = 'app/busy'
    let candidate = worktreePortCandidate(task)
    while (devServerPorts([candidate]).length === 0) {
      task = `${task}x`
      candidate = worktreePortCandidate(task)
    }
    const busy = await listening(candidate)
    try {
      const port = await withWorktreePort(home, task, async (picked) => picked)
      expect(port).not.toBe(candidate)
      await closed(await listening(port))
    } finally {
      await closed(busy)
    }
  })

  it('keeps the assignment on every ask, and records one for an old worktree once', async () => {
    const repo = mkrepo()
    const task = await made(repo, 'stable')
    const original = task.prepared?.port
    expect(await worktreePortEnv(repo.home, task.id)).toEqual({ PORT: String(original) })

    // A task file from before ports were kept gets one on its next lane, then keeps it.
    const path = join(taskDir(repo.home, task.id), 'task.yaml')
    const old = fileOf(repo.home, task.id)
    delete old.port
    writeFileSync(path, stringify(old))
    const first = await worktreePortEnv(repo.home, task.id)
    expect(first.PORT).toBeDefined()
    expect(await worktreePortEnv(repo.home, task.id)).toEqual(first)
    expect(fileOf(repo.home, task.id).port).toBe(Number(first.PORT))
  })

  it('fails on an unreadable task file rather than dropping its reservation', async () => {
    const repo = mkrepo()
    const task = await made(repo, 'broken')
    const path = join(taskDir(repo.home, task.id), 'task.yaml')
    writeFileSync(path, 'port: [broken\n')
    await expect(worktreePortEnv(repo.home, task.id)).rejects.toThrow(/task\.yaml.*YAML/)
    // Allocation reads every other task too: an unreadable reservation is not skipped.
    await expect(made(repo, 'other')).rejects.toThrow(/task\.yaml.*YAML/)

    writeFileSync(path, 'null\n')
    await expect(worktreePortEnv(repo.home, task.id)).rejects.toThrow(/readable task file/)
  })

  it('gives a shared checkout no port and no PORT', async () => {
    const repo = mkrepo()
    const task = await made(repo, 'shared', 'checkout')
    expect(task.prepared).toBeUndefined()
    expect(fileOf(repo.home, task.id).port).toBeUndefined()
    expect(await worktreePortEnv(repo.home, task.id)).toEqual({})
  })
})

class PortAdapter extends FakeAdapter {
  readonly launches: WorkerSpec[] = []

  override launchSpec(spec: WorkerSpec) {
    this.launches.push(spec)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)'],
      // The workbench adds the task's PORT itself; the adapter need not know it.
      env: {},
    }
  }
}

describe('a task lane’s PORT', () => {
  let client: Workbench | null = null

  afterEach(async () => {
    await client?.stopEverything().catch(() => {})
    client = null
  })

  it('starts worktree lanes with the same assignment and a shared checkout without one', async () => {
    const repo = mkrepo()
    const home = tmp('tade-port-lanes-')
    writeFileSync(
      join(home, 'config.yaml'),
      `projects:\n  app:\n    root: ${repo.root}\n    max_parallel: 3\n`,
    )
    const adapter = new PortAdapter()
    client = await Workbench.open({ home, harnesses: { durable: () => adapter } })
    const task = await client.createTask({
      project: 'app',
      slug: 'lane',
      intent: 'serve it',
      workspace: 'worktree',
    })
    const assigned = String(task.prepared?.port)

    const first = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
    expect(first.spec.env?.PORT).toBe(assigned)
    expect(adapter.launches[0]?.env?.PORT).toBe(assigned)

    const shell = await client.spawn({
      id: `${task.id}/shell` as LaneId,
      task: task.id,
      kind: 'shell',
      cwd: task.worktree,
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)'],
    })
    expect(shell.spec.env?.PORT).toBe(assigned)
    await client.closeLane(shell.id)

    await client.stopAgent(task.id)
    const again = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'again' })
    expect(again.spec.env?.PORT).toBe(assigned)
    expect(adapter.launches.at(-1)?.env?.PORT).toBe(assigned)
    await client.stopAgent(task.id)

    const shared = await client.createTask({
      project: 'app',
      slug: 'shared-lane',
      intent: 'share it',
      workspace: 'checkout',
    })
    const sharedLane = await client.startAgent({
      task: shared.id,
      cwd: shared.worktree,
      prompt: 'go',
    })
    expect(sharedLane.spec.env?.PORT).toBeUndefined()
    expect(adapter.launches.at(-1)?.env?.PORT).toBeUndefined()
  })
})
