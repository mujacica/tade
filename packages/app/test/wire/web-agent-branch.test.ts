import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { collectStatus } from '@tade/status'
import type { BranchCall, From } from '@tade/web'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import {
  type AgentBranchDoors,
  agentBranches,
  renameAgentBranch,
} from '../../src/wire/web-agent-branch.ts'
import { branchesPage, branchRev } from '../../src/wire/web-plain-work.ts'

// The branch of an agent with a folder of its own, renamed: over real
// repositories, and by the status that finds the task again.

const TASK = 'shop/refunds'
const from = { device: 'aa11', label: 'phone' } as unknown as From

function world(over: { remote?: boolean; plain?: boolean } = {}) {
  const repo = mkrepo({ remote: over.remote === true })
  const worktree = repo.addTask('refunds', { project: 'shop' })
  const config = ConfigSchema.parse({
    agents: { no_attribution: over.plain === true },
    projects: { shop: { root: repo.root, workspace: 'worktree' } },
  })
  const wrote: object[] = []
  const held = { review: false, from: undefined as string | undefined, fails: false, worktree }
  const doors: AgentBranchDoors = {
    home: repo.home,
    config: () => config,
    folders: () => [{ task: TASK, title: 'refunds', worktree: held.worktree, review: held.review }],
    queued: () => [{ task: 'shop/later', start: { from: held.from } }],
    client: {
      branchRenamed: async (req) => {
        if (held.fails) throw new Error('the disk is full')
        wrote.push(req)
      },
    },
    moved: () => {},
  }
  const on = () => runGit(held.worktree, 'symbolic-ref', '--short', 'HEAD').trim()
  const shown = async () => (await agentBranches(doors, 'shop'))[0]
  return {
    repo,
    worktree,
    doors,
    held,
    wrote,
    on,
    shown,
    async rename(branch: string, was?: string) {
      const now = await shown()
      const call: BranchCall = {
        project: 'shop',
        task: TASK,
        was: was ?? (now === undefined ? '' : branchRev(now)),
        change: 'rename',
        branch,
      }
      return renameAgentBranch(doors, call, from, (words) => words)
    },
    /** The tasks status finds, with the branch of each. */
    async found() {
      const ws = await collectStatus({
        config,
        now: Date.parse('2026-12-03T12:00:00Z'),
        home: tmp('tade-home-'),
        tadeHome: repo.home,
        pr: false,
        processes: async () => ({
          processes: [],
          warnings: [],
        }),
      })
      return ws.projects[0]?.tasks.map((one) => [one.id, one.branch])
    },
  }
}

describe('the branch of an agent with a folder of its own', () => {
  it('is renamed under tade/, written down, and its task is still found', async () => {
    const one = world()
    const out = await one.rename('fix/refunds-twice')
    expect(out).toMatchObject({ did: true, said: 'Its branch is tade/fix/refunds-twice.' })
    expect(one.on()).toBe('tade/fix/refunds-twice')
    expect(one.wrote).toEqual([
      {
        task: TASK,
        branch: 'tade/fix/refunds-twice',
        was: 'tade/refunds',
        by: expect.any(String),
      },
    ])
    expect(await one.found()).toEqual([[TASK, 'tade/fix/refunds-twice']])
    // And again, from what it is called now.
    expect(await one.rename('tade/another')).toMatchObject({ did: true })
    expect(await one.found()).toEqual([[TASK, 'tade/another']])
  })

  it('is renamed as it was said where Tade’s name is kept out', async () => {
    const one = world({ plain: true })
    expect(await one.rename('fix/refunds-twice')).toMatchObject({
      did: true,
      said: 'Its branch is fix/refunds-twice.',
    })
    expect(one.on()).toBe('fix/refunds-twice')
  })

  it('keeps its commits, and pushes nothing', async () => {
    const one = world({ remote: true })
    one.repo.commit('work', { 'a.txt': '1' }, one.worktree)
    const head = one.repo.head(one.worktree)
    expect(await one.rename('renamed')).toMatchObject({ did: true })
    expect(one.repo.head(one.worktree)).toBe(head)
    const heads = runGit(one.repo.root, 'ls-remote', '--heads', 'origin')
    expect(heads.trim().split('\n')).toHaveLength(1)
    expect(heads).toContain('refs/heads/main')
  })

  it('stays what it is where the screen is behind, or it is called that', async () => {
    const one = world()
    await expect(one.rename('x', 'bdeadbeef')).rejects.toThrow('another branch or commit')
    expect(await one.rename('refunds')).toMatchObject({
      did: false,
      said: 'It is called that already.',
    })
    runGit(one.repo.root, 'branch', 'tade/there')
    expect(await one.rename('there')).toMatchObject({
      did: false,
      said: 'There is a branch called that already.',
    })
    runGit(one.repo.root, 'branch', 'tade/deep/er')
    // Git's own reason: a name cannot be a folder of names too.
    expect((await one.rename('deep')).did).toBe(false)
    expect(one.on()).toBe('tade/refunds')
    expect(one.wrote).toEqual([])
  })

  it('is never renamed once it is pushed, as itself or as another name', async () => {
    const one = world({ remote: true })
    runGit(one.worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/other', '-u')
    expect((await one.shown())?.off).toBe('It is pushed as other.')
    expect(await one.rename('x')).toMatchObject({ did: false, said: 'It is pushed as other.' })
    const two = world({ remote: true })
    runGit(two.worktree, 'push', '-q', 'origin', 'tade/refunds')
    expect((await two.shown())?.off).toBe('It is pushed.')
    expect((await two.rename('x')).did).toBe(false)
    expect(two.on()).toBe('tade/refunds')
  })

  it('is never renamed where only the remote knows it is pushed, or the remote cannot be asked', async () => {
    const one = world({ remote: true })
    // Pushed from another machine: nothing here has heard of it. The remote
    // fetches it rather than this checkout pushing it, because since git 2.56 a
    // push to a URL that is a configured remote's writes that remote's tracking
    // ref, and then this checkout has heard of it.
    const arrives = (remote: string | null, root: string, ref: string) =>
      runGit(remote ?? '', 'fetch', '-q', root, ref)
    arrives(one.repo.remote, one.repo.root, 'tade/refunds:refs/heads/tade/refunds')
    expect(runGit(one.repo.root, 'for-each-ref', 'refs/remotes/origin/tade/')).toBe('')
    expect((await one.shown())?.off).toBe('')
    expect(await one.rename('x')).toMatchObject({ did: false, said: 'It is pushed to origin.' })
    const two = world({ remote: true })
    arrives(two.repo.remote, two.repo.root, 'main:refs/heads/tade/taken')
    expect(await two.rename('taken')).toMatchObject({
      did: false,
      said: 'origin has a branch called that already.',
    })
    rmSync(two.repo.remote ?? '', { recursive: true })
    expect(await two.rename('y')).toMatchObject({
      did: false,
      said: 'origin could not be asked whether it is pushed, so it is not renamed.',
    })
    expect([one.on(), two.on()]).toEqual(['tade/refunds', 'tade/refunds'])
  })

  it('that only follows the base it was made from is not pushed', async () => {
    const one = world({ remote: true })
    runGit(one.worktree, 'branch', '--set-upstream-to=origin/main')
    expect(await one.rename('renamed')).toMatchObject({ did: true })
  })

  it('is never renamed with a review, or while queued work begins from it', async () => {
    const one = world()
    one.held.review = true
    expect(await one.rename('x')).toMatchObject({ did: false, said: 'It has a review.' })
    one.held.review = false
    one.held.from = 'tade/refunds'
    expect(await one.rename('x')).toMatchObject({
      did: false,
      said: 'shop/later is queued to begin from it.',
    })
    expect(one.on()).toBe('tade/refunds')
  })

  it('is never given another task’s name, nor lost where only its name says whose it is', async () => {
    const one = world()
    one.repo.addTask('orders', { project: 'shop' })
    // The branch is gone and its task is not: the name still finds that task.
    runGit(one.repo.root, 'worktree', 'remove', '--force', join(one.worktree, '..', 'shop-orders'))
    runGit(one.repo.root, 'branch', '-D', 'tade/orders')
    const lost = { did: false, said: 'Tade would not find its task by that name.' }
    expect(await one.rename('orders')).toMatchObject(lost)
    // A folder not called after its task is found by its branch alone.
    const two = world()
    const moved = join(two.worktree, '..', 'elsewhere')
    runGit(two.repo.root, 'worktree', 'move', two.worktree, moved)
    two.held.worktree = moved
    expect(await two.found()).toEqual([[TASK, 'tade/refunds']])
    expect(await two.rename('renamed')).toMatchObject(lost)
    expect(two.on()).toBe('tade/refunds')
  })

  it('is not one of Tade’s own, or there is none', async () => {
    const one = world()
    runGit(one.worktree, 'switch', '-q', '-c', 'mine')
    expect(await one.rename('x')).toMatchObject({
      did: false,
      said: 'Tade did not make that branch.',
    })
    runGit(one.worktree, 'switch', '-q', '--detach')
    expect(await one.rename('x')).toMatchObject({ did: false, said: 'It is on no branch.' })
  })

  it('is put back where it could not be written down', async () => {
    const one = world()
    one.held.fails = true
    expect(await one.rename('renamed')).toMatchObject({
      did: false,
      said: 'It is not renamed: the disk is full',
    })
    expect(one.on()).toBe('tade/refunds')
  })

  it('is on the agent-branches screen with its presses, or why there are none', async () => {
    const one = world()
    const page = async () => {
      const wanted = { at: 'shop', tab: '', find: '', from: 0 }
      return branchesPage(['shop'], 'shop', wanted as never, await agentBranches(one.doors, 'shop'))
    }
    const rows = async () => (await page()).parts.find((part) => part.key === 'agents')?.rows ?? []
    expect((await page()).parts.map((part) => part.key)).toEqual(['agents'])
    expect(await rows()).toMatchObject([
      {
        name: 'refunds',
        said: 'tade/refunds',
        presses: [
          {
            verb: 'branch',
            words: 'Rename its branch',
            about: 'shop',
            typed: { change: 'rename', task: TASK },
            off: '',
          },
          // And its own branch pushed to its remote, never forced (`web-presses.ts`).
          { verb: 'push', words: 'Push it', about: 'shop', typed: { task: TASK, confirm: true } },
        ],
      },
    ])
    one.held.review = true
    expect((await rows())[0]?.presses[0]?.off).toBe('It has a review.')
    one.held.worktree = one.repo.root
    expect(await rows()).toEqual([])
    expect((await page()).said).toBe('No agent has a folder of its own.')
  })

  it('is nobody’s where an agent works in the project’s own folder, or is not here', async () => {
    const one = world()
    one.held.worktree = one.repo.root
    expect(await one.shown()).toBeUndefined()
    await expect(one.rename('x')).rejects.toThrow('no folder of its own')
    one.held.worktree = join(one.repo.root, 'gone')
    await expect(one.rename('x')).rejects.toThrow('no folder of its own')
    expect(runGit(one.repo.root, 'symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
  })
})
