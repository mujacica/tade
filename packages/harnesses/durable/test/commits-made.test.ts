import { spawn } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { attributionFile, readAttribution, recordAttribution } from '@tade/core'
import { describe, expect, it } from 'vitest'
import { gitEnv, mkrepo, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CommitsMade } from '../src/commits-made.ts'

// Whose a commit is, out of what git itself says each agent's commands did:
// real git, two agents in one checkout, and no trailer anywhere.

const MOST = 60_000

function setUp() {
  const repo = mkrepo()
  const home = tmp('tade-made-')
  const agent = (task: string) => {
    const seen: string[] = []
    const troubles: Error[] = []
    const said: string[] = []
    const dir = tmp('tade-made-calls-')
    const made = new CommitsMade({
      home,
      task,
      cwd: repo.root,
      dir,
      onTrailer: (shas) => seen.push(...shas),
      onTrouble: (err) => troubles.push(err),
    })
    const run = (line: string, cwd = repo.root) =>
      made.during(
        () =>
          new Promise<void>((resolve, reject) => {
            const child = spawn('/bin/bash', ['-c', line], {
              cwd,
              env: { ...gitEnv(), GIT_EDITOR: 'true', ...made.env } as NodeJS.ProcessEnv,
              stdio: 'ignore',
            })
            child.on('error', reject)
            child.on('exit', () => resolve())
          }),
        (shas) => said.push(...shas),
      )
    return { made, run, seen, said, troubles, dir }
  }
  const whose = async (rev = 'HEAD') =>
    (await readAttribution(home)).commits.get(repo.git('rev-parse', rev).trim()) ?? null
  return { repo, home, agent, whose }
}

describe('the commits an agent’s commands make', () => {
  it(
    'are its own, in a checkout another agent commits in too',
    async () => {
      const { repo, agent, whose } = setUp()
      const [one, two] = [agent('app/one'), agent('app/two')]
      await one.run('echo 1 > a; git add a; git commit -qm "one -> \\"x\\""')
      await two.run('echo 2 > b; git add b; git commit -qm two')
      // A person's, in the same checkout: nobody's.
      repo.commit('by hand')
      await one.run('git status; git log -1')
      expect([await whose('HEAD~2'), await whose('HEAD~1'), await whose()]).toEqual([
        'app/one',
        'app/two',
        null,
      ])
      expect([...one.troubles, ...two.troubles]).toEqual([])
    },
    MOST,
  )

  it(
    'are still whose they were after an amend, a cherry-pick or a rebase by another',
    async () => {
      const { repo, agent, whose } = setUp()
      const [one, two] = [agent('app/one'), agent('app/two')]
      await one.run('git switch -qc side; echo 1 > a; git add a; git commit -qm one')
      repo.commit('by hand', { h: 'h' })
      repo.git('switch', '-q', 'main')
      repo.commit('main moves on', { m: 'm' })
      await two.run('git cherry-pick side~1')
      expect(await whose()).toBe('app/one')
      await two.run('git commit -q --amend -m reworded')
      expect(await whose()).toBe('app/one')
      await two.run('git switch -q side; git rebase main~1')
      expect(repo.git('log', '-2', '--format=%s').trim()).toBe('by hand\none')
      expect(await whose('HEAD~1')).toBe('app/one')
      // Replayed from one nobody made: nobody's still, never the agent's that replayed it.
      expect(await whose()).toBeNull()
    },
    MOST,
  )

  it(
    'leave out what it only moved onto, and what it made in some other repository',
    async () => {
      const { repo, home, agent, whose } = setUp()
      const { run } = agent('app/one')
      repo.git('switch', '-qc', 'theirs')
      repo.commit('theirs')
      repo.git('switch', '-q', 'main')
      const other = mkrepo()
      await run('git merge -q theirs; git reset -q --hard HEAD~1; git merge -q theirs')
      await run('echo 1 > z; git add z; git commit -qm elsewhere', other.root)
      expect(await whose()).toBeNull()
      expect(existsSync(attributionFile(home))).toBe(false)
    },
    MOST,
  )

  it(
    'are said once where one carries a trailer, to the command that made it and to Tade',
    async () => {
      const { repo, agent, whose } = setUp()
      const { run, seen, said } = agent('app/one')
      await run('echo 1 > a; git add a; git commit -qm "one\n\nTade-Task: app/one"')
      const sha = repo.head()
      await run('true')
      expect(seen).toEqual([sha])
      expect(said).toEqual([sha])
      // It was made all the same: reported, never stopped.
      expect(await whose()).toBe('app/one')
    },
    MOST,
  )

  it(
    'are read when a new host carries on from the one that let go, and the trace goes when it ends',
    async () => {
      const { repo, home, agent, whose } = setUp()
      const first = agent('app/one')
      await first.run('echo 1 > a; git add a; git commit -qm one')
      await first.made.close(true)
      expect(readdirSync(first.dir)).toHaveLength(1)
      // A command left running commits after its host has gone.
      writeFileSync(join(repo.root, 'b'), 'b')
      const { spawnSync } = await import('node:child_process')
      const env = { ...gitEnv(), ...first.made.env } as NodeJS.ProcessEnv
      spawnSync('git', ['add', 'b'], { cwd: repo.root, env })
      spawnSync('git', ['commit', '-qm', 'late'], { cwd: repo.root, env })
      const next = new CommitsMade({
        home,
        task: 'app/one',
        cwd: repo.root,
        dir: first.dir,
        onTrailer: () => {},
        onTrouble: (err) => {
          throw err
        },
      })
      await next.look()
      expect(await whose()).toBe('app/one')
      await next.close(false)
      expect(readdirSync(first.dir)).toEqual([])
    },
    MOST,
  )

  it('are nobody’s, and said, where the record cannot be written', async () => {
    const { home, agent } = setUp()
    const { run, troubles } = agent('app/one')
    const { mkdirSync } = await import('node:fs')
    mkdirSync(attributionFile(home))
    await run('echo 1 > a; git add a; git commit -qm one')
    expect(troubles.length).toBeGreaterThan(0)
    await expect(recordAttribution(home, [])).rejects.toThrow()
  })
})
