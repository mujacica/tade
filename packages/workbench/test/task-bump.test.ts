import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { ConfigSchema } from '@tade/core'
import { type Retune, type WorkerAdapter, WorkerRefusedError } from '@tade/harnesses-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse, stringify } from 'yaml'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { BUMP_EVENTS, TaskBumps } from '../src/task-bump.ts'
import { taskFilePath } from '../src/tasks.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

const task = 'shop/refund'
const sessionId = 'durable-one'
const request = { task, action: 'bump', reason: 'scope now spans two packages' } as const
class IdleAdapter extends FakeAdapter {
  override readonly id = 'durable'
  override readonly capabilities = {
    ...new FakeAdapter().capabilities,
    spend: { usd: 'none', tokens: false, limits: 'while-working' } as const,
  }
  override launchSpec() {
    return { command: 'sleep', args: ['60'], env: {} }
  }
  retune = vi.fn(async (run: string, change: Retune) => ({
    type: 'retuned' as const,
    run,
    at: Date.now(),
    sessionId,
    operation: change.operation,
    model: `${change.provider}/${change.id}`,
    thinking: change.thinking,
  }))
}

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close()
})

async function setup(size = 'small') {
  const home = tmp('tade-bump-')
  const path = taskFilePath(home, task)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, stringify({ size, title: 'leave this alone' }))
  const file = async () => parse(await readFile(path, 'utf8'))
  const log = await EventLog.open({ path: join(home, 'events.jsonl') })
  const config = ConfigSchema.parse({})
  let model = 'faux/a'
  let thinking: string | null = 'low'
  let retuneOperation: string | undefined
  const move = vi.fn(async (change: Retune) => {
    model = `${change.provider}/${change.id}`
    thinking = change.thinking
    retuneOperation = change.operation
    return {
      type: 'retuned' as const,
      run: `${task}/agent`,
      at: Date.now(),
      sessionId,
      operation: change.operation,
      model,
      thinking,
    }
  })
  const live = vi.fn(() => ({
    start: 1,
    sessionId,
    model,
    thinking,
    ...(retuneOperation ? { retuneOperation } : {}),
    account: null,
    move,
  }))
  const stopReason = vi.fn<() => string | null>(() => null)
  const destination = vi.fn(async (_task, _live, _from, to) => ({
    provider: 'faux',
    id: to === 'small' ? 'a' : 'b',
    thinking: to === 'small' ? 'low' : 'high',
  }))
  const changes = new TaskBumps({
    home,
    log,
    config: () => config,
    live,
    ends: () => [],
    destination,
    stopReason,
  })
  const off = log.subscribe((event) => changes.wake(event), { types: BUMP_EVENTS })
  cleanup.push(async () => {
    off()
    await changes.close()
    await log.close()
  })
  return { changes, file, log, live, destination, move, stopReason }
}

describe('task size changes', () => {
  it('applies exactly one adjacent step and an undo, without refunding the bump', async () => {
    const { changes, file, destination, log, move } = await setup()
    const [first, duplicate] = await Promise.allSettled([
      changes.change(request),
      changes.change(request),
    ])
    expect(first).toMatchObject({
      status: 'fulfilled',
      value: { state: 'applied', size: 'medium' },
    })
    expect(duplicate).toMatchObject({
      status: 'rejected',
      reason: { message: 'this task has already used its one size bump' },
    })
    expect(destination).toHaveBeenCalledWith(task, expect.anything(), 'small', 'medium', undefined)
    expect(move).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        from: 'faux/a',
        sessionId,
        id: 'b',
        thinking: 'high',
        note: expect.stringContaining('You were moved to faux/b'),
      }),
    )
    expect(await file()).toMatchObject({
      size: 'medium',
      initial_size: 'small',
      title: 'leave this alone',
      bump: { state: 'applied' },
    })
    expect(
      await changes.change({ ...request, action: 'undo', reason: 'the scope is local again' }),
    ).toMatchObject({ state: 'undone', size: 'small' })
    expect(await file()).toMatchObject({
      size: 'small',
      initial_size: 'small',
      bump: { state: 'undone' },
    })
    await expect(changes.change(request)).rejects.toThrow('already used')
    expect(
      (await log.read({ task, types: ['task_bumped'] })).map((line) => line.detail),
    ).toMatchObject([
      {
        from: 'small',
        to: 'medium',
        detector: 'manual',
        from_model: 'faux/a',
        model: 'faux/b',
        undo: false,
      },
      { from: 'medium', to: 'small', from_model: 'faux/b', model: 'faux/a', undo: true },
    ])
  })

  async function running(medium?: string) {
    const repo = mkrepo()
    const home = repo.home
    await writeFile(
      join(home, 'config.yaml'),
      stringify({
        projects: { shop: { root: repo.root, workspace: 'checkout' } },
        workers: { sizes: { small: 'faux/a', ...(medium ? { medium } : {}) } },
      }),
    )
    const adapter = new IdleAdapter()
    const port: WorkerAdapter = adapter
    vi.spyOn(port, 'models').mockResolvedValue([
      { id: 'faux/a', provider: 'faux', name: 'A', subscription: true, contextWindow: 1000 },
      { id: 'faux/b', provider: 'faux', name: 'B', subscription: true, contextWindow: 1000 },
      { id: 'other/b', provider: 'other', name: 'B on another plan', subscription: true },
      { id: 'faux/key', provider: 'faux', name: 'Key', subscription: false },
    ])
    const bench = await Workbench.open({ home, harnesses: { durable: () => adapter } })
    cleanup.push(() => bench.stopEverything())
    const made = await bench.createTask({
      project: 'shop',
      slug: 'refund',
      intent: 'Verify refund costs',
      size: 'small',
    })
    const lane = await bench.startAgent({ task: made.id, cwd: made.worktree, prompt: '' })
    adapter.emit(lane.id, { type: 'started', sessionId, model: 'faux/a', thinking: 'low' })
    adapter.emit(lane.id, { type: 'idle' })
    const plan = (used: number) => {
      const at = Date.now()
      adapter.plan = { at, windows: [{ minutes: 300, used, resetsAt: at + 60_000 }] }
    }
    const unchanged = async (reason: string) => {
      expect(await bench.bumpTask(request)).toMatchObject({
        state: 'held',
        reason: expect.stringContaining(reason),
        size: 'small',
      })
      expect(parse(await readFile(taskFilePath(home, task), 'utf8'))).toMatchObject({
        size: 'small',
        bump_hold: { reason: expect.stringContaining(reason) },
      })
      expect(adapter.retune).not.toHaveBeenCalled()
      expect(await bench.log.read({ task, types: ['task_bumped'] })).toEqual([])
      expect(await bench.log.read({ task, types: ['task_bump_held'] })).toHaveLength(1)
    }
    return { bench, plan, unchanged }
  }

  it.each([
    [undefined, 'workers.sizes.medium.model'],
    ['faux/a', 'does not name a different model'],
    ['faux/absent', 'is not in the running account’s catalog'],
    ['faux/key', 'there is no enforced live task allowance'],
    ['other/b', 'provider’s plan headroom could not be verified'],
  ])(
    'holds a real task on an invalid destination (%s) without switching its agent',
    async (medium, reason) => {
      const { plan, unchanged } = await running(medium)
      plan(10)
      await unchanged(reason)
    },
  )

  it.each([
    [undefined, 'has not reported fresh plan headroom'],
    [99, 'at or near its limit'],
  ])('requires the destination’s plan headroom (used: %s)', async (used, reason) => {
    const { plan, unchanged } = await running('faux/b')
    if (used !== undefined) plan(used)
    await unchanged(reason)
  })

  it.each([
    {
      type: 'turn_done',
      detail: { status: 'error', reason: 'provider answered 503' },
      why: 'last turn was stopped or ended in a provider or harness error',
    },
    {
      type: 'tool_call',
      detail: { tool: 'tade_checks_run', problem: 'checks already running in its own tree' },
      why: 'infrastructure problem is not evidence for changing size',
    },
    { type: 'permission_denied', detail: {}, why: 'access refusal or infrastructure problem' },
    {
      type: 'message_delivered',
      detail: { said: 'Pause until I look.' },
      why: 'a stop instruction',
    },
    { type: 'question_asked', detail: { id: 'q1', by: 'agent' }, why: 'waiting for an answer' },
  ] as const)(
    'does not treat $type as a reason for a larger model',
    async ({ type, detail, why }) => {
      const { bench, plan, unchanged } = await running('faux/b')
      plan(10)
      await bench.log.append({ task, type, detail })
      await unchanged(why)
    },
  )

  it('leaves a refused move retryable, and an uncertain move pending for reconciliation', async () => {
    const { changes, file, move } = await setup()
    move.mockRejectedValueOnce(new WorkerRefusedError('the agent received new input'))
    expect(await changes.change(request)).toMatchObject({ state: 'held' })
    expect((await file()).bump).toBeUndefined()
    move.mockRejectedValueOnce(new Error('lost acknowledgement'))
    expect(await changes.change(request)).toMatchObject({ state: 'held' })
    expect(await file()).toMatchObject({ size: 'small', bump: { state: 'pending' } })
    expect(await changes.change(request)).toMatchObject({
      state: 'held',
      reason: expect.stringContaining('not acknowledged'),
    })
    expect(move).toHaveBeenCalledTimes(2)
  })

  it('reconciles a lost acknowledgement only against the operation committed in the same store', async () => {
    const { changes, file, move, log } = await setup()
    const host = move.getMockImplementation()!
    move.mockImplementationOnce(async (change) => {
      await host(change)
      throw new Error('acknowledgement disconnected')
    })
    expect(await changes.change(request)).toMatchObject({ state: 'held', size: 'small' })
    expect(await file()).toMatchObject({ size: 'small', bump: { state: 'pending' } })
    expect(await changes.change(request)).toMatchObject({ state: 'applied' })
    expect(await file()).toMatchObject({ size: 'medium', bump: { state: 'applied' } })
    expect(move).toHaveBeenCalledTimes(1)
    expect(await log.read({ task, types: ['task_bumped'] })).toHaveLength(1)
  })

  it('wakes on observed failures and applies at an idle boundary', async () => {
    const { file, log, move } = await setup()
    await log.append({ task, type: 'run_started', detail: { size: 'small' } })
    for (let n = 0; n < 3; n++) {
      await log.append({
        task,
        type: 'tool_call',
        detail: { caller: 'agent', tool: 'verify_cost', problem: 'expected USD, got EUR' },
      })
    }
    await vi.waitFor(async () => expect((await file()).size).toBe('medium'))
    expect(move).toHaveBeenCalledTimes(1)
  })

  it('will not pass a stop or skip a size', async () => {
    const blocked = await setup()
    blocked.stopReason.mockReturnValue('stop requested')
    expect(await blocked.changes.change(request)).toMatchObject({
      state: 'held',
      reason: 'stop requested',
    })
    expect(blocked.move).not.toHaveBeenCalled()
    const large = await setup('large')
    await expect(large.changes.change(request)).rejects.toThrow('large is the last task size')
    expect(large.destination).not.toHaveBeenCalled()
  })
})
