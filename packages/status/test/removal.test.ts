import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit } from '../../../test/fixtures/mkrepo.ts'
import { worktreeLoss } from '../src/removal.ts'

describe('the work removing a worktree would lose', () => {
  it('warns about nothing in a clean worktree that is merely behind main', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('behind', { project: 'p' })
    repo.commit('main moved on', { 'main.ts': 'theirs\n' })

    await expect(worktreeLoss(worktree, 'main')).resolves.toMatchObject({
      branch: 'tade/behind',
      dirty: [],
      unique: false,
      problem: null,
    })
  })

  it('warns about nothing when a merge was redone on main under another commit id', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('redone', { project: 'p' })
    const feature = repo.commit('the feature', { 'feature.ts': 'mine\n' }, worktree)
    repo.commit('main moved on', { 'main.ts': 'theirs\n' })
    runGit(worktree, 'merge', '-q', '--no-ff', '-m', 'merge main into the feature', 'main')
    const mergedHere = repo.head(worktree)
    // The same two parents and the same tree, merged in the other order on main. Neither
    // merge commit is an ancestor of the other, so ancestry alone calls this unmerged.
    runGit(repo.root, 'merge', '-q', '--no-ff', '-m', 'redone on main', feature)
    expect(repo.head()).not.toBe(mergedHere)
    expect(runGit(worktree, 'rev-list', '--count', 'main..HEAD').trim()).toBe('1')

    await expect(worktreeLoss(worktree, 'main')).resolves.toMatchObject({
      dirty: [],
      unique: false,
      problem: null,
    })
  })

  it('warns about a real uncommitted change in the worktree itself', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('dirty', { project: 'p' })
    repo.write({ 'notes.txt': 'not committed\n' }, worktree)

    await expect(worktreeLoss(worktree, 'main')).resolves.toMatchObject({
      dirty: ['notes.txt'],
      xy: { 'notes.txt': '??' },
      unique: false,
      problem: null,
    })
  })

  it('warns about a real commit whose content main lacks', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('unique', { project: 'p' })
    repo.commit('the unique work', { 'unique.ts': 'mine\n' }, worktree)

    await expect(worktreeLoss(worktree, 'main')).resolves.toMatchObject({
      dirty: [],
      unique: true,
      problem: null,
    })
  })

  it('treats a merge conflict as content main does not already have', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('conflict', { project: 'p' })
    repo.commit('ours', { 'conflict.ts': 'mine\n' }, worktree)
    repo.commit('theirs', { 'conflict.ts': 'theirs\n' })

    await expect(worktreeLoss(worktree, 'main')).resolves.toMatchObject({
      dirty: [],
      unique: true,
      problem: null,
    })
  })

  it('is unknown, never clean, when the base or the worktree cannot be read', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('unread', { project: 'p' })
    const base = await worktreeLoss(worktree, 'no-such-base')
    expect(base).toMatchObject({ branch: 'tade/unread', dirty: [], unique: null })
    expect(base.problem).toContain('git could not resolve no-such-base')

    const missing = await worktreeLoss(join(repo.root, 'missing'), 'main')
    expect(missing).toMatchObject({ dirty: null, unique: null })
    expect(missing.problem).toContain('git status failed')
  })
})
