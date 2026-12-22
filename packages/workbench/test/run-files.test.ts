import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type EventFilter, matchesFilter, type TadeEvent, taskDir } from '@tade/core'
import type { RunId, WorkerAdapter } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { LaneRecord } from '../src/registry.ts'
import { type RunsHome, settleRuns } from '../src/run-files.ts'
import { Workbench } from '../src/workbench.ts'

// What a harness wrote to launch a run goes once nothing can launch it again:
// its task was made and is gone, and its lane is neither running nor `lost`.

let seq = 0
const said = (type: 'task_created' | 'run_started', task: string): TadeEvent => ({
  seq: ++seq,
  ts: new Date().toISOString(),
  type,
  urgency: 'notable',
  task,
  lane: null,
  run: type === 'run_started' ? `${task}/agent` : null,
  detail: {},
})

/** A task made, and its agent started. */
const ran = (task: string) => [said('task_created', task), said('run_started', task)]

function taskFile(home: string, task: string): void {
  mkdirSync(taskDir(home, task), { recursive: true })
  writeFileSync(join(taskDir(home, task), 'task.yaml'), `id: ${task}\n`)
}

/** A harness that takes away every run it is asked about, and says which it was asked. */
function recording(): WorkerAdapter & {
  asked: RunId[][]
  forgotten: string[]
  archived: boolean[]
} {
  const asked: RunId[][] = []
  const forgotten: string[] = []
  const archived: boolean[] = []
  return {
    id: 'recording',
    asked,
    forgotten,
    archived,
    forgetRecord: async (task: string, how?: { archive: boolean }) => {
      forgotten.push(task)
      archived.push(how?.archive ?? false)
      return true
    },
    forgetRuns: async (runs: readonly RunId[]) => {
      asked.push([...runs])
      return [...runs]
    },
  } as unknown as WorkerAdapter & { asked: RunId[][]; forgotten: string[]; archived: boolean[] }
}

function homeWith(
  events: TadeEvent[],
  lanes: Partial<LaneRecord>[],
  adapters: WorkerAdapter[],
): RunsHome & { warnings: string[] } {
  const warnings: string[] = []
  return {
    home: tmp('tade-run-files-'),
    log: {
      read: async (filter: EventFilter = {}) => events.filter((one) => matchesFilter(one, filter)),
      append: async (event) => {
        if (event.type === 'warning') warnings.push(event.detail.message)
        return said('task_created', 'unused')
      },
    },
    lanes: () => lanes as LaneRecord[],
    adapters: () => adapters,
    warnings,
  }
}

describe('a run’s files', () => {
  it('go once its task is gone, and never for a task still there, a chat, or an agent running or lost', async () => {
    const harness = recording()
    const deps = homeWith(
      [
        ...ran('shop/kept'),
        ...ran('shop/gone'),
        ...ran('shop/running'),
        ...ran('shop/lost'),
        // A chat never had a task file, and is brought back from the journal.
        said('run_started', 'chats/3'),
      ],
      [
        { id: 'shop/running/agent', task: 'shop/running', alive: true },
        { id: 'shop/lost/agent', task: 'shop/lost', alive: false, lost: true },
      ],
      [harness],
    )
    taskFile(deps.home, 'shop/kept')

    expect(await settleRuns(deps)).toEqual(['shop/gone/agent'])
    expect(harness.asked).toEqual([['shop/gone/agent']])
    // And what was kept of its conversation, with it.
    expect(harness.forgotten).toEqual(['shop/gone'])
  })

  it('keep its conversation archived rather than deleted, as the setting says at the time', async () => {
    const harness = recording()
    let archive = true
    const deps = {
      ...homeWith([...ran('shop/one'), ...ran('shop/two')], [], [harness]),
      archive: () => archive,
    }
    await settleRuns(deps, 'shop/one')
    archive = false
    await settleRuns(deps, 'shop/two')
    expect(harness.forgotten).toEqual(['shop/one', 'shop/two'])
    expect(harness.archived).toEqual([true, false])
  })

  it('go for the one task named, when one is', async () => {
    const harness = recording()
    const deps = homeWith([...ran('shop/gone'), ...ran('shop/also-gone')], [], [harness])
    expect(await settleRuns(deps, 'shop/also-gone')).toEqual(['shop/also-gone/agent'])
    expect(await settleRuns(deps, 'shop/never-made')).toEqual([])
    expect(harness.asked).toEqual([['shop/also-gone/agent']])
  })

  it('stay where the task file cannot be reached: that is not work that is over', async () => {
    const harness = recording()
    const deps = homeWith(ran('shop/unreadable'), [], [harness])
    taskFile(deps.home, 'shop/unreadable')
    const tasks = join(taskDir(deps.home, 'shop/unreadable'), '..')
    chmodSync(tasks, 0o000)
    try {
      expect(await settleRuns(deps)).toEqual([])
    } finally {
      chmodSync(tasks, 0o700)
    }
    expect(harness.asked).toEqual([])
  })

  it('are asked of every harness, and one that fails is said without stopping the rest', async () => {
    const after = recording()
    const failing = {
      id: 'broken',
      forgetRuns: async () => {
        throw new Error('EACCES: permission denied')
      },
      forgetRecord: async () => {
        throw new Error('EROFS: read-only file system')
      },
    } as unknown as WorkerAdapter
    const deps = homeWith(ran('shop/gone'), [], [failing, after])
    expect(await settleRuns(deps)).toEqual(['shop/gone/agent'])
    expect(after.asked).toEqual([['shop/gone/agent']])
    expect(deps.warnings).toEqual([
      "could not take away broken's files for runs that are over: Error: EACCES: permission denied",
      'could not take away what broken kept of shop/gone, which is gone: Error: EROFS: read-only file system',
    ])
  })
})

describe('a removed task’s run folder', () => {
  let client: Workbench | null = null
  afterEach(async () => {
    await client?.close().catch(() => {})
    client = null
  })

  it('goes with the task, and one whose task went otherwise goes when the window next opens', async () => {
    const repo = mkrepo()
    const home = tmp('tade-run-files-home-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'agents:',
        '  workspace: checkout',
        'projects:',
        '  shop:',
        `    root: ${repo.root}`,
        '',
      ].join('\n'),
    )
    // What a durable run is launched from: its launch file, and the folder of
    // pictures it was pointed at, both named by the run (`forgetRuns`).
    const hashOf = (run: string) => createHash('sha1').update(run).digest('hex').slice(0, 12)
    const folderOf = (task: string) => join(home, 'runs', 'durable', hashOf(`${task}/agent`))
    const launchOf = (task: string) => `${folderOf(task)}.launch.json`
    const launched = async (task: string) => {
      await client?.createTask({ project: 'shop', slug: task.split('/')[1] ?? '', intent: task })
      await client?.log.append({ type: 'run_started', task, run: `${task}/agent` })
      mkdirSync(folderOf(task), { recursive: true })
      writeFileSync(join(folderOf(task), 'picture.png'), '')
      writeFileSync(launchOf(task), '{}')
    }
    client = await Workbench.open({ home, version: '9.9.9' })
    await launched('shop/refunds')
    await launched('shop/returns')

    await client.removeTask({
      root: repo.root,
      worktree: repo.root,
      branch: 'main',
      task: 'shop/refunds',
    })
    // Taken away behind the removal, a few at a time (`settleRunsLater`).
    await client.runsSettled()
    expect(existsSync(folderOf('shop/refunds'))).toBe(false)
    expect(existsSync(launchOf('shop/refunds'))).toBe(false)
    expect(existsSync(folderOf('shop/returns'))).toBe(true)
    expect(existsSync(launchOf('shop/returns'))).toBe(true)

    await client.close()
    rmSync(taskDir(home, 'shop/returns'), { recursive: true })
    client = await Workbench.open({ home, version: '9.9.9' })
    expect(existsSync(folderOf('shop/returns'))).toBe(false)
    expect(existsSync(launchOf('shop/returns'))).toBe(false)
  })
})
