import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deriveState, livenessOf } from '@tade/core'
import { isRunning, until } from '@tade/drivers-core/conformance'
import type { WorkerHandle } from '@tade/harnesses-core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { livenessFrom, livenessTableFrom, runSignal } from '../src/lane-liveness.ts'
import { Workbench } from '../src/workbench.ts'
import type { PendingApproval } from '../src/workers.ts'

// Supervised runs have to reach `tade status`, or a task waiting on an
// approval would sit there looking idle.

const handle = (over: Partial<WorkerHandle> = {}): WorkerHandle => ({
  run: 'r1',
  task: 'app/refunds',
  sessionId: 's1',
  startedAt: 1_000,
  lane: null,
  ...over,
})

const approval = (over: Partial<PendingApproval> = {}): PendingApproval => ({
  run: 'r1',
  task: 'app/refunds',
  requestId: 'q1',
  tool: 'bash',
  summary: 'bash: git push --force origin main',
  tier: 'hard',
  rule: 'force-push',
  reason: 'force push',
  at: 2_000,
  ...over,
})

describe('runSignal', () => {
  it('reports a live run with nothing waiting', () => {
    expect(runSignal(handle(), [])).toMatchObject({
      source: 'run',
      sessionId: 'r1',
      alive: true,
      pendingPermissions: [],
    })
  })

  it('carries why its last turn failed, from whoever knows it', async () => {
    const probe = livenessFrom({
      lanes: () => [],
      runs: () => [handle()],
      pendingApprovals: () => [],
      turnWhyOf: (task) => (task === 'app/refunds' ? 'turn failed: 429' : undefined),
    } as Parameters<typeof livenessFrom>[0])
    expect(await probe.lanes('app/refunds')).toMatchObject([{ turnWhy: 'turn failed: 429' }])
  })

  it('carries waiting approvals so the task reads as blocked', () => {
    const signal = runSignal(handle(), [approval()])
    expect(signal.pendingPermissions).toEqual(['bash: git push --force origin main'])

    const derived = deriveState({
      now: 3_000,
      parked: false,
      git: null,
      agents: [signal],
      tests: 'unknown',
    })
    // A missing worktree is a harder failure than blocked, so check the signal
    // directly against a task that has one.
    expect(derived.state).toBe('failed')

    const withWorktree = deriveState({
      now: 3_000,
      parked: false,
      git: {
        branch: 'tade/refunds',
        head: 'a'.repeat(40),
        headSubject: 'wip',
        headTime: 1_000,
        dirty: [],
        xy: {},
        ahead: 0,
        behind: 0,
        baseRef: 'main',
        mergedIntoBase: false,
        upstreamGone: false,
        pr: null,
      },
      agents: [signal],
      tests: 'unknown',
    })
    expect(withWorktree).toMatchObject({
      state: 'blocked',
      reason: 'wants approval: bash: git push --force origin main',
    })
  })

  it('ignores approvals belonging to another run', () => {
    expect(runSignal(handle({ run: 'r2' }), [approval()]).pendingPermissions).toEqual([])
  })

  it('carries what is up in its lane, so a turn still running reads as wanting you', () => {
    const asks = 'Where should I read the key from?'
    const signal = runSignal(handle(), [], 'running', { asks, form: true, kind: 'question' })
    // Its own reason, not an approval Tade holds.
    expect(signal.pendingPermissions).toEqual([])
    expect(signal.upInLane).toEqual({ kind: 'question', says: asks })
    const up = { asks: 'Bash: rm -rf build', form: false, kind: 'permission' } as const
    const yesNo = runSignal(handle(), [], 'running', up)
    expect(yesNo.upInLane).toEqual({ kind: 'permission', says: 'Bash: rm -rf build' })
    const bundle = (agent: typeof signal) => ({
      now: 3_000,
      parked: false,
      shared: true,
      // A checkout git could not look at, which since 21239de1 is not one that is missing.
      git: null,
      unread: 'timed out',
      agents: [agent],
      tests: 'unknown' as const,
    })
    expect(deriveState(bundle(signal))).toMatchObject({
      state: 'blocked',
      reason: 'asks you: Where should I read the key from?',
    })
    expect(deriveState(bundle(yesNo))).toMatchObject({
      state: 'blocked',
      reason: 'wants permission: Bash: rm -rf build',
    })
  })
})

describe('livenessFrom', () => {
  let repo: ReturnType<typeof mkrepo>
  let client: Workbench
  let home: string

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-liveness-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home })
  })

  afterEach(async () => {
    // Stopped, not let go of: a window that closes hands its agents to their agent host.
    await client.stopEverything().catch(() => {})
  })

  it('has nothing running, and supervises nothing, when an agent could not be written down', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refused', intent: 'fix it' })
    // Nothing can be renamed over a folder: the save fails with the home still writable.
    rmSync(join(home, 'lanes.json'))
    mkdirSync(join(home, 'lanes.json', 'in-the-way'), { recursive: true })
    const start = client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    await expect(start).rejects.toThrow(/lanes\.json/)

    const [opened] = await client.events({ types: ['lane_opened'], task: task.id })
    await until(() => !isRunning(opened?.detail.pid as number), { timeout: 10_000 })
    expect(client.runs()).toEqual([])
    expect(await livenessFrom(client).lanes(task.id)).toEqual([])
    const told = await client.events({ types: ['run_exited'], task: task.id })
    expect(told.map((event) => event.detail.stopped)).toEqual([true])

    // And it starts once the file can be written again.
    rmSync(join(home, 'lanes.json'), { recursive: true })
    const lane = await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    expect(lane.alive).toBe(true)
  })

  it('reports an agent under its own task and nothing under others', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix refunds' })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })

    const probe = livenessFrom(client)
    // Both the lane and the supervised run describe the same agent, which is
    // one agent: status sees it working, however it is being watched.
    const signals = await probe.lanes('app/refunds')
    expect(signals.length).toBeGreaterThan(0)
    expect(signals.every((s) => s.alive)).toBe(true)
    expect(await probe.lanes('app/other')).toEqual([])
  })

  it('says whether the agent is working from what the agent said, not from its lane', async () => {
    const lane = { id: 'app/refunds/agent', task: 'app/refunds', kind: 'agent', alive: true }
    const work = {
      lanes: () => [
        {
          ...lane,
          spec: { id: lane.id, cwd: '/src/app', command: 'pi', args: [] },
          pid: 1,
          title: null,
          startedAt: 1,
          exitCode: null,
          lastOutputAt: 2,
        },
      ],
      runs: () => [{ run: lane.id, task: lane.task, sessionId: null, startedAt: 1, lane: lane.id }],
      pendingApprovals: () => [],
      turnOf: (run: string) => (run === lane.id ? ('idle' as const) : ('unknown' as const)),
    }
    const signals = await livenessFrom(work as never).lanes('app/refunds')
    // Its screen changing says nothing: an agent waiting on you is idle.
    expect(signals.map((signal) => signal.turn)).toEqual(['idle', 'idle'])
  })

  it('carries what an agent left running past its turn onto its signal, where it is alive', async () => {
    const record = (alive: boolean) => ({
      id: 'app/refunds/agent',
      task: 'app/refunds',
      kind: 'agent',
      alive,
      spec: { id: 'app/refunds/agent', cwd: '/src/app', command: 'claude', args: [] },
      pid: 1,
      title: null,
      startedAt: 1,
      exitCode: null,
      lastOutputAt: 2,
    })
    const left = [{ kind: 'command' as const, id: 'bmpdy2jeu', until: null }]
    const work = (alive: boolean) => ({
      lanes: () => [record(alive)],
      runs: () => [],
      pendingApprovals: () => [],
      turnOf: () => 'idle' as const,
      backgroundOf: (run: string) => (run === 'app/refunds/agent' ? left : undefined),
    })
    const [live] = await livenessFrom(work(true) as never).lanes('app/refunds')
    expect(live?.background).toEqual(left)
    // Nothing of a dead one's survives it.
    const [dead] = await livenessFrom(work(false) as never).lanes('app/refunds')
    expect(dead?.background).toBeUndefined()
    // And where the work cannot say, the signal says nothing either.
    const [unsaid] = await livenessFrom({ ...work(true), backgroundOf: undefined } as never).lanes(
      'app/refunds',
    )
    expect(unsaid).not.toHaveProperty('background')
  })

  it('says an agent stopped on purpose was, until it is started again', async () => {
    const task = await client.createTask({ project: 'app', slug: 'refunds', intent: 'fix refunds' })
    const start = () => client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    const dead = async () => (await livenessFrom(client).lanes(task.id)).filter((s) => !s.alive)
    await start()
    expect(client.stopped().has(task.id)).toBe(false)
    await client.stopAgent(task.id)
    await until(() => client.stopped().has(task.id))
    expect((await dead()).map((s) => s.stopped)).toEqual([true])
    await start()
    await until(() => !client.stopped().has(task.id))
    expect(await dead()).toEqual([])
  })

  it('returns nothing rather than failing when the workbench goes away', async () => {
    const probe = livenessFrom(client)
    await client.close()
    expect(await probe.lanes('app/refunds')).toEqual([])
  })
})

describe('livenessTableFrom', () => {
  // What crosses into the process status is collected in: every answer the
  // window's probe would have given, written down once, for every task that
  // has a lane or a run.
  const record = (id: string, task: string, kind: string, alive = true) => ({
    id,
    task,
    kind,
    alive,
    spec: { id, cwd: '/src/app', command: 'pi', args: [] },
    pid: 1,
    title: null,
    startedAt: 1,
    exitCode: null,
    lastOutputAt: 2,
  })
  const work = {
    lanes: (task?: string) =>
      [
        record('app/refunds/agent', 'app/refunds', 'agent'),
        record('app/refunds/shell', 'app/refunds', 'shell'),
        record('app/old/agent', 'app/old', 'agent', false),
      ].filter((lane) => task === undefined || lane.task === task),
    runs: () => [handle({ run: 'r1', task: 'app/queued' })],
    pendingApprovals: (task?: string) =>
      [approval({ task: 'app/queued' })].filter((one) => task === undefined || one.task === task),
    turnOf: () => 'running' as const,
  }

  it('answers every task exactly as the probe would, and a task it does not name with nothing', async () => {
    const table = await livenessTableFrom(work as never)
    expect(Object.keys(table).sort()).toEqual(['app/old', 'app/queued', 'app/refunds'])
    const probe = livenessFrom(work as never)
    // Through a pipe and back, which is the trip it is made for.
    const read = livenessOf(JSON.parse(JSON.stringify(table)))
    for (const task of ['app/old', 'app/queued', 'app/refunds', 'app/nobody']) {
      expect(await read.lanes(task)).toEqual(await probe.lanes(task))
      expect(await read.records?.(task)).toEqual(await probe.records?.(task))
    }
    expect((await read.lanes('app/queued'))[0]?.pendingPermissions).toEqual([
      'bash: git push --force origin main',
    ])
  })

  it('carries what each agent wrote, a stopped one with no lane included', async () => {
    const wrote = new Map([
      ['app/refunds', [{ path: 'src/refund.ts', at: 5 }]],
      ['app/stopped', [{ path: 'src/left.ts', at: 4 }]],
    ])
    const table = await livenessTableFrom({ ...work, workers: { wrote: () => wrote } } as never)
    expect(Object.keys(table).sort()).toEqual([
      'app/old',
      'app/queued',
      'app/refunds',
      'app/stopped',
    ])
    const read = livenessOf(JSON.parse(JSON.stringify(table)))
    expect(await read.wrote?.('app/refunds')).toEqual([{ path: 'src/refund.ts', at: 5 }])
    expect(await read.wrote?.('app/stopped')).toEqual([{ path: 'src/left.ts', at: 4 }])
    expect(await read.wrote?.('app/queued')).toEqual([])
    expect(table['app/queued']).not.toHaveProperty('wrote')
  })

  it('carries why a task’s model calls are refused, one with no lane included, and a reader that threw as a failed look', async () => {
    const why = 'model calls refused: the anthropic route has no key on this node'
    const refusals = async () => new Map([['app/held', why]])
    const table = await livenessTableFrom({ ...work, refusals } as never)
    expect(table['app/held']).toEqual({ lanes: [], records: [], refused: why })
    expect(table['app/refunds']).not.toHaveProperty('refused')
    const read = livenessOf(JSON.parse(JSON.stringify(table)))
    expect(await read.refused?.('app/held')).toBe(why)
    expect(await read.refused?.('app/refunds')).toBeNull()
    expect(await livenessFrom({ ...work, refusals } as never).refused?.('app/held')).toBe(why)
    const broken = async () => {
      throw new Error('closed')
    }
    // A journal that could not be read is a failed look, never "nothing refused".
    await expect(
      livenessFrom({ ...work, refusals: broken } as never).refused?.('app/held'),
    ).rejects.toThrow('closed')
  })

  it('carries why a task is stuck, and lists it even with no lane', async () => {
    const why = 'Tade stopped its model calls: this task has made 400 model calls'
    const stucks = () => new Map([['app/stuck', why]])
    const probe = livenessFrom({ ...work, stucks } as never)
    expect(await probe.stuck?.('app/stuck')).toBe(why)
    expect(await probe.stuck?.('app/refunds')).toBeNull()

    // No lane or run names app/stuck: its stuck reason is what keeps it in the table.
    const table = await livenessTableFrom({ ...work, stucks } as never)
    expect(table['app/stuck']).toEqual({ lanes: [], records: [], stuck: why })
    expect(table['app/refunds']).not.toHaveProperty('stuck')
    const read = livenessOf(JSON.parse(JSON.stringify(table)))
    expect(await read.stuck?.('app/stuck')).toBe(why)
    expect(await read.stuck?.('app/refunds')).toBeNull()
  })

  it('is an empty table, never a throw, when the workbench cannot answer', async () => {
    const broken = {
      lanes: () => {
        throw new Error('closed')
      },
      runs: () => {
        throw new Error('closed')
      },
      pendingApprovals: () => [],
    }
    expect(await livenessTableFrom(broken as never)).toEqual({})
  })
})
