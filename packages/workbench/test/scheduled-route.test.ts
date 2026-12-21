import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { modelChosen, type Schedule } from '@tade/core'
import type { StartCredential, WorkerModel, WorkerSpec } from '@tade/harnesses-core'
import { expect, it } from 'vitest'
import { stringify } from 'yaml'
import { mkrepo } from '../../../test/fixtures/mkrepo.ts'
import { ScheduledRouteHold } from '../src/scheduled-route.ts'
import { readTaskFile } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter, until } from './workers-harness.ts'

class RouteAdapter extends FakeAdapter {
  override readonly capabilities = {
    ...superCapabilities(),
    spend: { usd: 'estimate', tokens: true, limits: 'while-working' } as const,
  }
  readonly checked: WorkerModel[] = []
  hasKey = true
  unknownQuota = false
  planReads = 0

  launchModel(model: WorkerModel | undefined): WorkerModel | undefined {
    if (!model || model.provider) return model
    const { provider, model: id } = modelChosen(model.id)
    return provider && id ? { provider, id } : undefined
  }

  startCredential(model: WorkerModel): Promise<StartCredential> {
    this.checked.push(model)
    return Promise.resolve(
      model.provider === 'claude-code'
        ? { kind: 'account-plan' }
        : this.hasKey
          ? this.unknownQuota
            ? { kind: 'ready', unknownQuota: true }
            : { kind: 'ready' }
          : { kind: 'blocked', because: 'openrouter has no credential for the selected route' },
    )
  }

  override limits() {
    this.planReads++
    return this.plan
  }

  override launchSpec(spec: WorkerSpec) {
    // An inert local lane: no Pi, Claude, credential files, or provider requests.
    const code = this.launchModel(spec.model)?.id === 'vendor/small' ? 23 : 0
    return { command: '/bin/sh', args: ['-c', `exit ${code}`, spec.run], env: {} }
  }
}

const superCapabilities = () => new FakeAdapter().capabilities

it('starts scheduled small and medium API routes without reading the personal Claude plan, and rechecks the saved size on retry', async () => {
  const repo = mkrepo()
  const home = repo.home
  writeFileSync(
    join(home, 'config.yaml'),
    stringify({
      projects: { app: { root: repo.root, workspace: 'checkout' } },
      accounts: { personal: { harness: 'durable', kind: 'subscription' } },
      workers: {
        accounts: { durable: 'personal' },
        routes: { default: { harness: 'durable', model: 'claude-code/claude-opus-5-5' } },
        sizes: {
          small: { model: 'openrouter/vendor/small' },
          medium: { model: 'openrouter/vendor/medium' },
        },
      },
    }),
  )
  const own = new RouteAdapter()
  const personal = new RouteAdapter()
  const now = Date.now()
  personal.plan = { at: now, windows: [{ minutes: 7 * 24 * 60, used: 99, resetsAt: now + 60_000 }] }
  const client = await Workbench.open({
    home,
    harnesses: { durable: (opts) => (opts.account?.name === 'personal' ? personal : own) },
  })
  try {
    // Let the real PTY exit before the lane-open write returns, so the
    // supervisor has to pick up an exit the registry has already seen.
    const append = client.log.append.bind(client.log)
    client.log.append = async (input) => {
      const line = await append(input)
      if (line.type === 'lane_opened') {
        await until(() => client.lanes().some((lane) => lane.id === line.lane && !lane.alive))
      }
      return line
    }
    const schedule: Schedule = {
      id: 'daily',
      name: 'Daily',
      project: 'app',
      said: '',
      by: 'you',
      created: new Date(now).toISOString(),
      missed: 'skip',
      when: { every: '1d' },
      does: { kind: 'agent', decides: 'itself', prompt: 'Write a local report.', size: 'small' },
    }
    const make = async (does: Schedule['does']) => {
      await client.setSchedule({ ...schedule, does }, 'you')
      const { task } = await client.fireSchedule('daily', { run: true, due: now, missed: 0 }, now)
      expect(task).toBeTruthy()
      return task as string
    }
    const start = (task: string) => client.startQueued({ task, worktree: repo.root, why: 'ready' })
    const small = await make(schedule.does)
    const medium = await make({
      ...schedule.does,
      kind: 'agent',
      prompt: 'Report.',
      size: 'medium',
    })
    const inherited = await make({ kind: 'agent', decides: 'itself', prompt: 'Report.' })
    expect(await readTaskFile(home, small)).toMatchObject({ size: 'small', by: 'schedule:daily' })
    expect(await readTaskFile(home, medium)).toMatchObject({ size: 'medium', by: 'schedule:daily' })
    expect((await readTaskFile(home, inherited))?.size).toBeUndefined()
    await start(small)
    await start(medium)
    expect(personal.checked).toEqual([
      { id: 'vendor/small', provider: 'openrouter' },
      { id: 'vendor/medium', provider: 'openrouter' },
    ])
    expect(personal.planReads + own.planReads).toBe(0)
    expect(await client.events({ types: ['queue_started'] })).toHaveLength(2)
    expect(client.runs()).toEqual([])
    await until(async () => (await client.events({ types: ['run_exited'] })).length === 2)
    expect(await client.events({ types: ['run_exited'] })).toMatchObject([
      { task: small, detail: { code: 23 } },
      { task: medium, detail: { code: 0 } },
    ])

    await expect(start(inherited)).rejects.toThrow(/@personal has used 99% of its 7d window/)
    expect(personal.planReads).toBe(1)
    expect(own.planReads).toBe(0)
    expect(await client.events({ task: inherited, types: ['run_started'] })).toEqual([])
    await client.holdQueued(inherited, 'Claude plan is tight', { start: 'failed' })
    await client.changeQueued({ task: inherited, change: 'start', size: 'medium', by: 'you' })
    personal.hasKey = false
    await expect(start(inherited)).rejects.toThrow(ScheduledRouteHold)
    await expect(start(inherited)).rejects.toThrow(/openrouter has no credential/)
    expect(personal.planReads).toBe(1)
    expect(await client.events({ task: inherited, types: ['run_started'] })).toEqual([])
    expect(await readTaskFile(home, inherited)).toMatchObject({ size: 'medium' })
    personal.hasKey = true
    personal.unknownQuota = true
    await start(inherited)
    expect(
      (await client.events({ task: inherited, types: ['queue_started'] }))[0]?.detail.why,
    ).toContain('openrouter/vendor/medium: quota is unknown')
    expect(personal.planReads).toBe(1)
  } finally {
    await client.close()
  }
})

it('refuses an intake launch whose model changed on the same provider since its payment was checked', async () => {
  const repo = mkrepo()
  const adapter = new RouteAdapter()
  writeFileSync(
    join(repo.home, 'config.yaml'),
    stringify({
      projects: { app: { root: repo.root, workspace: 'checkout' } },
      workers: { sizes: { medium: 'openrouter/vendor/medium' } },
    }),
  )
  const client = await Workbench.open({
    home: repo.home,
    harnesses: { durable: () => adapter },
  })
  try {
    const { id: task, worktree } = await client.createTask({
      project: 'app',
      root: repo.root,
      workspace: 'checkout',
      slug: 'request',
      by: 'intake:linear',
      intent: 'Inspect the work',
      start: {
        after: [],
        touches: [],
        prompt: 'Inspect the work',
        model: { id: 'openrouter/vendor/small' },
      },
    })
    const verified = await client.queuedCredential(task, worktree)
    expect(verified?.selected).toEqual({ provider: 'openrouter', id: 'vendor/small' })
    if (!verified) throw new Error('fixture failed to verify the original credential')
    await client.changeQueued({
      task,
      change: 'start',
      size: 'medium',
      by: 'you',
    })
    await expect(
      client.startQueued({ task, worktree, why: 'intake ready', verified }),
    ).rejects.toThrow('the launch route changed after its credential was checked')
    expect(adapter.checked).toEqual([{ provider: 'openrouter', id: 'vendor/small' }])
    expect(await client.events({ task, types: ['run_started', 'queue_started'] })).toEqual([])
    expect(client.lanes()).toEqual([])
  } finally {
    await client.close()
  }
})
