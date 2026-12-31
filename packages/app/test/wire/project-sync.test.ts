import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { takeRunLock } from '@tade/checks-core'
import {
  type HeadMove,
  mergesKnown,
  recordsDir,
  type ProjectSync as SyncMode,
  type TadeEvent,
  type Workspace,
} from '@tade/core'
import { gitLoad, resetGitLoad } from '@tade/status'
import { describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../../test/fixtures/mkrepo.ts'
import { emptyTranscript, problem, type Transcript, tadeDid } from '../../src/transcript.ts'
import {
  freshName,
  MERGE_NAMES_TRIED,
  ORIGIN_EVERY_MS,
  ProjectSync,
  type ProjectSyncDeps,
  SOON_MS,
  SYNC_EVERY_MS,
  syncProjectsOf,
} from '../../src/wire/project-sync.ts'

// Each project's branch kept in step with origin (`wire/project-sync.ts`):
// real repositories — a checkout with an origin, and another clone pushing to
// it as somebody else would — and the subject's own decisions: the checks
// lock across a move, the journal, every agent in the checkout told, a parted
// branch made one proposal, and each reason said once.

/** A checkout with an origin, and a way to push work to origin from another clone. */
function withOrigin() {
  const here = mkrepo({ remote: true })
  const there = join(tmp('tade-there-'), 'repo')
  runGit(here.root, 'clone', '-q', here.remote as string, there)
  const pushThere = (files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) writeFileSync(join(there, path), text)
    runGit(there, 'add', '-A')
    runGit(there, 'commit', '-q', '-m', 'work there')
    runGit(there, 'push', '-q', 'origin', 'main')
    return runGit(there, 'rev-parse', 'HEAD').trim()
  }
  return { here, there, pushThere }
}

function syncing(
  here: ReturnType<typeof mkrepo>,
  over: {
    mode?: SyncMode
    said?: string[]
    tasks?: { id: string; dir: string; boxed?: boolean }[]
    pushes?: boolean
  } = {},
) {
  let now = Date.parse('2026-11-22T09:00:00Z')
  const journal: { type: string; detail: Record<string, unknown> }[] = []
  const created: TadeEvent[] = []
  const steered: { task: string; move: HeadMove }[] = []
  const proposed: {
    slug: string
    base: string
    title: string
    prompt?: string
    merges?: string
  }[] = []
  const news: string[] = []
  const told: string[] = []
  const said: string[] = []
  const noticed: string[] = []
  // The window's ledger, drawn the way `projectSyncFor` draws it: trouble a ✗, news a notice.
  let ledger: Transcript = emptyTranscript()
  const working = new Set(['app/one', 'app/two'])
  const deps: ProjectSyncDeps = {
    home: here.home,
    projects: () => [
      {
        name: 'app',
        root: here.root,
        tasks: over.tasks ?? [
          { id: 'app/one', dir: here.root },
          { id: 'app/two', dir: here.root },
          { id: 'app/idle', dir: here.root },
          { id: 'app/never', dir: here.root },
          { id: 'app/apart', dir: '/elsewhere/worktree' },
        ],
      },
    ],
    mode: () => over.mode ?? 'origin',
    now: () => now,
    append: async (line) => {
      journal.push(line)
    },
    moved: async (task, move) => {
      if (task === 'app/never') throw new Error(`no agent has worked on ${task}`)
      if (!working.has(task)) return 'later'
      steered.push({ task, move })
      return 'told'
    },
    known: async (of) => mergesKnown([...created, ...(journal as unknown as TadeEvent[])], of),
    pushes: () => over.pushes ?? true,
    propose: async (req) => {
      proposed.push({
        slug: req.slug,
        base: req.base,
        title: req.title,
        prompt: req.prompt,
        merges: req.merges,
      })
      const task = `${req.project}/${req.slug}`
      created.push({
        seq: created.length,
        ts: new Date(now).toISOString(),
        type: 'task_created',
        urgency: 'notable',
        task,
        lane: null,
        run: null,
        detail: {},
      } as TadeEvent)
      return task
    },
    news: (text) => news.push(text),
    tell: (text) => told.push(text),
    say: (text) => {
      said.push(text)
      ledger = problem(ledger, text, now)
    },
    notice: (text) => {
      noticed.push(text)
      ledger = tadeDid(ledger, text, now)
    },
    saidLately: async () => over.said ?? [],
  }
  const sync = new ProjectSync(deps)
  return {
    sync,
    journal,
    created,
    steered,
    proposed,
    news,
    told,
    said,
    noticed,
    ledger: () => ledger.entries,
    later: (ms: number) => {
      now += ms
    },
  }
}

/** What became of a task, as the journal says it. */
function became(task: TadeEvent, type: 'task_done' | 'task_removed', seq: number): TadeEvent {
  return { ...task, seq, type } as TadeEvent
}

describe('the name a merge proposal is made under', () => {
  it('is the next one never used, where one before it was finished or put away', async () => {
    const used = new Set(['app/merge-main-abc1234', 'app/merge-main-abc1234-2'])
    const tried: string[] = []
    const made = await freshName('merge-main-abc1234', async (slug) => {
      tried.push(slug)
      if (used.has(`app/${slug}`)) {
        const err = new Error(`app/${slug} was used before`)
        err.name = 'NameUsed'
        throw err
      }
      return slug
    })
    expect(made).toBe('merge-main-abc1234-3')
    expect(tried).toEqual(['merge-main-abc1234', 'merge-main-abc1234-2', 'merge-main-abc1234-3'])
  })

  it('says any other refusal as it is, and stops trying after a few', async () => {
    await expect(
      freshName('merge-main-abc1234', async () => {
        throw new Error('unknown project "app"')
      }),
    ).rejects.toThrow('unknown project')
    let tries = 0
    const always = async (): Promise<string> => {
      tries++
      const err = new Error('used')
      err.name = 'NameUsed'
      throw err
    }
    await expect(freshName('merge-main-abc1234', always)).rejects.toThrow('used')
    expect(tries).toBe(MERGE_NAMES_TRIED)
  })
})

describe('keeping a project in step with origin', () => {
  it('fast-forwards a clean checkout, writes it down, and tells every agent working in it', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    const theirs = pushThere({ 'README.md': 'from origin\n', 'added.ts': 'x\n' })
    const one = syncing(here)
    await one.sync.beat()
    expect(here.head()).toBe(theirs)
    expect(readFileSync(join(here.root, 'README.md'), 'utf8')).toBe('from origin\n')
    expect(one.journal).toEqual([
      {
        type: 'project_synced',
        detail: {
          project: 'app',
          branch: 'main',
          from: 'origin',
          was,
          now: theirs,
          files: ['README.md', 'added.ts'],
          told: ['app/one', 'app/two'],
          // Not at work, so not woken: it hears with the next thing it is told.
          later: ['app/idle'],
          // Never had an agent, so nobody to tell — written down rather than dropped.
          untold: ['app/never: no agent has worked on app/never'],
          byRef: false,
        },
      },
    ])
    // Every agent at work in the checkout, and none elsewhere.
    expect(one.steered.map((s) => s.task)).toEqual(['app/one', 'app/two'])
    expect(one.steered[0]?.move).toEqual({
      branch: 'main',
      was,
      now: theirs,
      files: ['README.md', 'added.ts'],
    })
    expect(one.news[0]).toContain('app/one and app/two were told')
    expect(one.news[0]).toContain('app/idle was not woken')
    expect(one.said).toEqual([])
  })

  it('tells no agent that works in a box, whose branch the checkout moving does not touch', async () => {
    // On a Tade Server every task says `checkout` and every agent works in a
    // box on a branch of its own: two idle ones were woken by every
    // fast-forward of the server's checkout, and spent a turn each saying
    // nothing had changed for them.
    const { here, pushThere } = withOrigin()
    const theirs = pushThere({ 'README.md': 'from origin\n' })
    const one = syncing(here, {
      tasks: [
        { id: 'app/one', dir: here.root, boxed: true },
        { id: 'app/two', dir: here.root },
      ],
    })
    await one.sync.beat()
    expect(here.head()).toBe(theirs)
    expect(one.steered.map((s) => s.task)).toEqual(['app/two'])
    expect(one.journal[0]?.detail.told).toEqual(['app/two'])
    expect(one.journal[0]?.detail.untold).toBeUndefined()
  })

  it('reads every task of a workbench whose agents run in boxes as boxed, and none of one whose do not', () => {
    const world = {
      generatedAt: '2026-11-22T09:00:00Z',
      projects: [
        {
          name: 'app',
          root: '/srv/app',
          brief: null,
          untracked: [],
          tasks: [{ id: 'app/one', worktree: '/srv/app' }],
        },
      ],
      elsewhere: [],
      warnings: [],
    } as unknown as Workspace
    expect(syncProjectsOf(world, true)[0]?.tasks).toEqual([
      { id: 'app/one', dir: '/srv/app', boxed: true },
    ])
    expect(syncProjectsOf(world, false)[0]?.tasks).toEqual([{ id: 'app/one', dir: '/srv/app' }])
  })

  it('refuses rather than touch a dirty file the move changes, names it, and says it once', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    pushThere({ 'README.md': 'from origin\n' })
    writeFileSync(join(here.root, 'README.md'), 'an agent is editing this\n')
    const one = syncing(here)
    await one.sync.beat()
    expect(here.head()).toBe(was)
    expect(readFileSync(join(here.root, 'README.md'), 'utf8')).toBe('an agent is editing this\n')
    expect(one.journal).toEqual([
      {
        type: 'project_sync_held',
        detail: expect.objectContaining({ held: 'refused', paths: ['README.md'] }),
      },
    ])
    expect(one.said).toHaveLength(1)
    expect(one.said[0]).toContain('README.md')
    expect(one.steered).toEqual([])
    // The same reason, looked at again, is not said or written again.
    one.later(SYNC_EVERY_MS)
    await one.sync.beat()
    expect(one.journal).toHaveLength(1)
    expect(one.said).toHaveLength(1)
  })

  it('waits while a checks run holds the tree, and moves once it has gone', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    const theirs = pushThere({ 'README.md': 'from origin\n' })
    const lock = await takeRunLock(recordsDir(here.home, 'app'), 'tests')
    if ('held' in lock) throw new Error('the lock was already held')
    const one = syncing(here)
    const waited = await one.sync.run('app', { fetchOrigin: true, mode: 'origin', asked: true })
    expect(waited.verdict?.kind).toBe('wait')
    expect(waited.said).toContain('checks are running')
    expect(here.head()).toBe(was)
    expect(one.journal).toEqual([])
    await lock.release()
    // A wait is looked at again soon, not a minute later.
    one.later(SOON_MS)
    await one.sync.beat()
    expect(here.head()).toBe(theirs)
  })

  it('waits while something is staged, and writes nothing', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    pushThere({ 'README.md': 'from origin\n' })
    writeFileSync(join(here.root, 'mine.ts'), 'half a commit\n')
    here.git('add', 'mine.ts')
    const one = syncing(here)
    await one.sync.beat()
    expect(here.head()).toBe(was)
    expect(one.journal).toEqual([])
    expect(one.said).toEqual([])
  })

  it('parks one proposal for a diverged branch, worked from the branch here, and says it as a notice', async () => {
    const { here, pushThere } = withOrigin()
    const theirs = pushThere({ 'theirs.ts': 'theirs\n' })
    const mine = here.commit('work here', { 'mine.ts': 'mine\n' })
    const one = syncing(here)
    await one.sync.beat()
    expect(here.head()).toBe(mine)
    expect(here.git('status', '--porcelain')).toBe('')
    expect(one.proposed).toEqual([
      {
        slug: `merge-main-${theirs.slice(0, 7)}`,
        base: 'main',
        title: "Merge origin's main into main here",
        prompt: expect.stringContaining('git push origin HEAD:main'),
        merges: 'main',
      },
    ])
    expect(one.journal).toEqual([
      {
        type: 'project_sync_held',
        detail: expect.objectContaining({
          held: 'diverged',
          proposal: `app/merge-main-${theirs.slice(0, 7)}`,
          source: 'origin',
        }),
      },
    ])
    expect(one.noticed).toEqual([
      expect.stringContaining(`Proposed app/merge-main-${theirs.slice(0, 7)}`),
    ])
    expect(one.said).toEqual([])
    // Both sides go on committing, so the counts move on every look: nothing more is said or proposed.
    for (const n of [1, 2]) {
      pushThere({ [`more-${n}.ts`]: `${n}\n` })
      here.commit(`more here ${n}`, { [`mine-${n}.ts`]: `${n}\n` })
      one.later(ORIGIN_EVERY_MS)
      await one.sync.beat()
    }
    expect(one.proposed).toHaveLength(1)
    expect(one.ledger().map((entry) => entry.kind)).toEqual(['tade'])
  })

  it('proposes the merge of one parting once, however it was put away, and again once they met and parted', async () => {
    const { here, there, pushThere } = withOrigin()
    pushThere({ 'theirs.ts': 'theirs\n' })
    here.commit('work here', { 'mine.ts': 'mine\n' })
    const one = syncing(here)
    await one.sync.beat()
    expect(one.proposed).toHaveLength(1)
    // Declined: the orchestrator removed it. The same parting is not proposed again,
    // here or after a reopen, however often either side commits.
    one.created.push(became(one.created[0] as TadeEvent, 'task_removed', one.created.length))
    for (const n of [1, 2]) {
      here.commit(`more here ${n}`, { [`mine-${n}.ts`]: `${n}\n` })
      pushThere({ [`theirs-${n}.ts`]: `${n}\n` })
      one.later(ORIGIN_EVERY_MS)
      await one.sync.beat()
      expect(one.proposed).toHaveLength(1)
    }
    const reopened = syncing(here)
    reopened.journal.push(...one.journal)
    reopened.created.push(...one.created)
    await reopened.sync.beat()
    expect(reopened.proposed).toEqual([])
    expect(reopened.noticed).toEqual([
      expect.stringContaining(
        `app/${one.proposed[0]?.slug} was proposed for this and was declined`,
      ),
    ])
    // The person asks, naming the project: proposed again.
    const asked = syncing(here, { said: ['merge origin into app again'] })
    asked.journal.push(...one.journal)
    asked.created.push(...one.created)
    await asked.sync.now({ project: 'app', said: 'merge origin into app again' })
    expect(asked.proposed).toHaveLength(1)

    // Merged here by hand, and origin moved since: another parting, and a merge of its own.
    here.git('fetch', '-q', 'origin', 'main')
    here.git('merge', '-q', '--no-edit', 'FETCH_HEAD')
    runGit(there, 'pull', '-q', '--no-rebase', 'origin', 'main')
    pushThere({ 'theirs-again.ts': 'again\n' })
    one.later(ORIGIN_EVERY_MS)
    await one.sync.beat()
    expect(one.proposed).toHaveLength(2)
    expect(one.proposed[1]?.slug).not.toBe(one.proposed[0]?.slug)
  })

  it('fetches origin afresh before proposing, and a parting that was only a stale origin proposes nothing', async () => {
    const { here, there, pushThere } = withOrigin()
    const one = syncing(here)
    // Origin fetched, in step: the next fetch is minutes away.
    await one.sync.beat()
    // What was fetched since says origin's main parted from this one…
    pushThere({ 'theirs.ts': 'theirs\n' })
    here.git('fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main')
    const mine = here.commit('work here', { 'mine.ts': 'mine\n' })
    // …and origin's main was force-moved onto the very commit this one is on.
    runGit(there, 'fetch', '-q', here.root, 'main')
    runGit(there, 'reset', '-q', '--hard', 'FETCH_HEAD')
    runGit(there, 'push', '-q', '--force', 'origin', 'main')
    one.later(SYNC_EVERY_MS)
    await one.sync.beat()
    expect(here.head()).toBe(mine)
    expect(here.git('rev-parse', 'refs/remotes/origin/main').trim()).toBe(mine)
    expect(one.proposed).toEqual([])
    expect(one.noticed).toEqual([])
  })

  it('counts a merge proposed under its old name, with origin in it, as still open', async () => {
    const { here, pushThere } = withOrigin()
    pushThere({ 'theirs.ts': 'theirs\n' })
    here.commit('work here', { 'mine.ts': 'mine\n' })
    const one = syncing(here)
    one.created.push({
      seq: 0,
      ts: new Date().toISOString(),
      type: 'task_created',
      urgency: 'notable',
      task: 'app/merge-origin-main-by-hand',
      lane: null,
      run: null,
      detail: {},
    } as TadeEvent)
    await one.sync.beat()
    expect(one.proposed).toEqual([])
    expect(one.noticed).toEqual([
      expect.stringContaining('app/merge-origin-main-by-hand is already proposed for it'),
    ])
  })

  it('under ask, tells the orchestrator once and moves only on a line of the person’s naming it', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    const theirs = pushThere({ 'README.md': 'from origin\n' })
    const asked = syncing(here, { mode: 'ask', said: ['bring app up to date with origin'] })
    await asked.sync.beat()
    expect(here.head()).toBe(was)
    expect(asked.told).toHaveLength(1)
    expect(asked.told[0]).toContain('tade_project_sync')
    asked.later(SYNC_EVERY_MS)
    await asked.sync.beat()
    expect(asked.told).toHaveLength(1)
    await expect(asked.sync.now({ project: 'app' })).rejects.toThrow(/Pass what they said/)
    await expect(
      asked.sync.now({ project: 'app', said: 'bring app up to date with origin' }),
    ).resolves.toContain('fast-forwarded')
    expect(here.head()).toBe(theirs)

    const unasked = syncing(here, { mode: 'off', said: ['how is the weather'] })
    await expect(unasked.sync.now({ project: 'app', said: 'how is the weather' })).rejects.toThrow(
      /Nothing they have said names app/,
    )
  })

  it('under off, never moves by itself', async () => {
    const { here, pushThere } = withOrigin()
    const was = here.head()
    pushThere({ 'README.md': 'from origin\n' })
    const off = syncing(here, { mode: 'off' })
    await off.sync.beat()
    expect(here.head()).toBe(was)
    expect(off.journal).toEqual([])
    expect(off.told).toEqual([])
  })

  it('under origin, moves by itself and from the tool with nothing said', async () => {
    const { here, pushThere } = withOrigin()
    const first = pushThere({ 'README.md': 'from origin\n' })
    const one = syncing(here)
    await one.sync.beat()
    expect(here.head()).toBe(first)
    expect(one.told).toEqual([])
    const second = pushThere({ 'README.md': 'from origin again\n' })
    await expect(one.sync.now({ project: 'app' })).resolves.toContain('fast-forwarded')
    expect(here.head()).toBe(second)
  })

  it('says in the tool’s answer that a project in step is in step', async () => {
    const { here } = withOrigin()
    const one = syncing(here)
    expect(await one.sync.now({ project: 'app' })).toContain('main is in step')
    await expect(one.sync.now({ project: 'nope' })).rejects.toThrow(/no project called nope/)
  })

  it('asks git for no status, diff or merge on a look at a quiet project', async () => {
    const { here } = withOrigin()
    const one = syncing(here)
    await one.sync.beat()
    resetGitLoad()
    one.later(SYNC_EVERY_MS)
    await one.sync.beat()
    const asked = gitLoad().commands
    // Its branch, where it is checked out, its head, origin's: five small questions a minute.
    expect(gitLoad().started).toBeLessThanOrEqual(5)
    expect(asked.status ?? 0).toBe(0)
    expect(asked.diff ?? 0).toBe(0)
    expect(asked.merge ?? 0).toBe(0)
    // Origin is fetched no oftener than its own clock: not on this look.
    expect(asked.fetch ?? 0).toBe(0)
    // Nothing is due before a minute has passed.
    resetGitLoad()
    one.later(SYNC_EVERY_MS / 2)
    await one.sync.beat()
    expect(gitLoad().started).toBe(0)
  })
})
