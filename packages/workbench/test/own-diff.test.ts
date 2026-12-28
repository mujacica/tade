import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { treeWithPaths } from '../src/batch.ts'
import {
  commitOwn,
  letThroughSentence,
  notOwnPaths,
  uncommittedIn,
  whoseRed,
} from '../src/own-diff.ts'

// Committing exactly the tree a clean run read, and the refusals that keep the
// hook's verdict about exactly what is committed. Real repositories.

async function ready() {
  const repo = mkrepo()
  // The checkout's own identity, as a real one has: `commitOwn` commits as the
  // agent's `git commit` would, and the fixture's identity is only its own
  // git's — a Linux runner has none to fall back on.
  repo.git('config', 'user.name', 'An Agent')
  repo.git('config', 'user.email', 'agent@tade.invalid')
  writeFileSync(join(repo.root, 'mine.ts'), 'mine\n')
  const commit = repo.head().trim()
  const made = await treeWithPaths({ root: repo.root, commit, paths: ['mine.ts'] })
  if ('problem' in made) throw new Error(made.problem)
  return { repo, commit, tree: made.tree }
}

describe('committing what the clean run read', () => {
  it('commits exactly that tree onto HEAD and leaves everybody else’s index alone', async () => {
    const { repo, commit, tree } = await ready()
    writeFileSync(join(repo.root, 'theirs.ts'), 'theirs\n')
    repo.git('add', 'theirs.ts')
    const made = await commitOwn({
      root: repo.root,
      commit,
      tree,
      paths: ['mine.ts'],
      message: 'm\n',
    })
    expect(made).toMatchObject({ sha: expect.any(String) })
    expect(repo.git('show', '--name-only', '--format=', 'HEAD')).toBe('mine.ts\n')
    expect(repo.git('status', '--porcelain')).toBe('A  theirs.ts\n')
    expect(repo.git('log', '-1', '--format=%an <%ae>')).toBe('An Agent <agent@tade.invalid>\n')
  })

  it('says how to tell git who commits where it does not know, and commits nothing', async () => {
    const { repo, commit, tree } = await ready()
    repo.git('config', '--unset', 'user.name')
    repo.git('config', '--unset', 'user.email')
    // Or git makes one up from the machine's own names, where it has them.
    repo.git('config', 'user.useConfigOnly', 'true')
    vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null')
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    for (const who of ['GIT_AUTHOR', 'GIT_COMMITTER']) {
      vi.stubEnv(`${who}_NAME`, undefined)
      vi.stubEnv(`${who}_EMAIL`, undefined)
    }
    vi.stubEnv('EMAIL', undefined)
    try {
      const made = await commitOwn({
        root: repo.root,
        commit,
        tree,
        paths: ['mine.ts'],
        message: 'm\n',
      })
      expect(made).toMatchObject({
        problem: expect.stringMatching(/does not know who commits here.*user\.name.*user\.email/),
      })
      expect(repo.head()).toBe(commit)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses where HEAD moved since the run', async () => {
    const { repo, commit, tree } = await ready()
    repo.commit('somebody else', { 'other.ts': 'x\n' })
    const made = await commitOwn({
      root: repo.root,
      commit,
      tree,
      paths: ['mine.ts'],
      message: 'm\n',
    })
    expect(made).toMatchObject({ problem: expect.stringMatching(/HEAD moved/) })
  })

  it('refuses where the paths’ bytes changed since the run', async () => {
    const { repo, commit, tree } = await ready()
    writeFileSync(join(repo.root, 'mine.ts'), 'mine, edited after\n')
    const before = repo.head()
    const made = await commitOwn({
      root: repo.root,
      commit,
      tree,
      paths: ['mine.ts'],
      message: 'm\n',
    })
    expect(made).toMatchObject({ problem: expect.stringMatching(/bytes changed/) })
    expect(repo.head()).toBe(before)
  })
})

describe('whose the red is', () => {
  it('lists every uncommitted path, staged, changed or untracked', async () => {
    const repo = mkrepo()
    repo.commit('files', { 'a.ts': 'a\n' })
    writeFileSync(join(repo.root, 'a.ts'), 'changed\n')
    writeFileSync(join(repo.root, 'new file.ts'), 'n\n')
    expect((await uncommittedIn(repo.root))?.sort()).toEqual(['a.ts', 'new file.ts'])
  })

  it('names the files the hook named first, with whoever wrote them, and never the agent’s own', () => {
    const breaking = whoseRed({
      root: '/r',
      uncommitted: ['mine.ts', 'quiet.ts', 'broken.ts'],
      own: ['mine.ts'],
      tail: 'broken.ts(3,1): error TS2345: no',
      wrote: [
        { task: 'p/two', path: '/r/broken.ts', at: 1 },
        { task: 'p/three', path: '/r/broken.ts', at: 2 },
      ],
    })
    expect(breaking).toEqual([
      { path: 'broken.ts', tasks: ['p/three', 'p/two'], named: true },
      { path: 'quiet.ts', tasks: [], named: false },
    ])
    expect(
      letThroughSentence({ check: 'pre-commit', run: 'r1', commit: 'abcdef123', breaking }),
    ).toBe(
      "pre-commit passed on abcdef12 with only these paths (run r1); the shared checkout's is red over uncommitted broken.ts (p/three or p/two, named in its output), quiet.ts (nobody Tade can say)",
    )
  })

  it('calls a path another agent wrote theirs, unless this agent wrote it too', () => {
    const wrote = [
      { task: 'p/two', path: '/r/theirs.ts', at: 1 },
      { task: 'p/two', path: '/r/both.ts', at: 1 },
      { task: 'p/one', path: 'both.ts', at: 2 },
    ]
    expect(
      notOwnPaths({
        root: '/r',
        task: 'p/one',
        paths: ['theirs.ts', 'both.ts', 'nobody.ts'],
        wrote,
      }),
    ).toEqual([{ path: 'theirs.ts', tasks: ['p/two'] }])
  })
})
