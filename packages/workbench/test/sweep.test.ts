import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { claim } from '@tade/checks-core'
import {
  buildLockPath,
  ConfigSchema,
  type EventFilter,
  type EventInput,
  PRUNE_FROM_BYTES,
  savedDir,
  type TadeEvent,
  taskDir,
  taskDocumentsDir,
  USED_STAMP,
} from '@tade/core'
import type { ScratchSession, WorkerAdapter } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import { keepVersion, versionsOf } from '../src/document-versions.ts'
import { keptFor } from '../src/kept.ts'
import type { LaneRecord } from '../src/registry.ts'
import { DiskSweeper, type SweepDeps, sweepDisk } from '../src/sweep.ts'
import { createTask, markSwept, readTaskFile, worktreeBack, worktreesAgain } from '../src/tasks.ts'

// The disk sweep, on real folders: a harness's session folders and
// conversations (`leaving`), a real clone with work in it, a real worktree, a
// documents folder with pictures and a film. What each kind may never take is
// the first thing each case shows.

const DAY = 86_400_000

const children: ChildProcess[] = []
afterEach(() => {
  for (const one of children.splice(0)) one.kill('SIGKILL')
})

/** A process that stays in `cwd` until the test ends it. */
async function staying(cwd: string): Promise<void> {
  const child = spawn('sleep', ['600'], { cwd, env: { PATH: process.env.PATH }, stdio: 'ignore' })
  children.push(child)
  await new Promise((started) => child.once('spawn', started))
}

/** A folder and everything in it last changed `days` ago. */
function aged(path: string, days: number): void {
  const then = new Date(Date.now() - days * DAY)
  const walk = (dir: string) => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const inner = join(dir, one.name)
      if (one.isDirectory()) walk(inner)
      utimesSync(inner, then, then)
    }
  }
  walk(path)
  utimesSync(path, then, then)
}

/** The session a task's agent works in, as the harness below names it. */
const sessionIdFor = (task: string) => `session-${task.replace(/\//g, '-')}`

/**
 * A harness that leaves things on the disk, as the sweep asks one — Pi Durable leaves nothing
 * (`scratch: false`), so the sweep's lister is this, over folders of the test's own: every session's
 * temporary folder is `<base>/<session>`, one is open when `open` names it, and a task's
 * conversation is `<records>/<folder>/<session>.jsonl` with `<session>/` beside it.
 */
function leaving(base: string, records: string, open: ReadonlySet<string>): WorkerAdapter {
  const scratches = (): ScratchSession[] =>
    readdirSync(base, { withFileTypes: true })
      .filter((one) => one.isDirectory())
      .map((one) => ({
        folder: join(base, one.name),
        session: one.name,
        touched: statSync(join(base, one.name)).mtimeMs,
        live: open.has(one.name),
      }))
  const conversationFiles = (task: string) =>
    (existsSync(records) ? readdirSync(records) : []).flatMap((dir) =>
      [`${sessionIdFor(task)}.jsonl`, `${sessionIdFor(task)}.jsonl.gz`, sessionIdFor(task)]
        .map((name) => join(records, dir, name))
        .filter((path) => existsSync(path)),
    )
  return {
    id: 'leaving',
    capabilities: { scratch: true },
    conversationKey: (task: string) => sessionIdFor(task),
    records: () => [records],
    leftovers: {
      scratches: async () => scratches(),
      conversationFiles: async (task: string) => conversationFiles(task),
    },
  } as unknown as WorkerAdapter
}

function world(
  opts: {
    transcripts?: 'archive' | 'delete' | 'keep'
    lanes?: Partial<LaneRecord>[]
    builds?: string
  } = {},
) {
  const repo = mkrepo()
  const home = repo.home
  const base = tmp('tade-sweep-tmp-')
  const records = tmp('tade-sweep-records-')
  const open = new Set<string>()
  const events: TadeEvent[] = []
  const settings = ConfigSchema.parse({
    projects: {
      shop: { root: repo.root, ...(opts.builds ? { builds: { shared: opts.builds } } : {}) },
    },
    conversations: {
      keep:
        opts.transcripts === undefined || opts.transcripts === 'archive'
          ? '14 days, 10 GB'
          : opts.transcripts,
    },
  })
  const deps: SweepDeps = {
    home,
    config: () => settings,
    log: {
      read: async (filter: EventFilter) =>
        events.filter((one) => !filter.types || filter.types.includes(one.type)),
      append: async (input: EventInput) => {
        const line = {
          seq: events.length,
          ts: new Date().toISOString(),
          urgency: 'routine',
          task: null,
          lane: null,
          run: null,
          detail: {},
          ...input,
        } as TadeEvent
        events.push(line)
        return line
      },
    },
    lanes: () => (opts.lanes ?? []) as LaneRecord[],
    adapters: () => [leaving(base, records, open)],
  }
  /** A line of the journal, `days` ago. */
  const said = (
    type: TadeEvent['type'],
    task: string,
    days: number,
    detail: Record<string, unknown> = {},
  ) =>
    events.push({
      seq: events.length,
      ts: new Date(Date.now() - days * DAY).toISOString(),
      type,
      urgency: 'notable',
      task,
      lane: null,
      run: null,
      detail,
    })
  const session = (task: string) => {
    const folder = join(base, sessionIdFor(task))
    mkdirSync(join(folder, 'scratchpad'), { recursive: true })
    writeFileSync(join(folder, 'scratchpad', 'notes.txt'), 'x'.repeat(20_000))
    return folder
  }
  const swept = () => events.filter((one) => one.type === 'disk_swept')
  const sweep = (apply = true) => sweepDisk(deps, { apply, signal: new AbortController().signal })
  return { repo, home, base, records, open, events, deps, said, session, swept, sweep }
}

describe('the temporary folders of sessions nobody has any more', () => {
  it('takes one idle for a day that no agent, process or record of its harness’s has, and says so', async () => {
    const w = world()
    const idle = w.session('shop/gone')
    const fresh = w.session('shop/recent')
    aged(idle, 2)
    const looked = await w.sweep(false)
    expect(looked.tallies.scratch.paths).toEqual([idle])
    expect(existsSync(idle)).toBe(true)
    expect(w.swept()).toEqual([])

    const done = await w.sweep()
    expect(done.trouble).toEqual([])
    expect(existsSync(idle)).toBe(false)
    expect(existsSync(fresh)).toBe(true)
    const [line] = w.swept()
    expect(line?.detail.scratch).toMatchObject({ count: 1, paths: [idle] })
    const scratch = line?.detail.scratch as { bytes?: number } | undefined
    expect(scratch?.bytes).toBeGreaterThan(20_000)
  })

  it('never one a live lane’s, one its harness says is open, or one a process is in', async () => {
    const live = `shop/live-${randomUUID().slice(0, 8)}`
    const w = world({
      lanes: [{ task: live, alive: true, spec: { cwd: '/' } } as Partial<LaneRecord>],
    })
    const lane = w.session(live)
    const open = w.session('shop/open-elsewhere')
    const used = w.session('shop/used')
    w.open.add(sessionIdFor('shop/open-elsewhere'))
    for (const one of [lane, open, used]) aged(one, 5)
    await staying(join(used, 'scratchpad'))
    const done = await w.sweep()
    expect(done.tallies.scratch.count).toBe(0)
    for (const one of [lane, open, used]) expect(existsSync(one)).toBe(true)
  })

  it('saves what was unfinished in a checkout in it before it goes, as patches for its task', async () => {
    const w = world()
    w.said('task_created', 'shop/refunds', 3)
    const folder = w.session('shop/refunds')
    const clone = join(folder, 'scratchpad', 'clone')
    runGit(folder, 'clone', '-q', w.repo.root, clone)
    writeFileSync(join(clone, 'README.md'), '# half done\n')
    aged(folder, 2)
    const done = await w.sweep()
    expect(existsSync(folder)).toBe(false)
    expect(done.patches).toEqual([savedDir(w.home, 'shop/refunds')])
    const patches = readdirSync(savedDir(w.home, 'shop/refunds'))
    expect(patches.some((one) => one.endsWith('.patch'))).toBe(true)
  })
})

describe('the pictures and films of decided documents', () => {
  it('goes from a folder whose document was decided long ago, keeping the text and the picture it shows', async () => {
    const w = world()
    const folder = taskDocumentsDir(w.home, 'shop/research')
    mkdirSync(join(folder, 'shots'), { recursive: true })
    const big = 'x'.repeat(PRUNE_FROM_BYTES * 2)
    const report = join(folder, 'report.md')
    writeFileSync(report, '# Findings\n\n![the screen](shots/b.png)\n')
    for (const name of ['shots/a.png', 'shots/b.png', 'walkthrough.mp4'])
      writeFileSync(join(folder, name), big)
    w.said('run_started', 'shop/research', 60)
    w.said('task_done', 'shop/research', 59, { produces: report, bytes: 40 })
    // Another task's folder, never decided about.
    const undecided = taskDocumentsDir(w.home, 'shop/audit')
    mkdirSync(undecided, { recursive: true })
    writeFileSync(join(undecided, 'film.mp4'), big)
    w.said('run_started', 'shop/audit', 60)
    w.said('task_done', 'shop/audit', 59, { produces: join(undecided, 'audit.md') })

    await w.sweep()
    expect(existsSync(join(folder, 'walkthrough.mp4'))).toBe(true)

    w.said('document_triaged', 'shop/research', 45, {
      path: report,
      by: 'person',
      decided: 'shipped',
    })
    const done = await w.sweep()
    expect(done.tallies.documents.count).toBe(2)
    expect(readdirSync(folder).sort()).toEqual(['report.md', 'shots'])
    expect(readdirSync(join(folder, 'shots'))).toEqual(['b.png'])
    expect(existsSync(join(undecided, 'film.mp4'))).toBe(true)
  })

  it('never takes a version of a document that is there, and takes those of one that is gone', async () => {
    const w = world()
    const folder = taskDocumentsDir(w.home, 'shop/film')
    mkdirSync(folder, { recursive: true })
    const big = 'x'.repeat(PRUNE_FROM_BYTES * 2)
    const kept = { versions: true, keep_versions: 0 }
    for (const name of ['here.mp4', 'gone.mp4']) {
      const path = join(folder, name)
      writeFileSync(path, big)
      w.said('run_started', 'shop/film', 60)
      w.said('task_done', 'shop/film', 59, { produces: path, bytes: 40 })
      await keepVersion(w.home, 'shop/film', path, kept)
      w.said('document_triaged', 'shop/film', 45, { path, by: 'person', decided: 'shipped' })
    }
    const gone = join(folder, 'gone.mp4')
    rmSync(gone)
    w.said('document_gone', 'shop/film', 44, { path: gone })
    const done = await w.sweep()
    expect(done.tallies.documents).toMatchObject({ count: 1, bytes: big.length })
    expect(await versionsOf(w.home, 'shop/film', join(folder, 'here.mp4'))).toHaveLength(1)
    expect(await versionsOf(w.home, 'shop/film', gone)).toEqual([])
  })
})

describe('the conversations of tasks removed long ago', () => {
  function conversation(w: ReturnType<typeof world>, task: string) {
    const dir = join(w.records, '-x-shop')
    const session = sessionIdFor(task)
    mkdirSync(join(dir, session, 'subagents'), { recursive: true })
    writeFileSync(join(dir, `${session}.jsonl`), '{"type":"user"}\n'.repeat(500))
    writeFileSync(
      join(dir, session, 'subagents', 'one.jsonl'),
      '{"type":"assistant"}\n'.repeat(500),
    )
    return {
      record: join(dir, `${session}.jsonl`),
      beside: join(dir, session, 'subagents', 'one.jsonl'),
    }
  }

  it('are compressed where they are, never the orchestrator’s, and never one removed lately', async () => {
    const w = world()
    const old = conversation(w, 'shop/old')
    const recent = conversation(w, 'shop/recent')
    const orchestrator = conversation(w, 'tade/orchestrator/2')
    w.said('task_removed', 'shop/old', 40)
    w.said('task_removed', 'shop/recent', 3)
    w.said('task_removed', 'tade/orchestrator/2', 90)
    const done = await w.sweep()
    expect(existsSync(old.record)).toBe(false)
    expect(gunzipSync(readFileSync(`${old.record}.gz`)).toString()).toBe(
      '{"type":"user"}\n'.repeat(500),
    )
    expect(existsSync(`${old.beside}.gz`)).toBe(true)
    expect(existsSync(recent.record)).toBe(true)
    expect(existsSync(orchestrator.record)).toBe(true)
    expect(done.tallies.transcripts.count).toBe(2)
    // Compressed once: the next pass has nothing left to do.
    expect((await w.sweep()).tallies.transcripts.count).toBe(0)
  })

  it('are deleted when that is the setting, and left when it is keep', async () => {
    const kept = world({ transcripts: 'keep' })
    const one = conversation(kept, 'shop/old')
    kept.said('task_removed', 'shop/old', 40)
    await kept.sweep()
    expect(existsSync(one.record)).toBe(true)

    const deleting = world({ transcripts: 'delete' })
    const two = conversation(deleting, 'shop/old')
    deleting.said('task_removed', 'shop/old', 40)
    await deleting.sweep()
    expect(existsSync(two.record)).toBe(false)
    expect(existsSync(two.beside)).toBe(false)
  })
})

describe('batch trees, saved patches and worktrees', () => {
  it('takes a closed project’s batch tree, and one nothing ran in for the keep, and not a busy one', async () => {
    const w = world()
    const closed = join(w.home, 'projects', 'gone', 'batch')
    const quiet = join(w.home, 'projects', 'shop', 'batch')
    for (const dir of [closed, quiet]) mkdirSync(join(dir, '.git'), { recursive: true })
    writeFileSync(join(quiet, '.git', 'index'), 'x')
    await w.sweep()
    expect(existsSync(closed)).toBe(false)
    expect(existsSync(quiet)).toBe(true)
    aged(quiet, 40)
    await w.sweep()
    expect(existsSync(quiet)).toBe(false)
  })

  it('keeps saved patches to an age and a count, never one saved today', async () => {
    const w = world()
    const parent = join(w.home, 'projects', 'shop', 'saved')
    for (const name of ['old', 'week', 'today'])
      mkdirSync(join(parent, name, 'x'), { recursive: true })
    aged(join(parent, 'old'), 40)
    aged(join(parent, 'week'), 7)
    const done = await w.sweep()
    expect(done.tallies.saved.paths).toEqual([join(parent, 'old')])
    expect(readdirSync(parent).sort()).toEqual(['today', 'week'])
  })

  it('takes a removed task’s worktree left behind, saving what was unfinished and keeping its branch', async () => {
    const w = world()
    const path = join(w.home, 'worktrees', 'shop-fix')
    runGit(w.repo.root, 'worktree', 'add', '-q', '-b', 'tade/fix', path)
    writeFileSync(join(path, 'README.md'), '# fixed, nearly\n')
    // A task still there keeps its worktree, however old: it is made again on open.
    const kept = join(w.home, 'worktrees', 'shop-kept')
    runGit(w.repo.root, 'worktree', 'add', '-q', '-b', 'tade/kept', kept)
    mkdirSync(taskDir(w.home, 'shop/kept'), { recursive: true })
    writeFileSync(join(taskDir(w.home, 'shop/kept'), 'task.yaml'), 'id: shop/kept\nproject: shop\n')
    // Work in a worktree changes its index, which git keeps in the checkout's own `.git`.
    for (const one of [path, kept, join(w.repo.root, '.git', 'worktrees')]) aged(one, 40)
    const done = await w.sweep()
    expect(done.trouble).toEqual([])
    expect(existsSync(path)).toBe(false)
    expect(existsSync(kept)).toBe(true)
    expect(runGit(w.repo.root, 'branch', '--list', 'tade/fix').trim()).toContain('tade/fix')
    expect(runGit(w.repo.root, 'worktree', 'list')).not.toContain('shop-fix')
    expect(await keptFor(w.home, 'shop/fix')).toMatchObject({ files: 1, patch: 'shop-fix.patch' })
  })
})

describe('the worktrees of finished tasks', () => {
  /** A task of `shop` in a worktree of its own, with a commit of its own, finished long ago. */
  async function finished(w: ReturnType<typeof world>, slug: string) {
    const task = await createTask({
      home: w.home,
      project: 'shop',
      root: w.repo.root,
      slug,
      intent: `finish ${slug}`,
      worktreeRoot: join(w.home, 'worktrees'),
    })
    w.repo.commit(`the ${slug} work`, { [`${slug}.ts`]: 'done\n' }, task.worktree)
    w.said('run_started', task.id, 40)
    w.said('task_done', task.id, 39)
    return task
  }
  const old = (w: ReturnType<typeof world>, ...paths: string[]) => {
    for (const one of [...paths, join(w.repo.root, '.git', 'worktrees')]) aged(one, 40)
  }

  it('takes one merged into the base with nothing uncommitted, keeping its branch and file, and is never made again', async () => {
    const w = world()
    const task = await finished(w, 'fix')
    runGit(w.repo.root, 'merge', '-q', '--ff-only', 'tade/fix')
    old(w, task.worktree)
    const done = await w.sweep()
    expect(done.trouble).toEqual([])
    expect(done.tallies.worktrees.paths).toEqual([task.worktree])
    expect(existsSync(task.worktree)).toBe(false)
    expect(runGit(w.repo.root, 'worktree', 'list')).not.toContain('shop-fix')
    expect(runGit(w.repo.root, 'branch', '--list', 'tade/fix')).toContain('tade/fix')
    const file = await readTaskFile(w.home, task.id)
    expect(file?.swept).toMatchObject({ branch: 'tade/fix', worktree: task.worktree })
    expect(w.swept().at(-1)?.detail.worktrees).toMatchObject({ count: 1 })
    // A restored home has the branch only on its remote: it is not made again all the same.
    runGit(w.repo.root, 'branch', '-D', 'tade/fix')
    expect(
      await worktreesAgain({
        home: w.home,
        config: ConfigSchema.parse({ projects: { shop: { root: w.repo.root } } }),
        log: w.deps.log as never,
      }),
    ).toEqual([])
    expect(existsSync(task.worktree)).toBe(false)
  })

  it('puts it back from its branch when its agent is started again', async () => {
    const w = world()
    const task = await finished(w, 'again')
    runGit(w.repo.root, 'merge', '-q', '--ff-only', 'tade/again')
    old(w, task.worktree)
    // What the sweep kept, and why, is its own word that it is done with the
    // worktree: said first, so a worktree left behind says what kept it.
    const done = await w.sweep()
    expect(done.kept).toEqual([])
    expect(done.trouble).toEqual([])
    expect(existsSync(task.worktree)).toBe(false)
    const config = ConfigSchema.parse({ projects: { shop: { root: w.repo.root } } })
    expect(await worktreeBack(w.home, config, task.id, task.worktree)).toBe(true)
    expect(runGit(task.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('tade/again')
    expect(existsSync(join(task.worktree, 'again.ts'))).toBe(true)
    expect((await readTaskFile(w.home, task.id))?.swept).toBeUndefined()
    // Nothing to put back the second time, or for a task the sweep never took.
    expect(await worktreeBack(w.home, config, task.id, task.worktree)).toBe(false)
    // A file that names somewhere Tade never made one, or a branch not Tade's, is refused.
    runGit(w.repo.root, 'worktree', 'remove', task.worktree)
    const elsewhere = join(tmp('tade-elsewhere-'), 'wt')
    await markSwept(w.home, task.id, { branch: 'tade/again', worktree: elsewhere, at: new Date() })
    await expect(worktreeBack(w.home, config, task.id, elsewhere)).rejects.toThrow(
      /not one Tade made/,
    )
    await markSwept(w.home, task.id, {
      branch: '--orphan',
      worktree: task.worktree,
      at: new Date(),
    })
    await expect(worktreeBack(w.home, config, task.id, task.worktree)).rejects.toThrow(
      /not one Tade made/,
    )
    expect(existsSync(elsewhere)).toBe(false)
  })

  it('keeps one unmerged, one with changes, one with its agent open or started again, and one finished lately; says why once', async () => {
    const lanes = [{ task: 'shop/open', alive: true, lost: false, spec: { cwd: '/elsewhere' } }]
    const w = world({ lanes: lanes as Partial<LaneRecord>[] })
    const unmerged = await finished(w, 'unmerged')
    const dirty = await finished(w, 'dirty')
    runGit(w.repo.root, 'merge', '-q', '--ff-only', 'tade/dirty')
    writeFileSync(join(dirty.worktree, 'notes.txt'), 'not committed\n')
    const open = await finished(w, 'open')
    const restarted = await finished(w, 'restarted')
    w.said('run_started', restarted.id, 1)
    const lately = await finished(w, 'lately')
    old(w, unmerged.worktree, dirty.worktree, open.worktree, restarted.worktree)
    const done = await w.sweep()
    expect(done.tallies.worktrees.count).toBe(0)
    for (const one of [unmerged, dirty, open, restarted, lately]) {
      expect(existsSync(one.worktree)).toBe(true)
    }
    expect(done.kept).toEqual([
      { task: 'shop/dirty', because: 'it has 1 change not committed' },
      { task: 'shop/open', because: 'its agent is open' },
      { task: 'shop/unmerged', because: 'tade/unmerged is not merged into main' },
    ])
    expect(w.swept().at(-1)?.detail.kept).toEqual(done.kept)
    // The same reasons again are not said again.
    const lines = w.swept().length
    await w.sweep()
    expect(w.swept().length).toBe(lines)
  })

  it('leaves a finished task that works in the checkout, and one of a closed project', async () => {
    const w = world()
    const task = await createTask({
      home: w.home,
      project: 'shop',
      root: w.repo.root,
      slug: 'shared',
      intent: 'work beside the others',
      worktreeRoot: join(w.home, 'worktrees'),
      workspace: 'checkout',
    })
    w.said('task_done', task.id, 39)
    // A folder in the worktrees named like the task, which is not its to lose.
    const folder = join(w.home, 'worktrees', 'shop-shared')
    mkdirSync(folder, { recursive: true })
    aged(folder, 40)
    const closed = join(w.home, 'worktrees', 'gone-fix')
    mkdirSync(closed, { recursive: true })
    aged(closed, 40)
    const done = await w.sweep()
    expect(existsSync(folder)).toBe(true)
    expect(existsSync(closed)).toBe(true)
    expect(done.kept).toEqual([])
  })
})

describe('a project’s shared build folders', () => {
  it('takes one a build Tade handed it stamped and nobody built in for a day; never one unstamped or held', async () => {
    const shared = tmp('tade-sweep-builds-')
    const w = world({ builds: shared })
    const derived = join(shared, 'DerivedData')
    const cargo = join(shared, 'cargo')
    mkdirSync(join(derived, 'Build'), { recursive: true })
    writeFileSync(join(derived, USED_STAMP), 'shop/fix\n')
    writeFileSync(join(derived, 'Build', 'app.o'), 'x'.repeat(20_000))
    // Somebody's own folder where the shared path points: never stamped, never Tade's.
    mkdirSync(cargo)
    writeFileSync(join(cargo, 'mine'), 'x')
    aged(derived, 2)
    aged(cargo, 30)
    // Held: somebody is building in it, however old it looks.
    const held = await claim(buildLockPath(w.home, derived), { what: 'shop/other' })
    if ('held' in held) throw new Error('the lock should have been free')
    expect((await w.sweep()).tallies.builds.count).toBe(0)
    await held.release()

    const done = await w.sweep()
    expect(done.tallies.builds.paths).toEqual([derived])
    expect(done.tallies.builds.bytes).toBeGreaterThan(20_000)
    expect(existsSync(derived)).toBe(false)
    expect(existsSync(join(cargo, 'mine'))).toBe(true)
    expect(w.swept().at(-1)?.detail.builds).toMatchObject({ count: 1, paths: [derived] })
  })

  it('keeps one built in within the day', async () => {
    const shared = tmp('tade-sweep-builds-')
    const w = world({ builds: shared })
    const derived = join(shared, 'DerivedData')
    mkdirSync(derived, { recursive: true })
    writeFileSync(join(derived, USED_STAMP), 'shop/fix\n')
    expect((await w.sweep()).tallies.builds.count).toBe(0)
    expect(existsSync(derived)).toBe(true)
  })
})

describe('one pass at a time', () => {
  it('hands a second ask the pass already under way, and stops when closed', async () => {
    const w = world()
    const sweeper = new DiskSweeper(w.deps)
    const one = sweeper.sweep(false)
    expect(sweeper.sweep(false)).toBe(one)
    await one
    await sweeper.close()
    const after = await sweeper.sweep(true)
    expect(after.trouble).toContain('Tade closed before the sweep was done')
  })
})
