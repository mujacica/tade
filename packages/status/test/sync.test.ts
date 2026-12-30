import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { syncVerdict } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { lookSync, moveSync, uncommitted } from '../src/sync.ts'

// Keeping a branch in step with origin, as git sees it (`sync.ts`): real
// repositories — a checkout with an origin, and a second clone of it pushing
// there — never a mocked git.

/** A checkout with an origin, and another clone of it that has pushed `files` there. */
function pushedElsewhere(files: Record<string, string>) {
  const here = mkrepo({ remote: true })
  const there = join(tmp('tade-there-'), 'repo')
  runGit(here.root, 'clone', '-q', here.remote as string, there)
  for (const [path, text] of Object.entries(files)) writeFileSync(join(there, path), text)
  runGit(there, 'add', '-A')
  runGit(there, 'commit', '-q', '-m', 'work elsewhere')
  runGit(there, 'push', '-q', 'origin', 'main')
  return { here, there, theirs: runGit(there, 'rev-parse', 'HEAD').trim() }
}

const look = (root: string, over: Partial<Parameters<typeof lookSync>[0]> = {}) =>
  lookSync({ project: 'app', root, fetchOrigin: true, ...over })

describe('a look at a checkout', () => {
  it('fast-forwards a clean checkout to origin, and the files land', async () => {
    const { here, theirs } = pushedElsewhere({
      'README.md': 'changed elsewhere\n',
      'new.ts': 'x\n',
    })
    const was = here.head()
    const { facts, troubles } = await look(here.root)
    expect(troubles).toEqual([])
    expect(facts).toMatchObject({
      branch: 'main',
      at: { kind: 'checkout' },
      head: was,
      target: { kind: 'one', sha: theirs },
      forward: true,
      behind: 1,
    })
    expect(facts.incoming).toEqual([
      { path: 'README.md', added: false },
      { path: 'new.ts', added: true },
    ])
    const verdict = syncVerdict(facts, 'origin')
    expect(verdict).toMatchObject({ kind: 'move', byRef: false })
    expect(await moveSync(here.root, facts, theirs)).toBeNull()
    expect(here.head()).toBe(theirs)
    expect(readFileSync(join(here.root, 'README.md'), 'utf8')).toBe('changed elsewhere\n')
  })

  it('reads what was fetched last where it is not asked to fetch', async () => {
    const { here } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    const { facts } = await look(here.root, { fetchOrigin: false })
    expect(facts.target.kind).toBe('none')
  })

  it('refuses, naming the path, for a dirty file the incoming commit changes', async () => {
    const { here } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    writeFileSync(join(here.root, 'README.md'), 'somebody is editing this\n')
    const { facts } = await look(here.root)
    const verdict = syncVerdict(facts, 'origin')
    expect(verdict).toMatchObject({ kind: 'refused', paths: ['README.md'] })
    // Nothing moved, and their edit is as they left it.
    expect(readFileSync(join(here.root, 'README.md'), 'utf8')).toBe('somebody is editing this\n')
  })

  it('refuses for an untracked file where the incoming commit adds one, and for an ignored one', async () => {
    const { here } = pushedElsewhere({ 'new.ts': 'theirs\n', 'local.env': 'theirs\n' })
    writeFileSync(join(here.root, 'new.ts'), 'mine, never added\n')
    // Ignored by this checkout's own exclude, which `git merge` would write over without a word.
    writeFileSync(join(here.root, '.git', 'info', 'exclude'), 'local.env\n')
    writeFileSync(join(here.root, 'local.env'), 'TOKEN=mine\n')
    const { facts } = await look(here.root)
    expect(facts.inTheWay).toEqual(['local.env', 'new.ts'])
    const verdict = syncVerdict(facts, 'origin')
    expect(verdict).toMatchObject({ kind: 'refused', paths: ['local.env', 'new.ts'] })
    expect(readFileSync(join(here.root, 'local.env'), 'utf8')).toBe('TOKEN=mine\n')
  })

  it('waits while something is staged, even a file the move does not touch', async () => {
    const { here } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    writeFileSync(join(here.root, 'other.ts'), 'mid-commit\n')
    here.git('add', 'other.ts')
    const { facts } = await look(here.root)
    expect(facts.staged).toEqual(['other.ts'])
    expect(syncVerdict(facts, 'origin').kind).toBe('wait')
  })

  it('waits while somebody holds the index lock', async () => {
    const { here } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    writeFileSync(join(here.root, '.git', 'index.lock'), '')
    const { facts } = await look(here.root)
    expect(facts.committing).toBe(true)
    expect(syncVerdict(facts, 'origin').kind).toBe('wait')
  })

  it('finds a diverged branch, counts each side, and names where they parted', async () => {
    const { here, theirs } = pushedElsewhere({ 'theirs.ts': 'theirs\n' })
    const fork = here.head()
    const mine = here.commit('work here', { 'mine.ts': 'mine\n' })
    const { facts } = await look(here.root)
    expect(facts).toMatchObject({ head: mine, forward: false, ahead: 1, behind: 1, fork })
    expect(syncVerdict(facts, 'origin')).toMatchObject({ kind: 'diverged', target: theirs })
  })

  it('finds nothing to do on a checkout with no origin', async () => {
    const here = mkrepo()
    const { facts, troubles } = await look(here.root)
    expect(troubles).toEqual([])
    expect(facts.target).toEqual({ kind: 'none', why: 'origin has not got this branch' })
  })

  it('moves only the ref of a branch nothing has checked out, and nothing in the checkout', async () => {
    const { here, theirs } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    here.git('checkout', '-q', '-b', 'side')
    const side = here.head()
    writeFileSync(join(here.root, 'README.md'), 'my edit on side\n')
    const { facts } = await look(here.root)
    expect(facts.branch).toBe('side')
    // On a branch origin has not got, the checkout's own branch has nothing to follow…
    expect(facts.target.kind).toBe('none')
    // …and its base, checked out nowhere, moves by its ref alone.
    here.git('checkout', '-q', '--detach')
    const based = await look(here.root)
    expect(based.facts).toMatchObject({ branch: 'main', at: { kind: 'nowhere' } })
    expect(syncVerdict(based.facts, 'origin')).toMatchObject({ kind: 'move', byRef: true })
    expect(await moveSync(here.root, based.facts, theirs)).toBeNull()
    expect(here.git('rev-parse', 'refs/heads/main').trim()).toBe(theirs)
    expect(here.head()).toBe(side)
    expect(readFileSync(join(here.root, 'README.md'), 'utf8')).toBe('my edit on side\n')
  })

  it('never moves a ref that moved after the look', async () => {
    const { here, theirs } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    here.git('checkout', '-q', '--detach')
    const { facts } = await look(here.root)
    expect(facts.at.kind).toBe('nowhere')
    here.git('update-ref', 'refs/heads/main', here.commit('meanwhile', { 'm.ts': 'm\n' }))
    const moved = here.git('rev-parse', 'refs/heads/main').trim()
    expect(await moveSync(here.root, facts, theirs)).not.toBeNull()
    expect(here.git('rev-parse', 'refs/heads/main').trim()).toBe(moved)
  })
})

describe('a branch another worktree has checked out', () => {
  /** The checkout detached, and its branch checked out in a worktree beside it. */
  function inWorktree() {
    const { here, theirs } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    const dir = join(tmp('tade-beside-'), 'main')
    here.git('checkout', '-q', '--detach')
    here.git('worktree', 'add', '-q', dir, 'main')
    return { here, theirs, dir }
  }

  it('is named with the task that works there, or none', async () => {
    const { here, dir } = inWorktree()
    const tasks = [
      { id: 'app/other', dir: here.root },
      { id: 'app/plan', dir },
    ]
    const { facts } = await look(here.root, { tasks })
    expect(facts).toMatchObject({ branch: 'main', at: { kind: 'worktree', dir, task: 'app/plan' } })
    const untold = await look(here.root)
    expect(untold.facts.at).toEqual({ kind: 'worktree', dir, task: null })
  })

  it('is still there once its folder is removed: git holds the branch until it prunes', async () => {
    const { here, dir } = inWorktree()
    rmSync(dir, { recursive: true })
    const { facts } = await look(here.root, { tasks: [{ id: 'app/plan', dir }] })
    expect(facts.at).toEqual({ kind: 'worktree', dir, task: 'app/plan' })
  })
})

describe('an origin that cannot be reached', () => {
  it('is trouble, said, and what was fetched before is still read', async () => {
    const { here, theirs } = pushedElsewhere({ 'README.md': 'changed elsewhere\n' })
    here.git('fetch', '-q', 'origin')
    here.git('remote', 'set-url', 'origin', join(tmp('tade-gone-'), 'nothing.git'))
    const { facts, troubles } = await look(here.root)
    expect(troubles).toHaveLength(1)
    expect(troubles[0]).toMatch(/^main could not be fetched from origin: /)
    expect(facts).toMatchObject({ target: { kind: 'one', sha: theirs }, forward: true, behind: 1 })
  })
})

describe('what is uncommitted', () => {
  it('has both names of a rename, spaces and all, staged', async () => {
    const here = mkrepo()
    here.commit('a file', { 'old name.ts': 'one\ntwo\nthree\n' })
    here.git('mv', 'old name.ts', 'new name.ts')
    writeFileSync(join(here.root, 'README.md'), 'edited\n')
    expect(await uncommitted(here.root)).toEqual({
      dirty: ['README.md', 'new name.ts', 'old name.ts'],
      staged: ['new name.ts', 'old name.ts'],
    })
  })

  it('has a file in conflict, which nothing may move over', async () => {
    const here = mkrepo()
    here.git('checkout', '-q', '-b', 'side')
    here.commit('side', { 'README.md': 'side\n' })
    here.git('checkout', '-q', 'main')
    here.commit('main', { 'README.md': 'main\n' })
    expect(() => here.git('merge', '-q', 'side')).toThrow()
    expect(await uncommitted(here.root)).toEqual({ dirty: ['README.md'], staged: ['README.md'] })
  })

  it('is null where git could not say, never clean', async () => {
    const dir = join(tmp('tade-not-a-repo-'), 'plain')
    mkdirSync(dir)
    expect(await uncommitted(dir)).toBeNull()
  })
})
