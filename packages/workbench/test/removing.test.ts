import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, taskDir } from '@tade/core'
import { collectStatus } from '@tade/status'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { Pool } from '../src/pool.ts'
import { createTask, finishRemovals, removeTask, taskFilePath } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'

// Removing agents several at a time, and a removal Tade stopped in the middle
// of. Twenty-two removed one after another took 75 s on 22 Dec; the window
// now asks for them all at once (`Agents.removeAll`), so what must still be
// one at a time — git's removals in one repository — is held here, and a task
// whose removal has begun is never listed again, nor left half removed.

const config = (root: string) => ConfigSchema.parse({ projects: { shop: { root } } })

async function made(repo: ReturnType<typeof mkrepo>, slug: string, worktreeRoot: string) {
  return createTask({
    home: repo.home,
    project: 'shop',
    root: repo.root,
    slug,
    intent: slug,
    worktreeRoot,
  })
}

describe('removing many tasks at once', () => {
  it('removes twenty worktrees of one repository asked for together, every one', async () => {
    const repo = mkrepo()
    const worktreeRoot = tmp('tade-worktrees-')
    const tasks = []
    for (let i = 0; i < 20; i++) tasks.push(await made(repo, `t${i}`, worktreeRoot))
    const results = await Promise.all(
      tasks.map((task) =>
        removeTask({
          home: repo.home,
          root: repo.root,
          task: task.id,
          worktree: task.worktree,
          branch: task.branch,
          force: true,
        }),
      ),
    )
    // Together, git's lock on the repository failed most of them before.
    expect(results).toEqual(tasks.map(() => ({ removed: true, branchDeleted: true })))
    for (const task of tasks) {
      expect(existsSync(task.worktree)).toBe(false)
      expect(existsSync(taskDir(repo.home, task.id))).toBe(false)
    }
    expect(repo.git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1)
    expect(repo.git('branch', '--list', 'tade/*').trim()).toBe('')
  })

  it('removes twenty tasks sharing the checkout, asked for together, with a line each', async () => {
    const repo = mkrepo()
    const home = tmp('tade-removing-home-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'agents:',
        '  workspace: checkout',
        'projects:',
        '  shop:',
        `    root: ${repo.root}`,
        '',
      ].join('\n'),
    )
    const client = await Workbench.open({ home, version: '9.9.9' })
    try {
      const ids: string[] = []
      for (let i = 0; i < 20; i++) {
        ids.push((await client.createTask({ project: 'shop', slug: `t${i}`, intent: `t${i}` })).id)
      }
      const results = await Promise.all(
        ids.map((task) =>
          client.removeTask({
            root: repo.root,
            worktree: repo.root,
            branch: 'main',
            task,
            force: true,
          }),
        ),
      )
      expect(results.every((one) => one.removed)).toBe(true)
      for (const task of ids) expect(existsSync(taskDir(home, task))).toBe(false)
      const lines = await client.events({ types: ['task_removed'] })
      expect(lines.map((one) => one.task).sort()).toEqual([...ids].sort())
      // The checkout everybody shares is untouched.
      expect(existsSync(join(repo.root, '.git'))).toBe(true)
      await client.runsSettled()
    } finally {
      await client.close()
    }
  })
})

describe('a removal begun', () => {
  it('is not listed by status from the moment it is written down', async () => {
    const repo = mkrepo()
    const worktreeRoot = tmp('tade-worktrees-')
    const task = await made(repo, 'refunds', worktreeRoot)
    const look = () =>
      collectStatus({
        config: config(repo.root),
        now: Date.now(),
        home: tmp('tade-home-'),
        tadeHome: repo.home,
        pr: false,
      })
    const listed = async () => (await look()).projects.flatMap((one) => one.tasks.map((t) => t.id))
    expect(await listed()).toContain(task.id)
    // What a removal writes before git touches anything, and a crash leaves.
    const file = parse(readFileSync(taskFilePath(repo.home, task.id), 'utf8'))
    file.removing = {
      at: new Date().toISOString(),
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      force: true,
    }
    writeFileSync(taskFilePath(repo.home, task.id), JSON.stringify(file))
    expect(await listed()).not.toContain(task.id)
    // And no warning about a worktree it still has, or a folder left over.
    expect((await look()).warnings.join('\n')).not.toContain('refunds')
  })

  it('that failed is listed again, with its reason', async () => {
    const repo = mkrepo()
    const worktreeRoot = tmp('tade-worktrees-')
    const task = await made(repo, 'refunds', worktreeRoot)
    // A locked worktree: git refuses, and it stays.
    repo.git('worktree', 'lock', task.worktree)
    await expect(
      removeTask({
        home: repo.home,
        root: repo.root,
        task: task.id,
        worktree: task.worktree,
        branch: task.branch,
        force: true,
      }),
    ).rejects.toThrow(/git worktree remove failed/)
    expect(existsSync(task.worktree)).toBe(true)
    const file = parse(readFileSync(taskFilePath(repo.home, task.id), 'utf8'))
    expect(file.removing).toBeUndefined()
  })

  it('that Tade stopped in the middle of is finished on the next open, and said', async () => {
    for (const where of ['before git', 'after git'] as const) {
      const repo = mkrepo()
      const worktreeRoot = tmp('tade-worktrees-')
      const task = await made(repo, 'refunds', worktreeRoot)
      const path = taskFilePath(repo.home, task.id)
      const file = parse(readFileSync(path, 'utf8'))
      file.removing = {
        at: new Date().toISOString(),
        root: repo.root,
        worktree: task.worktree,
        branch: task.branch,
        force: true,
      }
      writeFileSync(path, JSON.stringify(file))
      // Killed after git took the worktree and before its folder went.
      if (where === 'after git') repo.git('worktree', 'remove', '--force', task.worktree)

      const log = await EventLog.open({ path: join(repo.home, 'events.jsonl'), indexPath: null })
      try {
        const done = await finishRemovals({ home: repo.home, config: config(repo.root), log })
        expect(done.map((one) => one.task)).toEqual([task.id])
        expect(existsSync(task.worktree)).toBe(false)
        expect(existsSync(taskDir(repo.home, task.id))).toBe(false)
        expect(repo.git('branch', '--list', task.branch).trim()).toBe('')
        expect(await log.read({ types: ['warning'] })).toEqual([])
      } finally {
        await log.close()
      }
    }
  })

  it('is finished by opening the workbench, with the line its removal never wrote', async () => {
    const repo = mkrepo()
    const home = repo.home
    writeFileSync(join(home, 'config.yaml'), `projects:\n  shop:\n    root: ${repo.root}\n`)
    const task = await made(repo, 'refunds', tmp('tade-worktrees-'))
    const path = taskFilePath(home, task.id)
    const file = parse(readFileSync(path, 'utf8'))
    file.removing = {
      at: new Date().toISOString(),
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      force: true,
    }
    writeFileSync(path, JSON.stringify(file))
    const client = await Workbench.open({ home, version: '9.9.9' })
    try {
      expect(existsSync(taskDir(home, task.id))).toBe(false)
      expect(existsSync(task.worktree)).toBe(false)
      const lines = await client.events({ types: ['task_removed'], task: task.id })
      expect(lines).toHaveLength(1)
      expect(lines[0]?.detail.finished).toContain('begun before Tade last closed')
    } finally {
      await client.close()
    }
  })
})

/** A promise and what settles it, as `Promise.withResolvers` gives one. */
function gated(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('a pool', () => {
  it('does at most so many at once, and every one in the order asked', async () => {
    const pool = new Pool(3)
    let now = 0
    let most = 0
    const started: number[] = []
    const gates = Array.from({ length: 8 }, () => gated())
    const all = gates.map((gate, i) =>
      pool.run(async () => {
        started.push(i)
        most = Math.max(most, ++now)
        await gate.promise
        now--
        return i
      }),
    )
    // Let each go only once it is running, so the count is of what ran together.
    for (const [i, gate] of gates.entries()) {
      while (!started.includes(i)) await new Promise((go) => setImmediate(go))
      gate.resolve()
    }
    expect(await Promise.all(all)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(started).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    expect(most).toBe(3)
  })

  it('goes on after one that failed', async () => {
    const pool = new Pool(1)
    await expect(pool.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no')
    expect(await pool.run(async () => 'yes')).toBe('yes')
  })
})
