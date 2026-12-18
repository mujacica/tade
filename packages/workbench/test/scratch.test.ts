import { type ChildProcess, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { savedDir, type TadeEvent, taskDir } from '@tade/core'
import type { WorkerAdapter } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, runGit, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { LaneRecord } from '../src/registry.ts'
import { type Scratch, Scratches, scratchOf, settleScratch, type Untold } from '../src/scratch.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// What becomes of the temporary folder a removed task's agent was given: saved
// from, deleted, or kept with why — and what is written down about each.

// Its own name every time: a process is known as a task's by that name, looked
// for over the whole machine, so any other test's or run's process carrying the
// same one is its agent's here too.
const SLUG = `refunds-${randomUUID().slice(0, 8)}`
const TASK = `shop/${SLUG}`

const children: ChildProcess[] = []
afterEach(() => {
  for (const one of children.splice(0)) one.kill('SIGKILL')
})

/** A process that stays until the test ends it. */
async function staying(cwd: string, env: Record<string, string> = {}): Promise<ChildProcess> {
  const child = spawn('sleep', ['600'], {
    cwd,
    env: { PATH: process.env.PATH, ...env },
    stdio: 'ignore',
  })
  children.push(child)
  await new Promise((started) => child.once('spawn', started))
  return child
}

/** A harness whose one task's folder is this. */
function harness(scratch: WorkerAdapter['scratch'], can = true): WorkerAdapter {
  return { id: 'given', capabilities: { scratch: can }, scratch } as unknown as WorkerAdapter
}

async function world(lanes: Partial<LaneRecord>[] = []) {
  const project = mkrepo()
  const home = tmp('tade-scratch-home-')
  const shared = tmp('tade-scratch-shared-')
  const folder = join(shared, 'session')
  mkdirSync(join(folder, 'scratchpad'), { recursive: true })
  mkdirSync(join(shared, 'another-session'))
  writeFileSync(join(folder, 'scratchpad', 'notes.txt'), 'x'.repeat(10_000))
  const events: TadeEvent[] = []
  const deps = {
    home,
    log: {
      append: async (event: Partial<TadeEvent>) => {
        const line = { seq: events.length, ts: '', urgency: 'notable', ...event } as TadeEvent
        events.push(line)
        return line
      },
    },
    lanes: () => lanes as LaneRecord[],
  } as ConstructorParameters<typeof Scratches>[0]
  const [one] = (await scratchOf([harness(async () => folder)], TASK, [project.root])) as Scratch[]
  if (!one) throw new Error('no folder was named')
  const over = new AbortController()
  const settle = (more: { going?: number; most?: number } = {}) =>
    settleScratch(deps, one, {
      task: TASK,
      root: project.root,
      signal: over.signal,
      going: 0,
      ...more,
    })
  const why = () => events.find((event) => event.type === 'scratch_kept')?.detail
  return { project, home, shared, folder, events, deps, one, over, settle, why }
}

describe('which folders are asked about', () => {
  it('are those of harnesses that give one, for each folder the agent worked in, once each', async () => {
    const asked: string[] = []
    const folder = tmp('tade-scratch-')
    const gives = harness(async (_task, cwd) => {
      asked.push(cwd)
      return cwd === '/a' ? folder : null
    })
    const none = harness(async () => {
      throw new Error('asked all the same')
    }, false)
    const found = await scratchOf([none, gives], TASK, ['/a', '/b', '/a'])
    expect(asked).toEqual(['/a', '/b'])
    expect(found).toMatchObject([{ harness: 'given', folder }])
  })

  it('are kept, and that is said, where a harness cannot tell', async () => {
    const { deps, events } = await world()
    const cannot = harness(async () => {
      throw new Error('/tmp/x is not a folder, so it is left alone')
    })
    const [one] = (await scratchOf([cannot], TASK, ['/a'])) as Untold[]
    if (!one) throw new Error('nothing was said')
    await settleScratch(deps, one, { task: TASK, root: null, signal: new AbortController().signal })
    expect(events).toMatchObject([
      {
        type: 'scratch_kept',
        task: TASK,
        detail: {
          harness: 'given',
          folder: null,
          why: '/tmp/x is not a folder, so it is left alone',
        },
      },
    ])
  })
})

describe('a folder nothing is unfinished in', () => {
  it('is deleted with its size written down, and nothing beside it or outside it is', async () => {
    const { folder, shared, project, events, settle } = await world()
    const outside = tmp('tade-outside-')
    writeFileSync(join(outside, 'theirs.txt'), 'x')
    symlinkSync(outside, join(folder, 'out'))
    symlinkSync(project.root, join(folder, 'scratchpad', 'project'))
    await settle()
    expect(existsSync(folder)).toBe(false)
    expect(readdirSync(shared)).toEqual(['another-session'])
    expect(existsSync(join(outside, 'theirs.txt'))).toBe(true)
    expect(existsSync(join(project.root, 'README.md'))).toBe(true)
    expect(events).toMatchObject([
      { type: 'scratch_deleted', task: TASK, detail: { harness: 'given', folder, saved: null } },
    ])
    expect(events[0]?.detail.bytes).toBeGreaterThanOrEqual(10_000)
  })

  it('is deleted with folders in it that were made read-only', async () => {
    const { folder, settle } = await world()
    const cache = join(folder, 'mod', 'pkg')
    mkdirSync(cache, { recursive: true })
    writeFileSync(join(cache, 'a.go'), 'x')
    chmodSync(cache, 0o555)
    chmodSync(join(folder, 'mod'), 0o555)
    await settle()
    expect(existsSync(folder)).toBe(false)
  })
})

describe('a folder with unfinished work', () => {
  it('is saved under the task’s name, which is written down before it is deleted', async () => {
    const { folder, home, project, events, settle } = await world()
    const clone = join(folder, 'clone')
    runGit(folder, 'clone', '-q', project.root, clone)
    writeFileSync(join(clone, 'new.ts'), 'unfinished\n')
    await settle()
    expect(existsSync(folder)).toBe(false)
    const saved = savedDir(home, TASK)
    expect(saved).toBe(join(home, 'projects', 'shop', 'saved', SLUG))
    expect(readdirSync(saved).sort()).toEqual(['clone.patch', 'saved.txt'])
    expect(events.map((event) => event.type)).toEqual(['scratch_saved', 'scratch_deleted'])
    expect(events[0]?.detail).toMatchObject({ folder, saved, checkouts: 1 })
    expect(events[0]?.detail.bytes).toBeGreaterThan(0)
    expect(events[1]?.detail).toMatchObject({ folder, saved })
  })

  it('leaves a worktree’s project and its branches as they were', async () => {
    const { folder, project, settle } = await world()
    runGit(project.root, 'worktree', 'add', '-q', '-b', 'side', join(folder, 'wt'))
    await settle()
    expect(existsSync(folder)).toBe(false)
    expect(runGit(project.root, 'branch', '--list', 'side')).toContain('side')
    expect(runGit(project.root, 'status', '--porcelain')).toBe('')
  })
})

describe('a folder that is kept', () => {
  const stays = async (
    { folder, events, why }: Awaited<ReturnType<typeof world>>,
    said: RegExp,
  ) => {
    expect(existsSync(join(folder, 'scratchpad', 'notes.txt'))).toBe(true)
    expect(events.map((event) => event.type)).toEqual(['scratch_kept'])
    expect(why()).toMatchObject({ folder, saved: null, deleted: false })
    expect(why()?.why).toMatch(said)
    expect(why()?.bytes).toBeGreaterThanOrEqual(10_000)
  }

  it('is one whose work could not be saved', async () => {
    const one = await world()
    mkdirSync(join(one.folder, 'clone'))
    writeFileSync(join(one.folder, 'clone', '.git'), 'gitdir: /nowhere\n')
    await one.settle()
    await stays(one, /git rev-parse could not read/)
    expect(existsSync(savedDir(one.home, TASK))).toBe(false)
  })

  it('is one with more unfinished than a patch should be', async () => {
    const one = await world()
    runGit(one.folder, 'init', '-q', 'big')
    writeFileSync(join(one.folder, 'big', 'big.bin'), 'x'.repeat(5_000))
    await one.settle({ most: 1_000 })
    await stays(one, /more than 1000 B/)
  })

  it('is one whose task is there again', async () => {
    const one = await world()
    mkdirSync(taskDir(one.home, TASK), { recursive: true })
    writeFileSync(join(taskDir(one.home, TASK), 'task.yaml'), `id: ${TASK}\n`)
    await one.settle()
    await stays(one, /the task is still there/)
  })

  it('is one whose lane runs, or is to be opened again', async () => {
    const running = await world([{ id: `${TASK}/agent`, task: TASK, alive: true }])
    await running.settle()
    await stays(running, new RegExp(`its lane ${TASK}/agent is still running`))
    const lost = await world([{ id: `${TASK}/agent`, task: TASK, alive: false, lost: true }])
    await lost.settle()
    await stays(lost, /still running/)
  })

  it('is one a process works in, and goes once that has ended', async () => {
    const one = await world()
    const child = await staying(join(one.folder, 'scratchpad'))
    await one.settle()
    await stays(one, new RegExp(`a process of its agent’s, ${child.pid}, is still running`))
    setTimeout(() => child.kill('SIGKILL'), 500)
    await one.settle({ going: 30_000 })
    expect(existsSync(one.folder)).toBe(false)
  })

  it('is one a process its lane started still runs from anywhere, but not another task’s', async () => {
    const other = await world()
    // A name this one begins with is another task.
    await staying(tmp('tade-elsewhere-'), { TADE_TASK_ID: `${TASK}-again` })
    await other.settle()
    expect(existsSync(other.folder)).toBe(false)

    const one = await world()
    // Not one of the system's own programs: macOS hides what those were given.
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      cwd: tmp('tade-elsewhere-'),
      env: { PATH: process.env.PATH, TADE_TASK_ID: TASK, LAST: 'x' },
      stdio: 'ignore',
    })
    children.push(child)
    await new Promise((started) => child.once('spawn', started))
    await one.settle()
    await stays(one, new RegExp(`${child.pid}`))
  })

  it('is one with something else in its place by then', async () => {
    const one = await world()
    renameSync(one.folder, join(one.shared, 'moved'))
    symlinkSync(join(one.shared, 'moved'), one.folder)
    await one.settle()
    expect(one.why()?.why).toMatch(/something else is in its place/)
    expect(existsSync(join(one.shared, 'moved', 'scratchpad', 'notes.txt'))).toBe(true)
    rmSync(one.folder)
    mkdirSync(one.folder)
    await one.settle()
    expect(existsSync(one.folder)).toBe(true)
  })

  it.skipIf(process.getuid?.() === 0)(
    'is said to be only partly deleted where deleting it did not finish, with what is left',
    async () => {
      const one = await world()
      // What is in it can go, and it cannot: the folder above is shut.
      chmodSync(one.shared, 0o555)
      await one.settle().finally(() => chmodSync(one.shared, 0o700))
      expect(existsSync(one.folder)).toBe(true)
      expect(readdirSync(one.folder)).toEqual([])
      expect(one.events.map((event) => event.type)).toEqual(['scratch_kept'])
      expect(one.why()).toMatchObject({ deleted: true, saved: null })
      expect(one.why()?.why).toMatch(/it could not be deleted/)
      expect(one.why()?.bytes).toBeLessThan(10_000)
    },
  )

  it('is one Tade closed on, each of them written down', async () => {
    const one = await world()
    const all = new Scratches(one.deps)
    all.settle(TASK, one.project.root, [one.one, { harness: 'given', why: 'could not tell' }])
    await all.close()
    expect(existsSync(one.folder)).toBe(true)
    expect(one.events.map((event) => [event.type, event.detail.why])).toEqual([
      ['scratch_kept', 'Tade closed before it was done'],
      ['scratch_kept', 'could not tell'],
    ])
  })

  it('is said to whoever closes where the journal could not be written to', async () => {
    const one = await world()
    const all = new Scratches({
      ...one.deps,
      log: {
        append: async () => {
          throw new Error('ENOSPC')
        },
      },
    })
    all.settle(TASK, one.project.root, [one.one])
    await all.settled()
    await expect(all.close()).rejects.toThrow('ENOSPC')
  })
})

/**
 * A harness that gives each task's agent a temporary folder of its own, by the
 * folder it works in and the task, the way Claude Code laid its sessions' out —
 * and names it only for a task an agent ran in, as Claude Code's session id was
 * known only once it had. Pi Durable gives none (`scratch: false`).
 */
class Scratching extends FakeAdapter {
  override readonly capabilities = { ...new FakeAdapter().capabilities, scratch: true }
  readonly base: string
  ran = new Set<string>()

  constructor(base: string) {
    super()
    this.base = base
  }

  folderOf(task: string, cwd: string): string {
    return join(this.base, cwd.replace(/[^a-zA-Z0-9]/g, '-'), task.replace(/\//g, '-'))
  }

  override async scratch(task?: string, cwd?: string): Promise<string | null> {
    if (!task || !cwd || !this.ran.has(task)) return null
    const folder = this.folderOf(task, cwd)
    return existsSync(folder) ? folder : null
  }
}

describe('removing a task', () => {
  let client: Workbench | null = null
  afterEach(async () => {
    await client?.close().catch(() => {})
    client = null
  })

  it('takes its agent’s temporary folder with it, without waiting for it, and no other task’s', async () => {
    const repo = mkrepo()
    const home = tmp('tade-scratch-home-')
    const harness = new Scratching(tmp('tade-scratch-tmp-'))
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  workspace: checkout\nprojects:\n  shop:\n    root: ${repo.root}\n`,
    )
    const open = await Workbench.open({
      home,
      version: '9.9.9',
      harnesses: { durable: () => harness },
    })
    client = open
    const given = async (task: string, ran: boolean) => {
      await open.createTask({ project: 'shop', slug: task.split('/')[1] ?? '', intent: task })
      if (ran) {
        await open.log.append({ type: 'run_started', task, run: `${task}/agent` })
        harness.ran.add(task)
      }
      const filed = harness.folderOf(task, repo.root)
      mkdirSync(join(filed, 'scratchpad'), { recursive: true })
      return filed
    }
    const refunds = await given(TASK, true)
    const returns = await given('shop/returns', true)
    const never = await given('shop/never-ran', false)
    runGit(refunds, 'init', '-q', 'scratchpad/try')
    writeFileSync(join(refunds, 'scratchpad', 'try', 'idea.ts'), 'idea\n')

    const remove = (task: string) =>
      open.removeTask({ root: repo.root, worktree: repo.root, branch: 'main', task })
    expect(await remove(TASK)).toMatchObject({ removed: true })
    expect(await remove('shop/never-ran')).toMatchObject({ removed: true })
    await open.scratchSettled()

    expect(existsSync(refunds)).toBe(false)
    expect(existsSync(returns)).toBe(true)
    // No agent ever ran in it here, so whose that folder is, is not known.
    expect(existsSync(never)).toBe(true)
    expect(existsSync(join(repo.root, 'README.md'))).toBe(true)
    const lines = await open.log.read({
      types: ['task_removed', 'scratch_saved', 'scratch_deleted'],
    })
    expect(lines.map((line) => [line.type, line.task])).toEqual([
      ['task_removed', TASK],
      ['task_removed', 'shop/never-ran'],
      ['scratch_saved', TASK],
      ['scratch_deleted', TASK],
    ])
    expect(readdirSync(savedDir(home, TASK)).sort()).toEqual(['saved.txt', 'scratchpad_try.patch'])
  })
})
