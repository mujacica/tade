import { ConfigSchema, recordAttribution } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { TreeReads } from '../src/checkout-look.ts'
import { agentBranch } from '../src/checkout-write.ts'
import { initialise } from '../src/projects.ts'
import { treesFor } from '../src/wire/web-trees.ts'
import { lookAtWork } from '../src/work-look.ts'

// What the window draws of commits that say nothing of whose they are, in a
// checkout two agents share: read out of Tade's own record.

async function setUp() {
  const repo = mkrepo()
  const home = tmp('tade-plain-app-')
  const config = ConfigSchema.parse({
    projects: { app: { root: repo.root, no_attribution: 'on' } },
  })
  const since = Date.now() - 5_000
  const mine = repo.commit('mine', { 'mine.ts': '1' })
  repo.commit('nobody’s', { 'hand.ts': '1' })
  const theirs = repo.commit('theirs', { 'theirs.ts': '1' })
  const signed = repo.commit('older\n\nTade-Task: app/one', { 'older.ts': '1' })
  await recordAttribution(home, [
    { kind: 'commit', sha: mine, task: 'app/one' },
    { kind: 'commit', sha: theirs, task: 'app/two' },
  ])
  return { repo, home, config, since, mine, theirs, signed }
}

describe('commits that say nothing of whose they are', () => {
  it('are a task’s own on its page, beside those its trailer names', async () => {
    const { repo, home, config, mine, signed } = await setUp()
    const work = await lookAtWork({
      task: 'app/one',
      root: repo.root,
      base: null,
      facts: null,
      config,
      tadeHome: home,
      now: Date.now(),
    })
    expect(work.mine.map((one) => one.sha)).toEqual([signed, mine])
    const other = work.others.find((one) => one.subject === 'nobody’s')
    expect(other?.task).toBeNull()
  })

  it('are listed on a page away, a page at a time', async () => {
    const { repo, home, config, mine, signed } = await setUp()
    const trees = treesFor({
      home,
      config: () => config,
      live: () => ({ worktreeOf: () => repo.root, baseOf: () => null }),
      known: () => [],
    } as never)
    const ask = (task: string, from = 0) =>
      trees.read('commits', { project: 'app', task, from } as never) as Promise<{
        commits: { sha: string }[]
        next: number | null
      }>
    expect((await ask('app/one')).commits.map((one) => one.sha)).toEqual([signed, mine])
    expect((await ask('app/one', 1)).commits.map((one) => one.sha)).toEqual([mine])
    expect((await ask('app/one', 2)).commits).toEqual([])
    expect((await ask('app/nothing')).commits).toEqual([])
  })

  it('hold work that would change the same files, by whose they are', async () => {
    const { repo, home, since } = await setUp()
    const at = new Map([
      ['app/one', since],
      ['app/two', since],
    ])
    const read = await new TreeReads().look(repo.root, at, home)
    expect(read.unread).toBeUndefined()
    expect(read.committed).toEqual(
      [
        { task: 'app/one', paths: ['mine.ts', 'older.ts'] },
        { task: 'app/two', paths: ['theirs.ts'] },
      ].sort(
        (a, b) =>
          read.committed.findIndex((one) => one.task === a.task) -
          read.committed.findIndex((one) => one.task === b.task),
      ),
    )
  })
})

describe('what the window itself writes in a repository', () => {
  it('is a branch named as it was said, and tade/ with it off', () => {
    expect(agentBranch('refunds', true)).toBe('refunds')
    expect(agentBranch('refunds')).toBe('tade/refunds')
  })

  it('is a first commit by whoever commits here, or by Tade with it off', async () => {
    for (const plain of [true, false]) {
      const root = tmp('tade-init-')
      runGit(root, 'init', '-q')
      runGit(root, 'config', 'user.name', 'Ann')
      runGit(root, 'config', 'user.email', 'ann@example.com')
      const env = { ...process.env }
      for (const name of Object.keys(process.env))
        if (/^GIT_(AUTHOR|COMMITTER)/.test(name)) delete process.env[name]
      try {
        await initialise(root, plain)
      } finally {
        Object.assign(process.env, env)
      }
      const said = runGit(root, 'log', '-1', '--format=%an %s').trim()
      expect(said).toBe(
        plain ? 'Ann First commit' : 'Tade First commit, so agents have something to branch from',
      )
    }
  })
})
