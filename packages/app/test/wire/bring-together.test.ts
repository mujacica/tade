import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { takeRunLock } from '@tade/checks-core'
import {
  BRING_LATEST_MS,
  BRING_QUIET_MS,
  ConfigSchema,
  mergesKnown,
  mirrorDir,
  recordsDir,
  type TadeEvent,
} from '@tade/core'
import { type Brought, bringTogether } from '@tade/workbench'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { CI_WORKFLOW, ciWorkflow } from '../../../../test/fixtures/workflow.ts'
import type { DutyVerdict } from '../../src/wire/duties.ts'
import { ProjectSync, SOON_MS } from '../../src/wire/project-sync.ts'

// Two machines' mains brought together by the hub (`sync: merge`): the hub's
// checkout, the laptop's main in its mirror, and the real merge and the real
// check between them. The check fails while a file called `broken` is there.

type Files = Record<string, string>

/** The hub, a laptop whose main is handed into its mirror, and nothing pushed anywhere. */
function hub(opts: { duty?: () => DutyVerdict | null; here?: boolean } = {}) {
  const repo = mkrepo()
  repo.commit('what both begin with', {
    'shared.txt': 'one\n',
    [CI_WORKFLOW]: ciWorkflow([{ id: 'tests', run: 'test ! -e broken' }]),
  })
  const mirror = mirrorDir(repo.home, 'app')
  runGit(repo.home, 'init', '-q', '--bare', mirror)
  const machine = (name: string) => {
    const root = join(tmp('tade-there-'), 'repo')
    runGit(repo.home, 'clone', '-q', repo.root, root)
    return {
      root,
      commit: (files: Files, task = `${name}-work`) => {
        for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text)
        runGit(root, 'add', '-A')
        runGit(root, 'commit', '-q', '-m', `on ${name}\n\nTade-Task: app/${task}`)
        runGit(root, 'push', '-q', '--force', mirror, `+refs/heads/*:refs/remotes/${name}/*`)
        return runGit(root, 'rev-parse', 'HEAD').trim()
      },
      /** As that machine's own look moves it: only if its own main is an ancestor. */
      follow: () => {
        runGit(root, 'fetch', '-q', repo.root, 'main')
        runGit(root, 'merge', '-q', '--ff-only', 'FETCH_HEAD')
        return runGit(root, 'rev-parse', 'HEAD').trim()
      },
    }
  }
  const config = ConfigSchema.parse({
    projects: {
      app: { root: repo.root, sync: 'merge', push: 'never', checks: { full: 'batched' } },
    },
  })
  let now = Date.parse('2026-12-02T15:00:00Z')
  const journal: TadeEvent[] = []
  const write = (type: string, task: string | null, detail: Record<string, unknown> = {}) =>
    journal.push({ type, task, detail, seq: journal.length } as unknown as TadeEvent)
  const proposed: { slug: string; prompt: string; context: string }[] = []
  const steered: { task: string; message: string }[] = []
  const news: string[] = []
  const said: string[] = []
  const tried: Promise<Brought>[] = []
  /** Run in the middle of bringing the two together, after the merge is made and before it is landed. */
  const during: (() => void)[] = []
  const deps = {
    home: repo.home,
    projects: () => [
      {
        name: 'app',
        root: repo.root,
        tasks: ['one', 'two'].map((id) => ({ id: `app/${id}`, dir: repo.root })),
      },
    ],
    mode: () => 'merge' as const,
    now: () => now,
    append: async (line: { type: string; detail: Record<string, unknown> }) => {
      write(line.type, null, line.detail)
    },
    steer: async (task: string, message: string) => {
      steered.push({ task, message })
    },
    known: async (of: { project: string; branch: string; stems: readonly string[] }) =>
      mergesKnown(journal, [], { ...of, repository: null }),
    pushes: () => false,
    propose: async (req: { slug: string; prompt: string; context: string; project: string }) => {
      proposed.push(req)
      const task = `${req.project}/${req.slug}`
      write('task_created', task, { branch: `tade/${req.slug}` })
      return task
    },
    merge: () => (opts.duty ? opts.duty() : null),
    bringsOn: () => ({ here: opts.here ?? true, on: opts.here === false ? 'vps' : null }),
    bring: (req: Parameters<typeof bringTogether>[0]) => {
      const one = bringTogether({
        ...req,
        config,
        home: repo.home,
        userHome: repo.home,
      }).then((came) => {
        for (const act of during.splice(0)) act()
        return came
      })
      tried.push(one)
      return one
    },
    toldOf: async (about: string) =>
      (journal.find((line) => line.detail.about === about)?.detail.told as string[]) ?? null,
    news: (text: string) => news.push(text),
    tell: () => {},
    say: (text: string) => said.push(text),
    notice: () => {},
    saidLately: async () => [],
  }
  const opened = () => new ProjectSync(deps as never)
  let sync = opened()
  /** One look, and whatever it began to bring together come to its end. */
  const look = async () => {
    const outcome = await sync.run('app', { fetchOrigin: false, mode: 'merge', asked: false })
    await Promise.all(tried)
    await new Promise((done) => setImmediate(done))
    return outcome
  }
  return {
    repo,
    laptop: machine('laptop'),
    machine,
    journal,
    write,
    proposed,
    steered,
    news,
    said,
    tried,
    during,
    look,
    later: (ms: number) => {
      now += ms
    },
    /** Looks until the two have been still long enough, and the one that acts on what came of it. */
    settle: async () => {
      await look()
      now += BRING_QUIET_MS
      await look()
      return look()
    },
    /** Tade on this machine gone and opened again: nothing but what is on disk is left. */
    reopen: () => {
      sync = opened()
    },
    contains: (sha: string) => runGit(repo.root, 'merge-base', '--is-ancestor', sha, 'main') === '',
  }
}

describe('two machines’ mains brought together', () => {
  it('waits until commits stop, makes one merge of them, checks it, and both machines move to it with nothing pushed', async () => {
    const one = hub()
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ 'theirs.txt': 'theirs\n' })
    await one.look()
    expect(one.tried).toHaveLength(0)
    // More commits on both, so it goes on waiting.
    for (const n of [1, 2, 3]) {
      one.later(BRING_QUIET_MS - 1_000)
      one.repo.commit(`more ${n}`, { [`mine-${n}.txt`]: 'x\n' })
      one.laptop.commit({ [`theirs-${n}.txt`]: 'x\n' })
      await one.look()
      expect(one.tried).toHaveLength(0)
    }
    const theirs = one.laptop.commit({ 'theirs-last.txt': 'x\n' })
    const outcome = await one.settle()
    expect(one.tried).toHaveLength(1)
    expect(outcome.said).toContain("the merge of laptop's main into it, green on tests")
    expect(one.contains(mine)).toBe(true)
    expect(one.contains(theirs)).toBe(true)
    expect(one.repo.git('status', '--porcelain')).toBe('')
    expect(one.journal.filter((line) => line.type === 'project_synced')).toHaveLength(1)
    expect(one.journal.at(-1)?.detail).toMatchObject({ merged: ['tests'], from: 'laptop' })
    // Both agents in the hub's checkout were told to read again.
    expect(one.steered.map((s) => s.task)).toEqual(['app/one', 'app/two'])
    expect(one.steered[0]?.message).toContain("Tade merged laptop's main into main")
    // The laptop's own main is an ancestor, so its own look moves it.
    expect(one.laptop.follow()).toBe(one.repo.head())
    expect(one.proposed).toEqual([])
  })

  it('does not wait past BRING_LATEST_MS for commits that never stop', async () => {
    const one = hub()
    one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ 'theirs.txt': 'x\n' })
    await one.look()
    let n = 0
    for (let at = 0; at <= BRING_LATEST_MS; at += BRING_QUIET_MS / 2) {
      one.later(BRING_QUIET_MS / 2)
      one.laptop.commit({ [`theirs-${n++}.txt`]: 'x\n' })
      await one.look()
    }
    expect(one.tried.length).toBeGreaterThan(0)
  })

  it('begins again where this main moved while the two were brought together', async () => {
    const one = hub()
    one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    const theirs = one.laptop.commit({ 'theirs.txt': 'x\n' })
    let late = ''
    one.during.push(() => {
      late = one.repo.commit('meanwhile', { 'late.txt': 'x\n' })
    })
    await one.settle()
    expect(one.repo.head()).toBe(late)
    await one.settle()
    expect(one.contains(late)).toBe(true)
    expect(one.contains(theirs)).toBe(true)
    expect(one.tried).toHaveLength(2)
  })

  it('lands what it has where the other main moved meanwhile, and brings the rest in after', async () => {
    const one = hub()
    one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    const first = one.laptop.commit({ 'theirs.txt': 'x\n' })
    let late = ''
    one.during.push(() => {
      late = one.laptop.commit({ 'late.txt': 'x\n' })
    })
    await one.settle()
    expect(one.contains(first)).toBe(true)
    expect(() => one.contains(late)).toThrow()
    await one.settle()
    expect(one.contains(late)).toBe(true)
    expect(one.laptop.follow()).toBe(one.repo.head())
  })

  it('does not land a merge of commits the other machine has taken back', async () => {
    const one = hub()
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ 'taken-back.txt': 'x\n' })
    one.during.push(() => {
      runGit(one.laptop.root, 'reset', '-q', '--hard', 'HEAD~1')
      one.laptop.commit({ 'instead.txt': 'x\n' })
    })
    await one.settle()
    expect(one.repo.head()).toBe(mine)
    await one.settle()
    expect(readFileSync(join(one.repo.root, 'instead.txt'), 'utf8')).toBe('x\n')
    expect(() => readFileSync(join(one.repo.root, 'taken-back.txt'))).toThrow()
  })

  it('never touches an uncommitted file in the way: it waits, names it, and lands later without checking again', async () => {
    const one = hub()
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    const theirs = one.laptop.commit({ 'shared.txt': 'theirs\n' })
    const path = join(one.repo.root, 'shared.txt')
    writeFileSync(path, 'an agent is editing this\n')
    const outcome = await one.settle()
    expect(outcome.verdict).toMatchObject({ kind: 'refused', paths: ['shared.txt'] })
    expect(one.repo.head()).toBe(mine)
    expect(readFileSync(path, 'utf8')).toBe('an agent is editing this\n')
    writeFileSync(path, 'one\n')
    await one.look()
    expect(one.contains(theirs)).toBe(true)
    expect(one.tried).toHaveLength(1)
  })

  it('makes one proposal of a conflict, naming the files, and tells the agents whose files they are, once', async () => {
    const one = hub()
    const mine = one.repo.commit('work here\n\nTade-Task: app/one', { 'shared.txt': 'mine\n' })
    one.laptop.commit({ 'shared.txt': 'theirs\n' })
    await one.settle()
    expect(one.repo.head()).toBe(mine)
    expect(one.proposed).toHaveLength(1)
    expect(one.proposed[0]?.prompt).toContain('git reports conflicts in shared.txt')
    expect(one.proposed[0]?.prompt).toContain('push nothing')
    expect(one.proposed[0]?.prompt).not.toContain('git push')
    expect(one.steered).toEqual([
      { task: 'app/one', message: expect.stringContaining('shared.txt') },
    ])
    // Commits on either side while it waits: nothing is tried and nobody is told again.
    for (const n of [1, 2, 3]) {
      one.repo.commit(`more ${n}`, { [`mine-${n}.txt`]: 'x\n' })
      one.laptop.commit({ [`theirs-${n}.txt`]: 'x\n' })
      await one.settle()
    }
    one.reopen()
    await one.settle()
    expect(one.tried).toHaveLength(1)
    expect(one.proposed).toHaveLength(1)
    expect(one.steered).toHaveLength(1)

    // Declined, and the conflict stays: nothing more is proposed. Gone: they come together by themselves.
    const task = `app/${one.proposed[0]?.slug}`
    one.write('task_removed', task)
    await one.settle()
    expect(one.proposed).toHaveLength(1)
    runGit(one.laptop.root, 'checkout', '-q', 'HEAD~4', '--', 'shared.txt')
    const theirs = one.laptop.commit({ 'kept-out.txt': 'x\n' })
    await one.settle()
    expect(one.contains(theirs)).toBe(true)
    expect(one.proposed).toHaveLength(1)
  })

  it('makes one proposal of a red check, and lands nothing', async () => {
    const one = hub()
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ broken: 'x\n' })
    await one.settle()
    expect(one.repo.head()).toBe(mine)
    expect(one.proposed).toHaveLength(1)
    expect(one.proposed[0]?.prompt).toContain('tests failed on the result')
    expect(one.proposed[0]?.context).toContain('### tests')
    // Asked again at the same two heads: the answer stands, and nothing runs.
    await one.settle()
    expect(one.tried).toHaveLength(1)
  })

  it('brings in a merge somebody finished here, checked again, where the two still conflict', async () => {
    const one = hub()
    one.repo.commit('work here', { 'shared.txt': 'mine\n' })
    const theirs = one.laptop.commit({ 'shared.txt': 'theirs\n' })
    await one.settle()
    const slug = one.proposed[0]?.slug ?? ''
    const work = join(tmp('tade-merge-'), 'work')
    one.repo.git('worktree', 'add', '-q', '-b', `tade/${slug}`, work, 'main')
    expect(() => runGit(work, 'merge', '-q', theirs)).toThrow()
    writeFileSync(join(work, 'shared.txt'), 'both\n')
    runGit(work, 'commit', '-q', '-a', '-m', 'merged')
    // Main moves on meanwhile, as agents here go on committing.
    const late = one.repo.commit('meanwhile', { 'late.txt': 'x\n' })
    one.write('task_done', `app/${slug}`)
    await one.settle()
    expect(readFileSync(join(one.repo.root, 'shared.txt'), 'utf8')).toBe('both\n')
    expect(one.contains(theirs)).toBe(true)
    expect(one.contains(late)).toBe(true)
    expect(one.proposed).toHaveLength(1)
  })

  it('begins again from the two mains after a Tade that went halfway', async () => {
    const one = hub()
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    const theirs = one.laptop.commit({ 'theirs.txt': 'x\n' })
    await one.look()
    one.later(BRING_QUIET_MS)
    await one.look()
    expect(one.tried).toHaveLength(1)
    // Gone between the merge and landing it: nothing has moved, and nothing is left to undo.
    one.reopen()
    expect(one.repo.head()).toBe(mine)
    expect(one.repo.git('status', '--porcelain')).toBe('')
    await one.settle()
    expect(one.contains(theirs)).toBe(true)
    expect(one.tried).toHaveLength(2)
  })

  it('brings in two other machines parted from each other, one after the other', async () => {
    const one = hub()
    const north = one.machine('north')
    const a = one.laptop.commit({ 'laptop.txt': 'x\n' })
    const b = north.commit({ 'north.txt': 'x\n' })
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    await one.settle()
    await one.settle()
    for (const sha of [a, b, mine]) expect(one.contains(sha)).toBe(true)
    expect(one.laptop.follow()).toBe(one.repo.head())
    expect(north.follow()).toBe(one.repo.head())
  })

  it('does nothing on a machine that is not the hub, whether the hub can be asked or not, and says nothing over and over', async () => {
    const away: DutyVerdict = {
      duty: 'merge x main',
      mine: false,
      on: 'vps',
      said: 'vps decides whose it is and cannot be asked now, and one may be waiting there',
    }
    const one = hub({ duty: () => away, here: false })
    const mine = one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ 'theirs.txt': 'x\n' })
    for (const _ of [1, 2, 3]) await one.settle()
    expect(one.repo.head()).toBe(mine)
    expect(one.tried).toHaveLength(0)
    expect(one.proposed).toEqual([])
    expect(one.journal).toEqual([])
  })

  it('does nothing while a merge of the branch is open on another machine', async () => {
    const one = hub()
    one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    one.laptop.commit({ 'theirs.txt': 'x\n' })
    one.write('task_created', 'app/merge-main-abc1234', {})
    await one.settle()
    expect(one.tried).toHaveLength(0)
    one.write('task_removed', 'app/merge-main-abc1234', {})
    await one.settle()
    expect(one.tried).toHaveLength(1)
  })

  it('tries again where the machine was busy, and says nothing of it', async () => {
    const one = hub()
    one.repo.commit('work here', { 'mine.txt': 'mine\n' })
    const theirs = one.laptop.commit({ 'theirs.txt': 'x\n' })
    const lock = await takeRunLock(recordsDir(one.repo.home, 'app'), 'tests')
    if ('held' in lock) throw new Error('the lock was already held')
    const busy = await one.settle()
    expect(busy.said).toContain('could not be brought together yet')
    await lock.release()
    expect(one.said).toEqual([])
    one.later(3 * SOON_MS)
    await one.look()
    await one.look()
    expect(one.contains(theirs)).toBe(true)
  })
})
