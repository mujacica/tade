import { rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkrepo, runGit } from '../../../test/fixtures/mkrepo.ts'
import { freshIndexFor, freshIndexRefreshing, keepIndexesFresh } from '../src/fresh-index.ts'
import { newProbeGate } from '../src/gate.ts'
import {
  gitLoad,
  listWorktrees,
  parseStatusV2,
  parseWorktreeList,
  probeGit,
  resolveBase,
} from '../src/git.ts'

const noPr = { pr: false } as const

describe('parsers', () => {
  it('parseWorktreeList handles NUL records', () => {
    const out = parseWorktreeList(
      'worktree /r\0HEAD abc\0branch refs/heads/main\0\0worktree /w x\0HEAD def\0detached\0prunable gitdir file points to non-existent location\0\0',
    )
    expect(out).toEqual([
      { path: '/r', head: 'abc', branch: 'main', bare: false, prunable: false },
      { path: '/w x', head: 'def', branch: null, bare: false, prunable: true },
    ])
  })

  it('parseStatusV2 consumes the original path of a rename', () => {
    const s = parseStatusV2(
      '# branch.oid abc\0# branch.head tade/x\0' +
        '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts\0old name.ts\0' +
        '1 .M N... 100644 100644 100644 aaa bbb src/a.ts\0' +
        '? new\nline.txt\0',
    )
    expect(s.paths).toEqual(['new name.ts', 'src/a.ts', 'new\nline.txt'])
    expect(s.head).toBe('tade/x')
    expect(s.ahead).toBeNull()
  })
})

describe('probeGit on real repos', () => {
  it('clean worktree', async () => {
    const r = mkrepo()
    const wt = r.addTask('clean', { project: 'p' })
    const { snapshot, warnings } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(warnings).toEqual([])
    expect(snapshot).toMatchObject({
      branch: 'tade/clean',
      dirty: [],
      ahead: 0,
      behind: 0,
      mergedIntoBase: false,
      upstreamGone: false,
    })
  })

  it('dirty worktree: staged, unstaged, untracked, awkward filenames; .tade excluded', async () => {
    const r = mkrepo()
    const wt = r.addTask('dirty', { project: 'p' })
    r.write({ 'README.md': 'changed\n', 'has space.txt': 'x', 'new\nline.txt': 'y' }, wt)
    r.write({ 'staged.ts': 'z' }, wt)
    runGit(wt, 'add', 'staged.ts')
    const { snapshot } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot?.dirty).toEqual(['README.md', 'has space.txt', 'new\nline.txt', 'staged.ts'])
  })

  it('says what git said of each dirty path, in its own two letters, conflicts and renames too', async () => {
    // The window draws each changed file's mark from these, so it never has
    // to run `git status` on a tree status has just looked at.
    const r = mkrepo()
    const wt = r.addTask('codes', { project: 'p' })
    r.commit(
      'base',
      { 'keep.ts': 'a\n', 'gone.ts': 'b\n', 'old name.ts': 'c\n', 'both.ts': 'd\n' },
      wt,
    )
    runGit(wt, 'checkout', '-q', '-b', 'other')
    r.commit('theirs', { 'both.ts': 'theirs\n' }, wt)
    runGit(wt, 'checkout', '-q', 'tade/codes')
    r.commit('ours', { 'both.ts': 'ours\n' }, wt)
    // A conflict, which git says by exiting 1.
    expect(() => runGit(wt, 'merge', '-q', 'other')).toThrow()
    // Computed, because `__proto__:` in a literal sets the prototype rather than a key.
    r.write({ 'keep.ts': 'changed\n', 'new file.ts': 'x\n', ['__proto__']: 'y\n' }, wt)
    rmSync(join(wt, 'gone.ts'))
    runGit(wt, 'mv', 'old name.ts', 'new name.ts')
    const { snapshot } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot?.xy).toEqual({
      // A path, never the object's prototype.
      ['__proto__']: '??',
      'both.ts': 'UU',
      'gone.ts': '.D',
      'keep.ts': '.M',
      'new file.ts': '??',
      'new name.ts': 'R.',
    })
    // One code for every dirty path and nothing else, keyed in the same order.
    expect(Object.keys(snapshot?.xy ?? {})).toEqual(snapshot?.dirty)
  })

  it('worktree with 3 commits ahead, and main moved on', async () => {
    const r = mkrepo()
    const wt = r.addTask('ahead', { project: 'p' })
    for (const n of [1, 2, 3]) r.commit(`c${n}`, { [`c${n}.txt`]: `${n}` }, wt)
    r.commit('on main', { 'm.txt': 'm' })
    const { snapshot } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot).toMatchObject({ ahead: 3, behind: 1, headSubject: 'c3', dirty: [] })
    expect(snapshot?.headTime).toBeGreaterThan(0)
  })

  it('detached head', async () => {
    const r = mkrepo()
    const wt = r.addTask('det', { project: 'p' })
    r.commit('one', undefined, wt)
    runGit(wt, 'checkout', '-q', '--detach', 'HEAD')
    const { snapshot } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot?.branch).toBeNull()
    expect(snapshot?.ahead).toBe(1)
  })

  it('branch deleted upstream', async () => {
    const r = mkrepo({ remote: true })
    const wt = r.addTask('gone', { project: 'p' })
    r.commit('work', undefined, wt)
    runGit(wt, 'push', '-q', '-u', 'origin', 'tade/gone')
    runGit(wt, 'push', '-q', 'origin', '--delete', 'tade/gone')
    runGit(wt, 'fetch', '-q', '--prune')
    const { snapshot } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot?.upstreamGone).toBe(true)
  })

  it('detects a fast-forward merge only once the task has moved past its base', async () => {
    const r = mkrepo()
    const wt = r.addTask('ff', { project: 'p' })
    const taskBase = r.head()
    let res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot?.mergedIntoBase).toBe(false)

    r.commit('feature', undefined, wt)
    r.git('merge', '-q', '--ff-only', 'tade/ff')
    res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot?.mergedIntoBase).toBe(true)
    expect(res.snapshot?.ahead).toBe(0)
  })

  it('is not merged with no commits of its own, however far it has moved onto the base', async () => {
    const r = mkrepo()
    const wt = r.addTask('empty', { project: 'p' })
    const taskBase = r.head()
    const look = () => probeGit(wt, { baseRef: 'main', taskBase, task: 'p/empty', ...noPr })
    // At its base.
    expect((await look()).snapshot?.mergedIntoBase).toBe(false)

    // Fast-forwarded onto commits main already had, which is where
    // tade/merge-main-9285be5 stood when it was finished as merged mid-merge.
    r.commit('somebody else', { 'other.ts': 'theirs\n' })
    r.commit('somebody else again', { 'other.ts': 'still theirs\n' })
    runGit(wt, 'merge', '-q', '--ff-only', 'main')
    let res = await look()
    expect(res.snapshot).toMatchObject({ ahead: 0, mergedIntoBase: false })

    // Merged main in under a commit of its own, which changes nothing main lacks:
    // nothing a squash merge could have taken either.
    r.commit('and another', { 'other.ts': 'later\n' })
    runGit(wt, 'merge', '-q', '--no-ff', '--no-edit', 'main')
    res = await look()
    expect(res.snapshot).toMatchObject({ ahead: 1, mergedIntoBase: false })
  })

  it('is merged once a commit of its own is in the base, by trailer or made here', async () => {
    const r = mkrepo()
    const wt = r.addTask('own', { project: 'p' })
    const taskBase = r.head()
    const look = () => probeGit(wt, { baseRef: 'main', taskBase, task: 'p/own', ...noPr })

    // Made in the worktree, merged into main with a merge commit.
    r.commit('the work', { 'work.ts': 'mine\n' }, wt)
    expect((await look()).snapshot?.mergedIntoBase).toBe(false)
    r.git('merge', '-q', '--no-ff', '--no-edit', 'tade/own')
    expect((await look()).snapshot?.mergedIntoBase).toBe(true)

    // Made somewhere else and reaching the worktree only by fast-forward: its
    // trailer is what says it is this task's.
    const other = r.addTask('elsewhere', { project: 'p' })
    const otherBase = r.head()
    r.commit('done on another machine\n\nTade-Task: p/elsewhere', { 'far.ts': 'far\n' })
    runGit(other, 'merge', '-q', '--ff-only', 'main')
    const far = await probeGit(other, {
      baseRef: 'main',
      taskBase: otherBase,
      task: 'p/elsewhere',
      ...noPr,
    })
    expect(far.snapshot?.mergedIntoBase).toBe(true)

    // And the same where it carries no trailer, by what Tade recorded of it, never without.
    const plain = r.addTask('plain', { project: 'p' })
    const plainBase = r.head()
    const sha = r.commit('done elsewhere, saying nothing', { 'plain.ts': 'far\n' })
    runGit(plain, 'merge', '-q', '--ff-only', 'main')
    const asked = { baseRef: 'main', taskBase: plainBase, task: 'p/plain', ...noPr }
    expect((await probeGit(plain, asked)).snapshot?.mergedIntoBase).toBe(false)
    const recorded = new Map([[sha, 'p/plain']])
    expect((await probeGit(plain, { ...asked, recorded })).snapshot?.mergedIntoBase).toBe(true)
  })

  it('detects a squash merge, where the work is in the base but the commits are not', async () => {
    const r = mkrepo()
    const wt = r.addTask('squash', { project: 'p' })
    const taskBase = r.head()
    r.commit('first half', { 'feature.ts': 'half\n' }, wt)
    r.commit('second half', { 'feature.ts': 'whole\n' }, wt)
    let res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot?.mergedIntoBase).toBe(false)

    // What a "Squash and merge" leaves behind: the same files, none of the commits.
    r.git('merge', '-q', '--squash', 'tade/squash')
    r.git('commit', '-q', '-m', 'the feature (#12)')
    res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot?.mergedIntoBase).toBe(true)
    // Its commits are still its own: it is ahead and behind, and merged all the same.
    expect(res.snapshot?.ahead).toBe(2)
    expect(res.snapshot?.behind).toBe(1)

    // A file left beside it is said apart: it may be the next piece of work.
    writeFileSync(join(wt, 'left.ts'), 'left\n')
    res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot).toMatchObject({ mergedIntoBase: false, landed: true })
    rmSync(join(wt, 'left.ts'))

    // More work after the merge is work the base does not have.
    r.commit('one more thing', { 'feature.ts': 'more\n' }, wt)
    res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot?.mergedIntoBase).toBe(false)
  })

  it('counts ahead and behind out of `git status --branch` when the base is the upstream', async () => {
    const r = mkrepo({ remote: true })
    const wt = r.addTask('tracking', { project: 'p' })
    r.commit('work', undefined, wt)
    // A branch whose upstream *is* the base: `branch.ab` is already the pair
    // of numbers `rev-list --left-right --count` would print, so asking is a
    // spawn for an answer in hand.
    runGit(wt, 'branch', '-q', '--set-upstream-to=origin/main')

    const before = gitLoad().started
    const folded = await probeGit(wt, { baseRef: 'origin/main', ...noPr })
    const foldedCost = gitLoad().started - before
    expect(folded.snapshot).toMatchObject({ ahead: 1, behind: 0 })
    expect(folded.warnings).toEqual([])

    // The same facts the long way round, because `main` is not what this
    // branch tracks: one more spawn for a pair of numbers already in hand.
    const at = gitLoad().started
    const asked = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(asked.snapshot).toMatchObject({ ahead: 1, behind: 0 })
    expect(gitLoad().started - at).toBe(foldedCost + 1)
  })

  it('reads contained-in-the-base off the counts rather than asking again', async () => {
    const r = mkrepo()
    const wt = r.addTask('contained', { project: 'p' })
    const taskBase = r.head()
    r.commit('feature', undefined, wt)
    r.git('merge', '-q', '--ff-only', 'tade/contained')

    // HEAD is an ancestor of the base exactly when the base has every commit
    // HEAD has, which is `ahead` of nought — so `merge-base --is-ancestor` is
    // never spawned while the counts could be had. Five spawns: status, log
    // and rev-list, then whose the commits are — the range with its trailers,
    // and the reflog because this one has none — and not the squash check
    // either, which a branch already contained in the base never reaches.
    const before = gitLoad().started
    const res = await probeGit(wt, { baseRef: 'main', taskBase, ...noPr })
    expect(res.snapshot).toMatchObject({ ahead: 0, mergedIntoBase: true })
    expect(gitLoad().started - before).toBe(5)
  })

  it('a missing worktree degrades to null with a warning', async () => {
    const r = mkrepo()
    const wt = r.addTask('gone', { project: 'p' })
    rmSync(wt, { recursive: true, force: true })
    const { snapshot, warnings } = await probeGit(wt, { baseRef: 'main', ...noPr })
    expect(snapshot).toBeNull()
    expect(warnings[0]).toMatch(/git status failed/)
    const list = await listWorktrees(r.root)
    expect(Array.isArray(list) && list.find((w) => w.path === wt)?.prunable).toBe(true)
  })

  // What a commit moving 1,008 files into Git LFS did to vrolta on 2026-10-21:
  // `git status` ran the clean filter over every one past its budget, and the
  // null that came back read as the checkout being gone. A filter git must run
  // on a file whose stat moved is that, in a real repository.
  function lfsIsh(r: ReturnType<typeof mkrepo>, clean: string) {
    r.git('config', 'filter.lfs-ish.clean', clean)
    r.git('config', 'filter.lfs-ish.required', 'true')
    writeFileSync(join(r.root, '.gitattributes'), '*.bin filter=lfs-ish\n')
    const at = new Date(Date.now() - 120_000)
    utimesSync(join(r.root, 'big.bin'), at, at)
  }
  const withBin = () => {
    const r = mkrepo()
    r.commit('a file LFS will take', { 'big.bin': 'payload\n' })
    return r
  }

  it('a checkout git cannot read is unread, never missing', async () => {
    const r = withBin()
    lfsIsh(r, 'false')
    const res = await probeGit(r.root, { baseRef: null, ...noPr })
    expect(res.snapshot).toBeNull()
    expect(res.unread).toMatch(/^git exited 128: /)
    expect(res.warnings).toEqual([`${r.root}: could not look: ${res.unread}`])
  })

  it('a checkout git ran out of time on is unread, and says it was time', async () => {
    const r = withBin()
    lfsIsh(r, 'sleep 3; cat')
    const res = await probeGit(r.root, { baseRef: null, ...noPr, statusMs: 1_000 })
    expect(res.snapshot).toBeNull()
    expect(res.unread).toBe(
      'git took longer than 1s, which is a busy machine rather than a broken one',
    )
    // A look nobody polls starts nothing to mend the next one, which there is
    // not: a `tade status` would wait on it to exit.
    expect(freshIndexRefreshing(r.root)).toBeNull()
  })

  it('a look given a git budget of its own holds every call to it, git status included', async () => {
    const r = withBin()
    lfsIsh(r, 'sleep 3; cat')
    const short = await probeGit(r.root, { baseRef: null, ...noPr, gitMs: 1_000 })
    expect(short.unread).toBe(
      'git took longer than 1s, which is a busy machine rather than a broken one',
    )
  })

  it('a look that could not see degrades to the last that could, and heals', async () => {
    const r = withBin()
    const gate = newProbeGate()
    const first = await probeGit(r.root, { baseRef: null, ...noPr, gate, now: 1 })
    expect(first.unread).toBeUndefined()
    lfsIsh(r, 'false')
    const blind = await probeGit(r.root, { baseRef: null, ...noPr, gate, now: 2 })
    expect(blind.snapshot).toEqual(first.snapshot)
    expect(blind.unread).toMatch(/^git exited 128/)
    expect(blind.warnings.at(-1)).toMatch(/could not look: .*; this is the last look that could$/)
    // The filter mended, the next look is git's own answer again.
    r.git('config', 'filter.lfs-ish.clean', 'cat')
    const healed = await probeGit(r.root, { baseRef: null, ...noPr, gate, now: 3 })
    expect(healed.unread).toBeUndefined()
    expect(healed.snapshot?.dirty).toEqual(['.gitattributes'])
  })

  it('a look that ran out of time reads a refreshed copy of the index from then on, and never writes the index', async () => {
    keepIndexesFresh()
    onTestFinished(() => keepIndexesFresh(false))
    const r = withBin()
    r.commit('a file no filter takes', { 'note.txt': 'one\n' })
    // Three seconds a look through the index itself, for as long as it is behind big.bin.
    lfsIsh(r, 'sleep 3; cat')
    const index = join(r.root, '.git', 'index')
    const before = statSync(index, { bigint: true })
    const blind = await probeGit(r.root, { baseRef: null, ...noPr, statusMs: 500 })
    expect(blind.unread).toMatch(/^git took longer than/)
    expect(await freshIndexRefreshing(r.root)).toBe(true)
    // Read through the copy, a look is quick, and still sees what changes.
    writeFileSync(join(r.root, 'note.txt'), 'two\n')
    const seen = await probeGit(r.root, { baseRef: null, ...noPr, statusMs: 2_500 })
    expect(seen.unread).toBeUndefined()
    expect(seen.snapshot?.dirty).toEqual(['.gitattributes', 'note.txt'])
    expect(seen.snapshot?.xy?.['note.txt']).toBe('.M')
    const after = statSync(index, { bigint: true })
    expect([after.ino, after.mtimeNs]).toEqual([before.ino, before.mtimeNs])
    // The index moving is the copy going: what it was a copy of is gone.
    r.git('add', 'note.txt')
    expect(await freshIndexFor(r.root)).toBeNull()
  })

  it('a copy of the index that could not be refreshed is said beside the look it would have helped', async () => {
    keepIndexesFresh()
    onTestFinished(() => keepIndexesFresh(false))
    const r = withBin()
    // Slow through the index itself, and failing through a copy of it.
    lfsIsh(r, 'test -n "$GIT_INDEX_FILE" && exit 1; sleep 3; cat')
    await probeGit(r.root, { baseRef: null, ...noPr, statusMs: 500 })
    expect(await freshIndexRefreshing(r.root)).toBe(false)
    const again = await probeGit(r.root, { baseRef: null, ...noPr, statusMs: 500 })
    expect(again.warnings).toEqual([
      expect.stringMatching(
        /could not look: git took longer than .*; a refreshed copy of the index could not be made: git update-index failed: /,
      ),
    ])
    // Not tried again straight away: a refresh that failed does not mend itself.
    expect(await freshIndexRefreshing(r.root)).toBe(false)
  })

  it('resolveBase prefers local main, falls back to master, then null', async () => {
    const r = mkrepo()
    // The commit it is on comes back with it: `rev-parse --verify` printed it
    // anyway, and the gate cannot tell a base has moved without it.
    expect(await resolveBase(r.root)).toEqual({ ref: 'main', oid: r.head() })
    r.git('branch', '-m', 'main', 'master')
    expect((await resolveBase(r.root))?.ref).toBe('master')
    r.git('checkout', '-q', '--orphan', 'other')
    r.git('branch', '-D', 'master')
    expect(await resolveBase(r.root)).toBeNull()
  })

  it('listWorktrees on a corrupt .git reports an error rather than throwing', async () => {
    const r = mkrepo()
    rmSync(join(r.root, '.git', 'HEAD'))
    const list = await listWorktrees(r.root)
    expect(list).toHaveProperty('error')
  })
})
