import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, keptDir, keptOf, TODO_READS, todoKept, todosFrom } from '@tade/core'
import { worktreeLoss } from '@tade/status'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { keepWork, keptFor, letGoUnless } from '../src/kept.ts'
import { sweepDisk } from '../src/sweep.ts'
import { Workbench } from '../src/workbench.ts'

// Removing an agent keeps what main lacks of its work before git deletes
// anything, and brings it back: uncommitted edits, untracked files, and the
// commits of a branch or of a detached HEAD. Where it cannot be kept, nothing
// is removed. Where main has all of it, nothing is kept and nothing is said.

let tade: Workbench | null = null
afterEach(async () => {
  await tade?.close()
  tade = null
})

async function world() {
  const repo = mkrepo()
  const home = tmp('tade-kept-home-')
  writeFileSync(
    join(home, 'config.yaml'),
    `agents:\n  workspace: worktree\nprojects:\n  shop:\n    root: ${repo.root}\n`,
  )
  const client = await Workbench.open({ home, version: '9.9.9' })
  tade = client
  const made = (slug: string) => client.createTask({ project: 'shop', slug, intent: slug })
  type Made = Awaited<ReturnType<typeof made>>
  const remove = (task: Made) =>
    client.removeTask({
      root: repo.root,
      worktree: task.worktree,
      branch: task.branch,
      task: task.id,
      force: true,
    })
  const back = async (task: Made) => {
    const { task: id } = await client.bringBackKept({ task: task.id, by: 'you' })
    return { id, at: join(home, 'worktrees', id.replace('/', '-')) }
  }
  const refs = () => runGit(repo.root, 'for-each-ref', '--format=%(refname)', 'refs/tade/kept')
  const todo = async (task: Made) => {
    const all = todosFrom(await client.log.read({ types: [...TODO_READS] }))
    return all.find((one) => one.work.some((work) => work.task === task.id))
  }
  const sweep = () =>
    sweepDisk(
      {
        home,
        config: () => ConfigSchema.parse({ projects: { shop: { root: repo.root } } }),
        log: client.log,
        lanes: () => [],
        adapters: () => [],
      },
      { apply: true, signal: new AbortController().signal },
    )
  return { repo, home, client, made, remove, back, refs, todo, sweep }
}

describe('removing an agent whose work main lacks', () => {
  it('keeps uncommitted edits, and brings them back as they were', async () => {
    const w = await world()
    const task = await w.made('edits')
    writeFileSync(join(task.worktree, 'README.md'), '# edited\n')
    expect(await w.remove(task)).toMatchObject({ removed: true, kept: { files: 1, commits: 0 } })
    expect(existsSync(task.worktree)).toBe(false)
    const back = await w.back(task)
    expect(readFileSync(join(back.at, 'README.md'), 'utf8')).toBe('# edited\n')
    expect(runGit(back.at, 'status', '--porcelain')).toContain('README.md')
  })

  it('keeps an untracked file to itself, and leaves what git ignores', async () => {
    const w = await world()
    w.repo.commit('ignore', { '.gitignore': 'built\n' })
    const task = await w.made('untracked')
    writeFileSync(join(task.worktree, 'a note.txt'), 'mine\n')
    writeFileSync(join(task.worktree, 'built'), 'again\n')
    const blob = runGit(task.worktree, 'hash-object', 'a note.txt').trim()
    expect(await w.remove(task)).toMatchObject({ removed: true, kept: { files: 1, commits: 0 } })
    const copy = await keptFor(w.home, task.id)
    // It may be a key: nobody else's to read, and not in the repository.
    expect(statSync(copy?.path ?? '').mode & 0o777).toBe(0o700)
    expect(() => runGit(w.repo.root, 'cat-file', '-e', blob)).toThrow()
    const back = await w.back(task)
    expect(readFileSync(join(back.at, 'a note.txt'), 'utf8')).toBe('mine\n')
    expect(existsSync(join(back.at, 'built'))).toBe(false)
  })

  it('keeps a commit on a detached HEAD, which no branch had', async () => {
    const w = await world()
    const task = await w.made('detached')
    runGit(task.worktree, 'checkout', '-q', '--detach')
    const sha = w.repo.commit('on no branch', { 'free.ts': 'free\n' }, task.worktree)
    expect(await w.remove(task)).toMatchObject({ removed: true, kept: { files: 0, commits: 1 } })
    expect(runGit(w.repo.root, 'for-each-ref', '--contains', sha)).toContain('refs/tade/kept/')
    const back = await w.back(task)
    expect(w.repo.head(back.at)).toBe(sha)
  })

  it('keeps a commit on its branch, though the branch goes, and brings it back once', async () => {
    const w = await world()
    const task = await w.made('branch')
    const sha = w.repo.commit('the door', { 'door.ts': 'mine\n' }, task.worktree)
    expect(await w.remove(task)).toMatchObject({ branchDeleted: true, kept: { commits: 1 } })
    expect(runGit(w.repo.root, 'branch', '--list', task.branch).trim()).toBe('')
    // The to-do list offers it, and its removal's line says what was kept.
    const item = await w.todo(task)
    expect(item && todoKept(item).map((one) => one.task)).toEqual([task.id])
    const [line] = await w.client.events({ types: ['task_removed'] })
    expect(keptOf(line?.detail ?? {})).toMatchObject({ commits: 1 })

    const back = await w.back(task)
    expect(w.repo.head(back.at)).toBe(sha)
    const after = await w.todo(task)
    expect(after && todoKept(after)).toEqual([])
    expect(after?.work.map((one) => one.task)).toEqual([task.id, back.id])
  })

  it('removes nothing when the copy fails, and says why', async () => {
    const w = await world()
    const task = await w.made('full')
    writeFileSync(join(task.worktree, 'note.txt'), 'mine\n')
    const kept = keptDir(w.home, 'shop')
    mkdirSync(join(kept, '..'), { recursive: true })
    writeFileSync(kept, 'a file where the folder goes')
    const went = await w.remove(task)
    expect(went).toMatchObject({
      removed: false,
      reason: expect.stringMatching(/^its work could not be kept, so nothing was removed: /),
    })
    expect(readFileSync(join(task.worktree, 'note.txt'), 'utf8')).toBe('mine\n')
    expect(runGit(w.repo.root, 'branch', '--list', task.branch)).toContain(task.branch)
    // With the trouble gone it can be asked for again.
    rmSync(kept)
    expect(await w.remove(task)).toMatchObject({ removed: true, kept: { files: 1 } })
  })
})

describe('a removal git stopped halfway through', () => {
  it('lets go of its copy only where the worktree still has all of it', async () => {
    const w = await world()
    const task = await w.made('stopped')
    writeFileSync(join(task.worktree, 'README.md'), '# edited\n')
    const ask = { ...task, home: w.home, root: w.repo.root, task: task.id }
    const whole = await keepWork(ask)
    if (!whole) throw new Error('nothing was kept')
    expect(await letGoUnless(whole, task.worktree)).toBe(false)
    expect(await keptFor(w.home, task.id)).toBeNull()

    const half = await keepWork(ask)
    if (!half) throw new Error('nothing was kept')
    // Deleted, it is one changed file still, and its edit is only in the copy.
    rmSync(join(task.worktree, 'README.md'))
    expect(await letGoUnless(half, task.worktree)).toBe(true)
    expect(await keptFor(w.home, task.id)).toMatchObject({ id: half.id })
  })
})

describe('removing an agent whose work is all on main', () => {
  it('asks nothing and keeps nothing of commits picked across, the same lines changed since', async () => {
    const w = await world()
    const task = await w.made('landed')
    const own = w.repo.commit(
      `Fix the door\n\nTade-Task: ${task.id}`,
      { 'door.ts': 'mine\n' },
      task.worktree,
    )
    const other = w.repo.commit(
      'Fix the window\n\nTade-Task: shop/window',
      { 'window.ts': 'theirs\n' },
      task.worktree,
    )
    w.repo.commit('main moved on', { 'main.ts': 'on\n' })
    runGit(w.repo.root, 'cherry-pick', own, other)
    w.repo.commit('changed since', { 'door.ts': 'newer\n', 'window.ts': 'newer\n' })
    const loss = await worktreeLoss(task.worktree, 'main', 5_000, 5_000, task.branch)
    expect(loss).toMatchObject({ dirty: [], unique: false, commits: [], problem: null })
    expect(await w.remove(task)).toEqual({ removed: true, branchDeleted: true })
    expect(await keptFor(w.home, task.id)).toBeNull()
    expect(w.refs()).toBe('')
  })

  it('names only the commits that are missing, where some are on main', async () => {
    const w = await world()
    const task = await w.made('half')
    const one = w.repo.commit('Fix the door', { 'door.ts': 'mine\n' }, task.worktree)
    const two = w.repo.commit('Fix the lock', { 'lock.ts': 'mine\n' }, task.worktree)
    w.repo.commit('main moved on', { 'main.ts': 'on\n' })
    runGit(w.repo.root, 'cherry-pick', one)
    w.repo.commit('changed since', { 'door.ts': 'newer\n' })
    const loss = await worktreeLoss(task.worktree, 'main', 5_000, 5_000, task.branch)
    expect(loss).toMatchObject({ unique: true, commits: [{ sha: two, subject: 'Fix the lock' }] })
    expect(await w.remove(task)).toMatchObject({ kept: { files: 0, commits: 1 } })
  })
})

describe('how long a copy stays', () => {
  it('stays while main lacks its work, and goes once main has all of it', async () => {
    const w = await world()
    const task = await w.made('later')
    w.repo.commit('the door', { 'door.ts': 'mine\n' }, task.worktree)
    writeFileSync(join(task.worktree, 'note.txt'), 'mine\n')
    await w.remove(task)
    expect((await w.sweep()).trouble).toEqual([])
    expect(await keptFor(w.home, task.id)).not.toBeNull()
    expect(w.refs()).not.toBe('')

    w.repo.commit('the commit alone', { 'door.ts': 'mine\n' })
    await w.sweep()
    expect(await keptFor(w.home, task.id)).not.toBeNull()

    w.repo.commit('and the note', { 'note.txt': 'mine\n' })
    await w.sweep()
    expect(await keptFor(w.home, task.id)).toBeNull()
    expect(w.refs()).toBe('')
    const item = await w.todo(task)
    expect(item && todoKept(item)).toEqual([])
  })
})
