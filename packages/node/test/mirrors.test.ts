import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { checkOut, copyCheckout, Mirrors, mirrorFolder } from '../src/checkout.ts'

// A node's warm mirrors (design §12.5): a repository is cloned over the
// network once, and every checkout after is a copy on this disk — fetched
// first, so a task's branch is as the repository has it now, and used as it
// is, said, where it cannot be fetched.

describe('a node’s warm mirror of a repository', () => {
  it('is made once, checked out from, and leaves the checkout’s origin the repository itself', async () => {
    const repo = mkrepo()
    const home = tmp('tade-node-')
    const said: string[] = []
    const mirrors = new Mirrors({ home, say: (m) => said.push(m) })
    const mirror = await mirrors.warm(repo.root)
    expect(mirror).toBe(mirrorFolder(home, repo.root))
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(dir, { from: repo.root, branch: 'tade/x', base: repo.head() }, mirror)
    expect(runGit(dir, 'remote', 'get-url', 'origin').trim()).toBe(repo.root)
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(repo.head())
    // Copied, never linked: nothing in the box shares a file with the mirror.
    expect(existsSync(join(dir, '.git', 'objects', 'info', 'alternates'))).toBe(false)
    expect(said).toEqual([])
  })

  it('is fetched before each use, so a branch pushed since is the one checked out', async () => {
    const repo = mkrepo()
    const home = tmp('tade-node-')
    const mirrors = new Mirrors({ home, say: () => {} })
    await mirrors.warm(repo.root)
    repo.git('checkout', '-q', '-b', 'tade/later')
    const later = repo.commit('pushed since', { 'later.txt': 'later\n' })
    repo.git('checkout', '-q', 'main')
    const dir = join(tmp('tade-box-'), 'w')
    await checkOut(
      dir,
      { from: repo.root, branch: 'tade/later', base: repo.head() },
      await mirrors.warm(repo.root),
    )
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(later)
  })

  it('fetches once at a time, however many starts ask for it together', async () => {
    const repo = mkrepo()
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
    const all = await Promise.all([1, 2, 3].map(() => mirrors.warm(repo.root)))
    expect(new Set(all).size).toBe(1)
    expect(runGit(all[0] as string, 'rev-parse', 'main').trim()).toBe(repo.head())
  })

  it('serves what it has where it cannot be fetched, and says so', async () => {
    const repo = mkrepo()
    const said: string[] = []
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: (m) => said.push(m) })
    const mirror = await mirrors.warm(repo.root)
    // The repository gone from where it was: what a forge down looks like from here.
    renameSync(repo.root, `${repo.root}-gone`)
    expect(await mirrors.warm(repo.root)).toBe(mirror)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/could not be fetched, so what it held is used/)
  })

  it('refuses where it cannot even be made, in git’s words', async () => {
    const mirrors = new Mirrors({ home: tmp('tade-node-'), say: () => {} })
    await expect(mirrors.warm(join(tmp('tade-none-'), 'nothing'))).rejects.toThrow(
      /git clone failed/,
    )
  })
})

describe('a checkout copied from an environment’s', () => {
  it('keeps what was installed in it, and is moved onto the task’s branch as the repository has it now', async () => {
    const repo = mkrepo()
    repo.commit('ignore deps', { '.gitignore': 'deps/\n' })
    const home = tmp('tade-node-')
    const mirrors = new Mirrors({ home, say: () => {} })
    const envCheckout = join(home, 'environment')
    await checkOut(
      envCheckout,
      { from: repo.root, branch: 'tade/setup', base: repo.head() },
      await mirrors.warm(repo.root),
    )
    mkdirSync(join(envCheckout, 'deps'))
    writeFileSync(join(envCheckout, 'deps', 'one'), 'installed\n')
    // The task's branch pushed after the environment was built.
    repo.git('checkout', '-q', '-b', 'tade/task')
    const theirs = repo.commit('the task so far', { 'task.txt': 'so far\n' })
    repo.git('checkout', '-q', 'main')
    const dir = join(tmp('tade-box-'), 'w')
    const trailers = ['Tade-Task: api/task']
    await copyCheckout(
      envCheckout,
      dir,
      { from: repo.root, branch: 'tade/task', base: repo.head(), trailers },
      await mirrors.warm(repo.root),
    )
    expect(readFileSync(join(dir, 'deps', 'one'), 'utf8')).toBe('installed\n')
    expect(runGit(dir, 'rev-parse', 'HEAD').trim()).toBe(theirs)
    expect(runGit(dir, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('tade/task')
    expect(readFileSync(join(dir, '.git', 'hooks', 'commit-msg'), 'utf8')).toContain(
      'Tade-Task: api/task',
    )
    // The environment's own checkout is untouched by the task's.
    expect(runGit(envCheckout, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('tade/setup')
  })
})
