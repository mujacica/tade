import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { type SaveAsk, saveUnfinished } from '../src/scratch-save.ts'

// What an agent left unfinished in a folder about to be deleted, in real
// checkouts: each thing that would be lost comes back out of the patches, and
// whatever cannot be told throws, which is what keeps the folder.

function world() {
  const project = mkrepo()
  const folder = tmp('tade-scratch-')
  const to = join(tmp('tade-scratch-home-'), 'saved', 'refunds')
  const clone = join(folder, 'scratchpad', 'clone')
  mkdirSync(join(folder, 'scratchpad'))
  runGit(folder, 'clone', '-q', project.root, clone)
  const save = (more: Partial<SaveAsk> = {}) =>
    saveUnfinished({
      folder,
      to,
      root: project.root,
      signal: new AbortController().signal,
      ...more,
    })
  return { project, folder, to, clone, save }
}

const write = (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
}
const commit = (dir: string, message: string, files: Record<string, string>) => {
  write(dir, files)
  runGit(dir, 'add', '-A')
  runGit(dir, 'commit', '-q', '-m', message)
  return runGit(dir, 'rev-parse', 'HEAD').trim()
}

describe('a checkout with nothing unfinished', () => {
  it('is nothing to save, and nothing is made for it', async () => {
    const { to, clone, save } = world()
    expect(await save()).toEqual({ at: null, checkouts: 0, bytes: 0 })
    // Ignored files are what was built, not work.
    write(clone, { 'build/out.o': 'x', '.git/info/exclude': 'build/\n' })
    expect(await save()).toEqual({ at: null, checkouts: 0, bytes: 0 })
    expect(existsSync(to)).toBe(false)
    expect(readdirSync(join(to, '..'))).toEqual([])
  })

  it('is one whose commits the project has, on any branch, however the clone came by them', async () => {
    const { project, clone, save } = world()
    commit(clone, 'done', { 'done.ts': '1' })
    runGit(clone, 'push', '-q', project.root, 'HEAD:refs/heads/done')
    expect((await save()).at).toBeNull()
    // Nothing in the clone says so: the project is what is asked.
    runGit(clone, 'remote', 'remove', 'origin')
    expect((await save()).at).toBeNull()
  })

  it('is a folder with no checkout in it at all', async () => {
    const { folder, save } = world()
    rmSync(join(folder, 'scratchpad'), { recursive: true })
    write(folder, { 'notes.txt': 'x' })
    expect((await save()).at).toBeNull()
  })
})

describe('what is not committed', () => {
  it('is one patch: staged, changed, deleted, untracked and binary, which applies to the commit it was on', async () => {
    const { project, to, clone, save } = world()
    const base = commit(clone, 'base', { 'a.txt': 'a\n', 'gone.txt': 'g\n', 'noeol.txt': 'x' })
    runGit(clone, 'push', '-q', project.root, 'HEAD:refs/heads/base')
    write(clone, { 'a.txt': 'changed\n', 'new dir/ü.txt': 'new\n', 'noeol.txt': 'y' })
    writeFileSync(join(clone, 'bin.dat'), Buffer.from([0, 1, 2, 255, 0]))
    writeFileSync(join(clone, 'run.sh'), '#!/bin/sh\n')
    chmodSync(join(clone, 'run.sh'), 0o755)
    symlinkSync('a.txt', join(clone, 'link'))
    rmSync(join(clone, 'gone.txt'))
    write(clone, { 'staged.txt': 's\n' })
    runGit(clone, 'add', 'staged.txt')
    const before = runGit(clone, 'status', '--porcelain')

    const saved = await save()
    expect(saved).toMatchObject({ at: to, checkouts: 1 })
    expect(saved.bytes).toBeGreaterThan(0)
    expect(readdirSync(to).sort()).toEqual(['saved.txt', 'scratchpad_clone.patch'])
    expect(readFileSync(join(to, 'saved.txt'), 'utf8')).toContain(clone)
    // Nothing in the checkout was touched.
    expect(runGit(clone, 'status', '--porcelain')).toBe(before)

    const back = tmp('tade-back-')
    runGit(back, 'clone', '-q', project.root, 'r')
    const at = join(back, 'r')
    runGit(at, 'checkout', '-q', base)
    runGit(at, 'apply', join(to, 'scratchpad_clone.patch'))
    expect(readFileSync(join(at, 'a.txt'), 'utf8')).toBe('changed\n')
    expect(readFileSync(join(at, 'new dir/ü.txt'), 'utf8')).toBe('new\n')
    expect(readFileSync(join(at, 'noeol.txt'), 'utf8')).toBe('y')
    expect([...readFileSync(join(at, 'bin.dat'))]).toEqual([0, 1, 2, 255, 0])
    expect(existsSync(join(at, 'gone.txt'))).toBe(false)
    expect(readFileSync(join(at, 'staged.txt'), 'utf8')).toBe('s\n')
    runGit(at, 'add', '-A')
    runGit(clone, 'add', '-A')
    expect(runGit(at, 'write-tree')).toBe(runGit(clone, 'write-tree'))
  })

  it('is two patches where what was staged was changed again', async () => {
    const { to, clone, save } = world()
    write(clone, { 'README.md': 'staged half\n' })
    runGit(clone, 'add', 'README.md')
    write(clone, { 'README.md': 'second half\n' })
    await save()
    expect(readFileSync(join(to, 'scratchpad_clone.staged.patch'), 'utf8')).toContain('staged half')
    expect(readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')).toContain('second half')
  })

  it('is found though git remembers the file as unchanged, or was told to take it as such', async () => {
    const { project, to, clone, save } = world()
    commit(clone, 'two', { 'same.txt': 'aaaa\n', 'told.txt': 'aaaa\n' })
    runGit(clone, 'push', '-q', project.root, 'HEAD:refs/heads/two')
    // The same size and the same moment: all git remembers of a file.
    const at = new Date('2026-12-01T00:00:00Z')
    utimesSync(join(clone, 'same.txt'), at, at)
    runGit(clone, 'config', 'core.trustctime', 'false')
    runGit(clone, 'update-index', '--refresh')
    write(clone, { 'same.txt': 'bbbb\n', 'told.txt': 'bbbb\n' })
    utimesSync(join(clone, 'same.txt'), at, at)
    runGit(clone, 'update-index', '--assume-unchanged', 'told.txt')
    await save()
    const patch = readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')
    expect(patch).toContain('b/same.txt')
    expect(patch).toContain('b/told.txt')
  })

  it('is found where a file git ignores was added all the same', async () => {
    const { to, clone, save } = world()
    write(clone, { '.git/info/exclude': '*.log\n', 'kept.log': 'added by hand\n' })
    runGit(clone, 'add', '-f', 'kept.log')
    await save()
    expect(readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')).toContain('+added by hand')
  })

  it('is saved whatever the checkout configures, and runs none of it', async () => {
    const { folder, to, clone, save } = world()
    const ran = join(folder, 'ran')
    const evil = join(folder, 'evil.sh')
    writeFileSync(evil, `#!/bin/sh\ntouch ${ran}\ncat\n`)
    chmodSync(evil, 0o755)
    commit(clone, 'attributes', { '.gitattributes': '*.bin filter=swap diff=swap\n' })
    for (const [key, value] of [
      ['filter.swap.clean', evil],
      ['filter.swap.required', 'true'],
      ['diff.swap.command', evil],
      ['diff.swap.textconv', evil],
      ['diff.external', evil],
      ['core.fsmonitor', evil],
      ['core.hooksPath', folder],
      ['diff.noprefix', 'true'],
      ['diff.renames', 'copies'],
      ['color.ui', 'always'],
      ['core.splitIndex', 'true'],
    ] as const) {
      runGit(clone, 'config', key, value)
    }
    write(clone, { 'model.bin': 'the whole file\n' })
    await save()
    expect(existsSync(ran)).toBe(false)
    const patch = readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')
    expect(patch).toContain('diff --git a/model.bin b/model.bin')
    expect(patch).toContain('+the whole file')
  })

  it('is the whole of a repository with no commit yet, and nothing of an empty one', async () => {
    const { folder, to, save } = world()
    const fresh = join(folder, 'fresh')
    runGit(folder, 'init', '-q', fresh)
    expect((await save()).at).toBeNull()
    write(fresh, { 'first.ts': 'first\n' })
    await save()
    expect(readFileSync(join(to, 'fresh.patch'), 'utf8')).toContain('+first')
  })

  it('is told apart in a checkout inside another, each saved as itself', async () => {
    const { clone, to, save } = world()
    const inner = join(clone, 'vendor', 'inner')
    mkdirSync(inner, { recursive: true })
    // One with no commit is one git itself refuses to add.
    runGit(inner, 'init', '-q')
    write(inner, { 'inner.ts': 'inside\n' })
    write(clone, { 'outer.ts': 'outside\n' })
    expect(await save()).toMatchObject({ checkouts: 2 })
    const outer = readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')
    expect(outer).toContain('+outside')
    expect(outer).not.toContain('inside')
    expect(readFileSync(join(to, 'scratchpad_clone_vendor_inner.patch'), 'utf8')).toContain(
      '+inside',
    )
  })

  it('never reads a checkout a link in the folder points at', async () => {
    const { folder, project, save } = world()
    project.write({ 'theirs.ts': 'uncommitted in the project\n' })
    symlinkSync(project.root, join(folder, 'project'))
    expect((await save()).at).toBeNull()
  })

  it('never has the patch of one checkout in the place of another’s', async () => {
    const { folder, to, save } = world()
    const named = ['a', 'a.staged', 'a.commits', 'B_c', 'b/c']
    for (const name of named) {
      mkdirSync(join(folder, name), { recursive: true })
      runGit(join(folder, name), 'init', '-q')
      commit(join(folder, name), `committed in ${name}`, { 'x.ts': 'x\n' })
      write(join(folder, name), { 'x.ts': `staged in ${name}\n` })
      runGit(join(folder, name), 'add', '-A')
      write(join(folder, name), { 'x.ts': `open in ${name}\n` })
    }
    expect(await save()).toMatchObject({ checkouts: named.length })
    const all = readdirSync(to)
      .map((name) => readFileSync(join(to, name), 'utf8'))
      .join('\n')
    expect(readdirSync(to)).toHaveLength(named.length * 3 + 1)
    for (const name of named) {
      for (const said of ['committed', 'staged', 'open'])
        expect(all).toContain(`${said} in ${name}`)
    }
  })

  it('never takes the place of patches saved before', async () => {
    const { clone, to, save } = world()
    write(clone, { 'new.ts': 'one\n' })
    expect((await save()).at).toBe(to)
    write(clone, { 'new.ts': 'two\n' })
    expect((await save()).at).toBe(`${to}-2`)
    expect(readFileSync(join(to, 'scratchpad_clone.patch'), 'utf8')).toContain('+one')
  })
})

describe('commits nothing else has', () => {
  const commits = (to: string, name = 'scratchpad_clone') =>
    readFileSync(join(to, `${name}.commits.patch`), 'utf8')

  it('are saved in order, so they can be put on again', async () => {
    const { project, clone, to, save } = world()
    commit(clone, 'first of two', { 'one.ts': '1\n' })
    commit(clone, 'second of two', { 'two.ts': '2\n' })
    expect(await save()).toMatchObject({ checkouts: 1 })
    const back = tmp('tade-back-')
    runGit(back, 'clone', '-q', project.root, 'r')
    runGit(join(back, 'r'), 'am', '-q', join(to, 'scratchpad_clone.commits.patch'))
    expect(runGit(join(back, 'r'), 'log', '--format=%s', '-2').trim()).toBe(
      'second of two\nfirst of two',
    )
    expect(runGit(join(back, 'r'), 'rev-parse', 'HEAD^{tree}')).toBe(
      runGit(clone, 'rev-parse', 'HEAD^{tree}'),
    )
  })

  it('are found on another branch, in a stash, and behind a reset or a detached checkout', async () => {
    const { clone, to, save } = world()
    runGit(clone, 'checkout', '-q', '-b', 'aside')
    commit(clone, 'on a branch', { 'aside.ts': 'x' })
    runGit(clone, 'checkout', '-q', '--detach', 'main')
    commit(clone, 'detached', { 'detached.ts': 'x' })
    runGit(clone, 'checkout', '-q', 'main')
    commit(clone, 'reset away', { 'reset.ts': 'x' })
    runGit(clone, 'reset', '-q', '--hard', 'HEAD~1')
    for (const n of ['older', 'newer']) {
      write(clone, { [`${n}.ts`]: `stashed ${n}\n` })
      runGit(clone, 'stash', '-q', '-u')
    }
    await save()
    const text = commits(to)
    for (const found of [
      'on a branch',
      'detached',
      'reset away',
      '+stashed older',
      '+stashed newer',
    ]) {
      expect(text).toContain(found)
    }
  })

  it('are only those of a repository that goes: what a remote of another machine has is there', async () => {
    const { clone, to, save } = world()
    const pushed = commit(clone, 'was pushed', { 'pushed.ts': 'x' })
    runGit(clone, 'remote', 'add', 'hub', 'https://example.invalid/shop.git')
    runGit(clone, 'update-ref', 'refs/remotes/hub/main', pushed)
    commit(clone, 'was not', { 'not.ts': 'x' })
    await save()
    expect(commits(to)).toContain('was not')
    expect(commits(to)).not.toContain('was pushed')
  })

  it('are not safe in a remote that is in the folder too, or one that is gone', async () => {
    const { folder, clone, to, save } = world()
    runGit(folder, 'init', '-q', '--bare', 'remote.git')
    runGit(clone, 'remote', 'add', 'near', join(folder, 'remote.git'))
    commit(clone, 'pushed nowhere that stays', { 'near.ts': 'x' })
    runGit(clone, 'push', '-q', 'near', 'HEAD:main')
    await save()
    expect(commits(to)).toContain('pushed nowhere that stays')
    // The bare repository has them too, and nothing else of its own to lose.
    expect(commits(to, 'remote.git')).toContain('pushed nowhere that stays')
  })

  it('are safe in a repository elsewhere that has them on a branch', async () => {
    const { clone, save } = world()
    const other = mkrepo()
    runGit(clone, 'remote', 'add', 'other', other.root)
    commit(clone, 'kept elsewhere', { 'kept.ts': 'x' })
    runGit(clone, 'push', '-q', 'other', 'HEAD:refs/heads/kept')
    expect((await save()).at).toBeNull()
    // Deleted there, what the clone remembers of it is no longer so.
    runGit(other.root, 'branch', '-q', '-D', 'kept')
    expect(await save()).toMatchObject({ checkouts: 1 })
  })

  it('are a worktree’s only where no branch of its project has them', async () => {
    const { project, folder, to, save } = world()
    const on = join(folder, 'wt')
    runGit(project.root, 'worktree', 'add', '-q', '-b', 'side', on)
    commit(on, 'on a branch that stays', { 'side.ts': 'x' })
    write(on, { 'open.ts': 'not committed\n' })
    await save()
    expect(readdirSync(to).sort()).toEqual(['saved.txt', 'wt.patch'])
    rmSync(to, { recursive: true })

    runGit(on, 'checkout', '-q', '--detach')
    commit(on, 'on no branch', { 'lost.ts': 'x' })
    await save()
    expect(commits(to, 'wt')).toContain('on no branch')
    expect(commits(to, 'wt')).not.toContain('on a branch that stays')
  })

  it('include what a merge did beside what was merged', async () => {
    const { clone, to, save } = world()
    runGit(clone, 'checkout', '-q', '-b', 'side')
    commit(clone, 'side', { 'README.md': 'side\n' })
    runGit(clone, 'checkout', '-q', 'main')
    commit(clone, 'main', { 'README.md': 'main\n' })
    runGit(clone, 'merge', '-q', '-s', 'ours', '--no-commit', 'side')
    commit(clone, 'the merge', { 'README.md': 'worked out by hand\n' })
    await save()
    expect(commits(to)).toContain('+worked out by hand')
  })
})

describe('what cannot be told', () => {
  const broken = async (save: () => Promise<unknown>, to: string, said: RegExp) => {
    await expect(save()).rejects.toThrow(said)
    // Nothing half saved is left: the folder is kept, where all of it still is.
    expect(existsSync(to)).toBe(false)
    expect(existsSync(join(to, '..')) ? readdirSync(join(to, '..')) : []).toEqual([])
  }

  it('is a checkout whose repository is gone, even beside one that was saved', async () => {
    const { folder, clone, to, save } = world()
    write(clone, { 'new.ts': 'x\n' })
    mkdirSync(join(folder, 'zz'))
    writeFileSync(join(folder, 'zz', '.git'), 'gitdir: /nowhere/at/all\n')
    await broken(save, to, /git rev-parse could not read .*zz/)
  })

  it('is an empty .git, which git would look past to a repository above', async () => {
    const { clone, to, save } = world()
    mkdirSync(join(clone, 'fixture', '.git'), { recursive: true })
    await broken(save, to, /fixture/)
  })

  it('is a checkout missing the commits it names', async () => {
    const { clone, to, save } = world()
    const sha = commit(clone, 'lost object', { 'x.ts': 'x' })
    rmSync(join(clone, '.git/objects', sha.slice(0, 2), sha.slice(2)))
    await broken(save, to, /could not read|missing commits/)
  })

  it('is more than a patch should be', async () => {
    const { clone, to, save } = world()
    write(clone, { 'big.bin': 'x'.repeat(5_000) })
    await broken(() => save({ most: 1_000 }), to, /more than 1000 B in it is not committed/)
    rmSync(join(clone, 'big.bin'))
    commit(clone, 'big', { 'big.bin': 'x'.repeat(5_000) })
    await broken(() => save({ most: 1_000 }), to, /more than 1000 B/)
  })

  it('is a worktree outside the folder that would lose its repository', async () => {
    const { clone, to, save } = world()
    const outside = join(tmp('tade-outside-'), 'wt')
    runGit(clone, 'worktree', 'add', '-q', '-b', 'out', outside)
    await broken(save, to, /outside it, is a worktree of/)
  })

  it.skipIf(process.getuid?.() === 0)('is a folder in it nobody can look into', async () => {
    const { folder, to, save } = world()
    const shut = join(folder, 'shut')
    mkdirSync(shut, { mode: 0o000 })
    await broken(save, to, /could not be looked through/).finally(() => chmodSync(shut, 0o700))
  })

  it('is being stopped part way', async () => {
    const { clone, to, save } = world()
    write(clone, { 'new.ts': 'x\n' })
    await broken(() => save({ signal: AbortSignal.abort() }), to, /./)
  })
})
