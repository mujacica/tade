import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionWorkbench } from '@tade/extensions-core'
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { host, named, typesafe } from './harness.ts'

// On ipax (14 Dec) every task file said `workspace: checkout` — what the
// project said when each was made — while its agent worked on a branch of its
// own in a box. jev_review read a boxed task off its branch only where the
// file said it had one, so it read none of them, and every boxed agent that
// asked for a review was told it had nothing committed and refused.

describe('a boxed task whose file says it shares the checkout', () => {
  it('is read off its branch in the project’s repository all the same', async () => {
    const repo = mkrepo()
    const base = repo.head()
    const worktree = repo.addTask('add-refunds', {
      project: 'shop',
      rawTaskYaml: stringify({
        id: 'shop/add-refunds',
        project: 'shop',
        intent_spoken: 'add refunds',
        created: '2026-09-11T09:14:22Z',
        base,
        workspace: 'checkout',
        parked: false,
      }),
    })
    runGit(repo.root, 'worktree', 'remove', '--force', worktree)
    const box = join(tmp('tade-box-'), 'w')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', '-b', 'tade/add-refunds', repo.root, box)
    repo.commit('refund by id', { 'src/refund.ts': 'exec("refund " + id)\n' }, box)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ shell_injection: 0.93 }),
    })
    const tade = {
      bringBack: async () => {
        runGit(repo.root, 'fetch', '-q', box, 'tade/add-refunds:tade/add-refunds')
      },
    } as unknown as ExtensionWorkbench
    const caller = { kind: 'agent', task: 'shop/add-refunds', project: 'shop', cwd: box } as const
    const own = await loaded.call('jev_review', {}, { caller, tade })
    expect(own.text).toMatch(/\*\*shop\/add-refunds\*\* — 1 file\(s\)/)
    expect(own.text).toMatch(/\| shell_injection \| 0\.93 \| src\/refund\.ts \|/)
  })

  it('is read by the review watch too, where no worktree has its branch', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    runGit(repo.root, 'worktree', 'remove', '--force', worktree)
    const box = join(tmp('tade-box-'), 'w')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', '-b', 'tade/add-refunds', repo.root, box)
    repo.commit('refund by id', { 'src/refund.ts': 'exec("refund " + id)\n' }, box)
    runGit(repo.root, 'fetch', '-q', box, 'tade/add-refunds:tade/add-refunds')
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ shell_injection: 0.93 }),
      now: Date.now,
    })
    const look = await loaded.look('jev.review', {
      project: 'shop',
      input: { settle: '0m' },
      since: null,
      turnedOn: new Date(Date.now() - 60_000).toISOString(),
    })
    expect(look.found.map((finding) => named(finding.key))).toEqual([
      'shop/add-refunds:shell_injection',
    ])
    expect(JSON.parse(look.since ?? '{}')).toMatchObject({
      'shop/add-refunds': repo.head(box),
    })
  })

  // On ipax (14 Dec) a task made at e650ab78 had its box's branch cut at
  // 4b112ada, 142 commits on: jev_review read the recorded base's range, 60
  // files of other agents' work for the task's own 6.
  it('is read from where its branch left the base, not an older base its file recorded', async () => {
    const repo = mkrepo()
    const made = repo.head()
    const worktree = repo.addTask('add-refunds', {
      project: 'shop',
      rawTaskYaml: stringify({
        id: 'shop/add-refunds',
        project: 'shop',
        intent_spoken: 'add refunds',
        created: '2026-09-11T09:14:22Z',
        base: made,
        workspace: 'checkout',
        parked: false,
      }),
    })
    runGit(repo.root, 'worktree', 'remove', '--force', worktree)
    repo.commit('someone else’s work', { 'src/other.ts': 'exec("other " + id)\n' })
    runGit(repo.root, 'branch', '-f', 'tade/add-refunds', 'main')
    const box = join(tmp('tade-box-'), 'w')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', '-b', 'tade/add-refunds', repo.root, box)
    repo.commit('refund by id', { 'src/refund.ts': 'exec("refund " + id)\n' }, box)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ shell_injection: 0.93 }),
    })
    const tade = {
      bringBack: async () => {
        runGit(repo.root, 'fetch', '-q', box, 'tade/add-refunds:tade/add-refunds')
      },
    } as unknown as ExtensionWorkbench
    const caller = { kind: 'agent', task: 'shop/add-refunds', project: 'shop', cwd: box } as const
    const own = await loaded.call('jev_review', {}, { caller, tade })
    expect(own.text).toMatch(/\*\*shop\/add-refunds\*\* — 1 file\(s\)/)
    expect(own.text).not.toMatch(/src\/other\.ts/)
  })

  // tade/when-a-gvisor-exec-runs-past-its put its branch onto a review's
  // (`git reset --keep`), cut from an older main than the base its file
  // recorded, and committed its fix there: where it left main held that
  // review's commits too, read as its own.
  it('is read from the branch it was put onto, where it was moved off the base its file recorded', async () => {
    const repo = mkrepo()
    runGit(repo.root, 'checkout', '-q', '-b', 'tade/other')
    repo.commit('the review it is put onto', { 'src/other.ts': 'exec("other " + id)\n' })
    runGit(repo.root, 'checkout', '-q', 'main')
    repo.commit('main moves on', { 'src/main.ts': 'main\n' })
    const worktree = repo.addTask('add-refunds', {
      project: 'shop',
      rawTaskYaml: stringify({
        id: 'shop/add-refunds',
        project: 'shop',
        intent_spoken: 'add refunds',
        created: '2026-09-11T09:14:22Z',
        base: repo.head(),
        workspace: 'checkout',
        parked: false,
      }),
    })
    runGit(repo.root, 'worktree', 'remove', '--force', worktree)
    const box = join(tmp('tade-box-'), 'w')
    runGit(repo.root, 'clone', '-q', '--no-hardlinks', '-b', 'tade/add-refunds', repo.root, box)
    runGit(box, 'fetch', '-q', 'origin', 'tade/other')
    runGit(box, 'reset', '-q', '--keep', 'FETCH_HEAD')
    repo.commit('refund by id', { 'src/refund.ts': 'exec("refund " + id)\n' }, box)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ shell_injection: 0.93 }),
    })
    const tade = {
      bringBack: async () => {
        runGit(repo.root, 'fetch', '-q', box, '+tade/add-refunds:tade/add-refunds')
        return null
      },
    } as unknown as ExtensionWorkbench
    const caller = { kind: 'agent', task: 'shop/add-refunds', project: 'shop', cwd: box } as const
    const own = await loaded.call('jev_review', {}, { caller, tade })
    expect(own.text).toMatch(/\*\*shop\/add-refunds\*\* — 1 file\(s\)/)
    expect(own.text).not.toMatch(/src\/other\.ts/)
  })

  it('is not read where its work could not be brought out of its box, and says why', async () => {
    const repo = mkrepo()
    const worktree = repo.addTask('add-refunds', { project: 'shop', intent: 'add refunds' })
    repo.commit('refund by id', { 'src/refund.ts': 'exec("refund " + id)\n' }, worktree)
    runGit(repo.root, 'worktree', 'remove', '--force', worktree)
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({ shell_injection: 0.93 }),
    })
    const why =
      "shop/add-refunds's work in its box was not brought back: rejected (non-fast-forward)"
    const tade = { bringBack: async () => why } as unknown as ExtensionWorkbench
    const caller = {
      kind: 'agent',
      task: 'shop/add-refunds',
      project: 'shop',
      cwd: tmp('tade-box-'),
    } as const
    await expect(loaded.call('jev_review', {}, { caller, tade })).rejects.toThrow(
      `${why}. So it was not read`,
    )
  })

  it('still has nothing to read where it has no branch of its own', async () => {
    const repo = mkrepo()
    const dir = join(repo.home, 'projects', 'shop', 'tasks', 'tidy')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'task.yaml'),
      stringify({
        id: 'shop/tidy',
        project: 'shop',
        intent_spoken: 'tidy',
        created: '2026-09-11T09:14:22Z',
        base: repo.head(),
        workspace: 'checkout',
        parked: false,
      }),
    )
    const loaded = await host({
      home: repo.home,
      projects: { shop: { root: repo.root } },
      env: { TYPESAFE_API_KEY: 'k' },
      fetch: typesafe({}),
    })
    const caller = {
      kind: 'agent',
      task: 'shop/tidy',
      project: 'shop',
      cwd: tmp('tade-box-'),
    } as const
    await expect(
      loaded.call('jev_review', {}, { caller, tade: {} as ExtensionWorkbench }),
    ).rejects.toThrow(/shop\/tidy has nothing committed in shop/)
  })
})
