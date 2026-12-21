import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type LaneId, taskDir } from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// State Tade wrote before Pi Durable became the only harness still names the
// harness that was retired. It must read as durable when that state is used,
// rather than sending a stop or a start to an adapter that no longer exists.

class LaneAdapter extends FakeAdapter {
  override readonly id = 'durable'

  override launchSpec(spec: WorkerSpec) {
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }
}

describe('a harness name in state an older Tade wrote', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench | null = null
  let adapters: LaneAdapter[]

  const open = async (): Promise<Workbench> => {
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnesses: {
        durable: () => {
          const made = new LaneAdapter()
          adapters.push(made)
          return made
        },
      },
    })
    return client
  }

  beforeEach(() => {
    repo = mkrepo()
    home = tmp('tade-legacy-harness-')
    adapters = []
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
  })

  afterEach(async () => {
    await client?.stopEverything().catch(() => {})
    client = null
  })

  it('stops an unsupervised agent whose lane named claude-code, through durable', async () => {
    await open()
    const task = await client!.createTask({ project: 'app', slug: 'old', intent: 'fix it' })
    await client!.close()
    const lane = `${task.id}/agent` as LaneId
    writeFileSync(
      join(home, 'lanes.json'),
      JSON.stringify({
        version: 1,
        driver: 'pty',
        lanes: [
          {
            id: lane,
            task: task.id,
            kind: 'agent',
            spec: { id: lane, cwd: task.worktree, command: process.execPath, args: [] },
            pid: null,
            startedAt: 1,
            title: task.id,
            alive: false,
            exitCode: 0,
            lastOutputAt: null,
            harness: 'claude-code',
          },
        ],
      }),
    )

    await open()
    await client!.stopAgent(task.id)

    expect(adapters.at(-1)?.stopped).toEqual([lane])
    expect(client!.lane(lane)?.harness).toBe('durable')
    const saved = JSON.parse(readFileSync(join(home, 'lanes.json'), 'utf8')) as {
      lanes: { harness?: string }[]
    }
    expect(saved.lanes[0]?.harness).toBe('durable')
    const warnings = await client!.events({ types: ['warning'], task: task.id })
    expect(
      warnings.filter((event) =>
        String(event.detail.message).includes('agent could not be stopped'),
      ),
    ).toEqual([])
  })

  it('starts a task whose file named claude-code on durable', async () => {
    await open()
    const task = await client!.createTask({ project: 'app', slug: 'old-task', intent: 'fix it' })
    await client!.close()
    const file = join(taskDir(home, task.id), 'task.yaml')
    writeFileSync(file, `${readFileSync(file, 'utf8')}harness: claude-code\n`)

    await open()
    const lane = await client!.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })

    expect(lane).toMatchObject({ alive: true, harness: 'durable' })
  })
})
