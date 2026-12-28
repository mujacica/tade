import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  branchOfTask,
  ConfigSchema,
  loadConfig,
  readAttribution,
  recordAttribution,
  recordedBranches,
} from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { collectStatus } from '@tade/status'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { coveredBy } from '../src/batch.ts'
import type { BoxedAgents, BoxedStart } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { beginFrom, readTaskFile, worktreesAgain } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// A project whose repository may not say Tade was there: real branches, real
// commits, and Tade still finding whose each is.

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
})

async function open(on: boolean, more: Partial<Parameters<typeof Workbench.open>[0]> = {}) {
  const repo = mkrepo()
  const home = tmp('tade-plain-')
  const path = join(home, 'config.yaml')
  writeFileSync(
    path,
    `projects:\n  app:\n    root: ${repo.root}\n    no_attribution: ${on ? '"on"' : '"off"'}\n`,
  )
  const client = await Workbench.open({ home, version: '9.9.9', ...more })
  closing.push(() => client.stopEverything())
  const loaded = await loadConfig(path)
  if (!loaded.ok) throw new Error('no config')
  const status = () =>
    collectStatus({
      config: loaded.config,
      now: Date.now(),
      home: tmp('tade-home-'),
      tadeHome: home,
      pr: false,
      processes: async () => ({ processes: [], warnings: [] }),
    })
  return { repo, home, client, config: loaded.config, status }
}

const make = (client: Workbench, slug: string, more: object = {}) =>
  client.createTask({ project: 'app', slug, intent: slug, workspace: 'worktree', ...more })

describe('a new worktree’s branch', () => {
  it('has what its project’s group says, and what the project says over that', async () => {
    const { client } = await open(false)
    const said = (own: 'on' | 'off' | undefined) => {
      const { projects, ...rest } = client.config
      const { root } = projects.app ?? { root: '' }
      client.config = ConfigSchema.parse({
        ...rest,
        projects: { app: { root, group: 'web', ...(own ? { no_attribution: own } : {}) } },
        groups: { web: { no_attribution: 'on' } },
      })
    }
    said(undefined)
    expect((await make(client, 'refunds')).branch).toBe('refunds')
    said('off')
    expect((await make(client, 'invoices')).branch).toBe('tade/invoices')
  })

  it('has no prefix with it on, and its task is still found by it', async () => {
    const { client, home, status } = await open(true)
    expect((await make(client, 'refunds')).branch).toBe('refunds')
    expect(await branchOfTask(home, 'app/refunds')).toBe('refunds')
    const seen = await status()
    expect(seen.projects[0]?.tasks.map((one) => [one.id, one.branch])).toEqual([
      ['app/refunds', 'refunds'],
    ])
    expect(seen.warnings).toEqual([])
  })

  it('is tade/ with it off, and nothing is kept in its file', async () => {
    const { client, home } = await open(false)
    expect((await make(client, 'refunds')).branch).toBe('tade/refunds')
    expect((await readTaskFile(home, 'app/refunds'))?.branch).toBeUndefined()
  })

  it('never takes a name somebody has, here or on a remote, or a shared one', async () => {
    const { client, repo } = await open(true)
    repo.git('branch', 'refunds')
    repo.git('update-ref', 'refs/remotes/origin/refunds-2', 'HEAD')
    repo.git('branch', 'billing/x')
    expect((await make(client, 'refunds')).branch).toBe('refunds-3')
    expect((await make(client, 'billing')).branch).toBe('billing-2')
    expect((await make(client, 'master')).branch).toBe('master-2')
  })

  it('is named plainly when an agent that began without one changes something', async () => {
    const { client, home, repo, status } = await open(true)
    const task = await make(client, 'agent-1', { detached: true })
    const branch = await client.nameTask({
      task: task.id,
      root: repo.root,
      worktree: task.worktree,
      title: 'Refund retries',
    })
    expect(branch).toBe('refund-retries')
    expect([...(await recordedBranches(home, 'app'))]).toEqual([['refund-retries', 'app/agent-1']])
    expect((await status()).projects[0]?.tasks[0]).toMatchObject({ id: 'app/agent-1', branch })
  })

  it('is still found after it is renamed, by git alone or through Tade', async () => {
    const { client, home, status } = await open(true)
    const task = await make(client, 'refunds')
    runGit(task.worktree, 'branch', '-m', 'by-hand')
    expect((await status()).projects[0]?.tasks[0]).toMatchObject({
      id: 'app/refunds',
      branch: 'by-hand',
    })
    await client.branchRenamed({ task: task.id, branch: 'by-hand', was: 'refunds', by: 'you' })
    expect(await branchOfTask(home, task.id)).toBe('by-hand')
    // Never the shared one, which would then be pushed as its own.
    await client.branchRenamed({ task: task.id, branch: 'main', was: 'by-hand', by: 'you' })
    expect(await branchOfTask(home, task.id)).toBe('by-hand')
  })

  it('is made again from its remote in a restored home', async () => {
    const { client, home, repo, config } = await open(true)
    const task = await make(client, 'refunds')
    const sha = repo.commit('work', undefined, task.worktree)
    repo.git('update-ref', 'refs/remotes/origin/refunds', sha)
    repo.git('remote', 'add', 'origin', repo.root)
    repo.git('worktree', 'remove', '--force', task.worktree)
    repo.git('branch', '-D', 'refunds')
    const log = await EventLog.open({ path: join(tmp('tade-log-'), 'events.jsonl') })
    closing.push(() => log.close())
    expect(await worktreesAgain({ home, config, log })).toEqual(['app/refunds'])
    expect(runGit(task.worktree, 'rev-parse', 'HEAD').trim()).toBe(sha)
  })

  it('leaves a tade/ branch made before it was turned on as it is', async () => {
    const { client, home, status } = await open(false)
    await make(client, 'older')
    client.config = { ...client.config, agents: { ...client.config.agents, no_attribution: true } }
    expect(await branchOfTask(home, 'app/older')).toBe('tade/older')
    expect((await status()).projects[0]?.tasks[0]?.branch).toBe('tade/older')
  })

  it('merges what it waited on as whoever commits here, saying nothing of Tade', async () => {
    const { client, home, repo } = await open(true)
    const [one, two, both] = [
      await make(client, 'one'),
      await make(client, 'two'),
      await make(client, 'both'),
    ]
    repo.commit('one', { a: 'a' }, one.worktree)
    repo.commit('two', { b: 'b' }, two.worktree)
    await beginFrom(home, both.worktree, both.id, ['one', 'two'], true)
    const said = runGit(both.worktree, 'log', '-1', '--format=%P|%an|%ae|%cn|%B')
    expect(said.split('|')[0]?.split(' ')).toHaveLength(2)
    expect(said).not.toMatch(/tade/i)
  })
})

describe('whose a commit with no trailer is', () => {
  it('is what the record says in the journal and in a batch, and nobody’s without it', async () => {
    const { client, home, repo, config } = await open(true)
    const task = await client.createTask({
      project: 'app',
      slug: 'shared',
      intent: 'x',
      workspace: 'checkout',
    })
    const base = repo.head()
    const mine = repo.commit('mine')
    const theirs = repo.commit('by hand')
    const signed = repo.commit('older way\n\nTade-Task: app/older')
    await recordAttribution(home, [{ kind: 'commit', sha: mine, task: task.id }])
    // Looked at a while on: one made a moment ago waits to be claimed.
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 20_000)
    await client.lookAtCommits().finally(() => clock.mockRestore())
    const seen = await client.events({ types: ['commit_seen'] })
    const whose = new Map(seen.map((one) => [one.detail.sha, one.task]))
    expect([mine, theirs, signed].map((sha) => whose.get(sha))).toEqual([
      'app/shared',
      null,
      'app/older',
    ])
    const covered = await coveredBy({
      config: ConfigSchema.parse(config),
      home,
      project: 'app',
      root: repo.root,
      head: signed,
    })
    expect(covered.commits.filter((one) => one.commit !== base).map((one) => one.task)).toEqual([
      'app/shared',
      null,
      'app/older',
    ])
  })

  it('waits for the next look where a commit was made a moment ago and nobody has claimed it', async () => {
    const { client, home, repo } = await open(true)
    const sha = repo.commit('mine')
    const written = async () =>
      (await client.events({ types: ['commit_seen'] })).filter((one) => one.detail.sha === sha)
    await client.lookAtCommits()
    expect(await written()).toEqual([])
    await recordAttribution(home, [{ kind: 'commit', sha, task: 'app/late' }])
    await client.lookAtCommits()
    expect((await written()).map((one) => one.task)).toEqual(['app/late'])
  })

  it.each([true, false])(
    'is asked of the agent’s host only where it is on, and a trailer it saw is a warning (%s)',
    async (on) => {
      const specs: WorkerSpec[] = []
      class Launched extends FakeAdapter {
        override launchSpec(spec: WorkerSpec) {
          specs.push(spec)
          return { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1e6)'], env: {} }
        }
      }
      const adapter = new Launched()
      const { client, home } = await open(on, { harnesses: { durable: () => adapter } })
      const task = await make(client, 'refunds')
      await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' })
      expect(specs).toHaveLength(1)
      expect(specs[0]?.recordCommits).toEqual(on ? { home } : undefined)
      expect(specs[0]?.extras?.plain).toBe(on ? true : undefined)
      const sha = 'a'.repeat(40)
      adapter.emit(specs[0]?.run ?? '', { type: 'trailer_seen', commits: [sha] })
      const said = async () =>
        (await client.events({ types: ['warning'], task: task.id })).map((one) =>
          String(one.detail.message),
        )
      await vi.waitFor(async () => expect((await said()).join()).toContain(sha.slice(0, 9)))
      expect((await said()).join()).toContain('Nothing was stopped')
    },
  )
})

describe('a boxed task with no attribution', () => {
  it('works on a plain branch, and its commits are known as its when they come back', async () => {
    const box = join(tmp('tade-box-'), 'checkout')
    const started: BoxedStart[] = []
    const agents: BoxedAgents = {
      start: async (agent) => {
        started.push(agent)
        return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
      },
      stop: async () => true,
      workdirOf: async () => box,
    }
    const journal = await EventLog.open({ path: join(tmp('tade-log-'), 'events.jsonl') })
    closing.push(() => journal.close())
    const { client, home, repo } = await open(true, { held: { journal, agents } })
    const task = await client.createTask({ project: 'app', slug: 'fix', intent: 'x' })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'go' } as never)
    expect(started[0]?.repo?.branch).toBe('fix')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', '--', repo.root, box)
    runGit(box, 'checkout', '-q', '-B', 'fix')
    const plain = repo.commit('one', { one: '1' }, box)
    const signed = repo.commit('two\n\nTade-Task: app/fix', { two: '2' }, box)
    expect(await client.bringBack(task.id)).toBeNull()
    const { commits } = await readAttribution(home)
    expect([commits.get(plain), commits.get(signed)]).toEqual(['app/fix', 'app/fix'])
    const warned = await client.events({ types: ['warning'], task: task.id })
    expect(warned.map((one) => String(one.detail.message)).join()).toContain(signed.slice(0, 9))
  })
})
