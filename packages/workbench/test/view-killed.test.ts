import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LaneId, TaskId } from '@tade/core'
import { LaneNotFoundError } from '@tade/drivers-core'
import { isRunning } from '@tade/drivers-core/conformance'
import type { RunId, WorkerSpec } from '@tade/harnesses-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter, until } from './workers-harness.ts'

// At 05:08 on 26 Dec a test guard in another project (`guard.py --max-processes 16 -- node …`)
// SIGKILLed every process on the machine running `node` that was not its own ancestor. That took
// all 64 agent lanes — each one a view (`view.ts`) of an agent its agent host holds — and not the
// host. Each view's exit was read as its agent's end, so Tade said `stop` to every one of them, and
// the host, told to end all its agents, ended them mid-turn and then itself: "nothing to hold".
//
// A view is not its agent. These hold that a lane killed from outside ends nothing its harness
// still holds, puts the view back, and says so in the journal.

/** A harness whose agents outlive their lanes, as Pi Durable's host keeps them: `held` answers. */
class Hosted extends FakeAdapter {
  /** What the host holds, by run; null for a host that could not be asked. */
  holding: Set<string> | null = new Set()
  readonly launched: string[] = []

  override launchSpec(spec: WorkerSpec) {
    this.launched.push(spec.run)
    this.holding?.add(spec.run)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }

  override async stop(run: RunId): Promise<void> {
    await super.stop(run)
    // Told to stop, the host ends the agent: exactly what must not follow a view's death.
    this.holding?.delete(run)
  }

  async held(): Promise<string[] | null> {
    return this.holding ? [...this.holding] : null
  }
}

describe('a view killed from outside', () => {
  let client: Workbench
  let home: string
  let hosted: Hosted

  beforeEach(async () => {
    const repo = mkrepo()
    home = tmp('tade-view-killed-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    hosted = new Hosted()
    client = await Workbench.open({ home, harnesses: { durable: () => hosted } })
  })

  afterEach(async () => {
    await client.stopEverything().catch(() => {})
    vi.restoreAllMocks()
  })

  const started = async (slug: string) => {
    const task = await client.createTask({ project: 'app', slug, intent: 'fix it' })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    return { task: task.id as TaskId, lane: lane.id as LaneId, pid: lane.pid as number }
  }

  it('ends no agent its harness still holds, and opens its view again', async () => {
    const one = await started('refunds')
    const two = await started('ledger')

    // What the guard did: SIGKILL to the view processes, all at once, the host untouched.
    process.kill(one.pid, 'SIGKILL')
    process.kill(two.pid, 'SIGKILL')

    await until(
      () =>
        [one, two].every((agent) => {
          const lane = client.lane(agent.lane)
          return lane?.alive === true && lane.pid !== agent.pid
        }),
      10_000,
    )
    // Nothing was told to stop, both runs are still supervised, and the host holds both.
    expect(hosted.stopped).toEqual([])
    expect(
      client
        .runs()
        .map((run) => run.run)
        .sort(),
    ).toEqual([two.lane, one.lane].sort())
    expect([...(hosted.holding ?? [])].sort()).toEqual([two.lane, one.lane].sort())
    expect(await client.events({ types: ['run_exited'] })).toEqual([])

    // Said loudly, once, naming each view and the signal that killed it.
    await until(async () => (await client.events({ types: ['warning'] })).length > 0)
    const [said] = (await client.events({ types: ['warning'] })).map(
      (event) => event.detail.message as string,
    )
    expect(said).toMatch(/^2 agents' views ended at once, which is something outside Tade/)
    expect(said).toContain(`${one.lane} was killed (signal 9)`)
    expect(said).toContain(`${two.lane} was killed (signal 9)`)
    expect(said).toContain('its view was opened again')

    // And a view put back is followed like the first: killed again, it comes back again.
    const again = client.lane(one.lane)?.pid as number
    process.kill(again, 'SIGKILL')
    await until(() => {
      const lane = client.lane(one.lane)
      return lane?.alive === true && lane.pid !== again
    }, 10_000)
    expect(hosted.stopped).toEqual([])
  })

  it('handles a view the driver lost before its exit could be followed', async () => {
    const agent = await started('lost')
    const onExit = client.registry.onExit.bind(client.registry)
    let missing = true
    // Make the window between relaunch returning and followExit subscribing certain, rather than
    // waiting for a loaded runner to hit it: the driver answers that this lane is already gone.
    vi.spyOn(client.registry, 'onExit').mockImplementation((lane, listener) => {
      if (missing && lane === agent.lane) {
        missing = false
        throw new LaneNotFoundError(lane)
      }
      return onExit(lane, listener)
    })

    process.kill(agent.pid, 'SIGKILL')
    await until(
      async () =>
        (await client.events({ types: ['warning'] })).some((event) =>
          String(event.detail.message).includes('its view was opened again'),
        ),
      10_000,
    )
    expect(hosted.stopped).toEqual([])
    expect(client.runs().map((run) => run.run)).toEqual([agent.lane])

    // The exit is handled, not merely swallowed: the view is followed again and can be put back.
    const pid = client.lane(agent.lane)?.pid as number
    process.kill(pid, 'SIGKILL')
    await until(() => {
      const lane = client.lane(agent.lane)
      return lane?.alive === true && lane.pid !== pid
    }, 10_000)
    expect(hosted.stopped).toEqual([])
  })

  it('stops opening a view that keeps ending, and still ends no agent', async () => {
    const agent = await started('flapping')
    for (let round = 0; round < 3; round++) {
      const pid = client.lane(agent.lane)?.pid as number
      process.kill(pid, 'SIGKILL')
      await until(() => {
        const lane = client.lane(agent.lane)
        return lane?.alive === true && lane.pid !== pid
      }, 10_000)
    }
    const last = client.lane(agent.lane)?.pid as number
    process.kill(last, 'SIGKILL')
    await until(async () =>
      (await client.events({ types: ['warning'] })).some((event) =>
        String(event.detail.message).includes('so it was not opened again'),
      ),
    )
    expect(client.lane(agent.lane)?.alive).toBe(false)
    expect(hosted.stopped).toEqual([])
    expect(client.runs().map((run) => run.run)).toEqual([agent.lane])
  })

  it('ends the run when its harness no longer holds the agent', async () => {
    const agent = await started('finished')
    // The agent ended in its host first; its view ending after is the end of the run.
    hosted.holding?.delete(agent.lane)
    process.kill(agent.pid, 'SIGKILL')
    await until(async () => (await client.events({ types: ['run_exited'] })).length === 1)
    expect(client.runs()).toEqual([])
    expect(hosted.launched).toEqual([agent.lane])
  })

  it('ends nothing when its harness cannot say, and says why', async () => {
    const agent = await started('unasked')
    hosted.holding = null
    process.kill(agent.pid, 'SIGKILL')
    await until(async () =>
      (await client.events({ types: ['warning'] })).some((event) =>
        String(event.detail.message).includes('could not say whether the agent works on'),
      ),
    )
    expect(hosted.stopped).toEqual([])
    expect(client.runs().map((run) => run.run)).toEqual([agent.lane])
    expect(await client.events({ types: ['run_exited'] })).toEqual([])
  })

  it('ends the run of an agent stopped on purpose, and opens nothing again', async () => {
    const agent = await started('stopped')
    await client.stopAgent(agent.task)
    await until(() => !isRunning(agent.pid), 10_000)
    expect(hosted.stopped).toEqual([agent.lane])
    expect(hosted.launched).toEqual([agent.lane])
    expect(client.lane(agent.lane)?.alive ?? false).toBe(false)
  })
})
