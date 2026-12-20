import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spendFrom } from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import type { BoxedAgents, BoxedStart } from '../src/boxed.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'
import { WorkerSupervisor } from '../src/workers.ts'
import { FakeAdapter, logged, until, WORKTREE } from './workers-harness.ts'

// A route's fallback model, handed to a harness only where it declares it moves on a
// content-policy refusal, and the warning written when it fires — naming both models and the task.

/** A fake whose lane has something alive in it, and that keeps what each start was handed. */
class CaptureAdapter extends FakeAdapter {
  readonly specs: WorkerSpec[] = []
  override launchSpec(spec: WorkerSpec) {
    this.specs.push(spec)
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }
}

/** The same fake declaring it moves to the fallback from the next turn, as pi-durable does. */
function withFallback<T extends FakeAdapter>(adapter: T): T {
  return Object.assign(adapter, {
    capabilities: { ...adapter.capabilities, refusalFallback: 'idle' as const },
  })
}

describe('the warning a fallback writes', () => {
  let close: (() => Promise<void>) | null = null
  afterEach(async () => {
    await close?.()
    close = null
  })

  const supervised = async (adapter: FakeAdapter) => {
    const log = await EventLog.open({ path: join(tmp('tade-refusal-workers-'), 'events.jsonl') })
    const supervisor = new WorkerSupervisor({
      home: tmp('tade-refusal-workers-home-'),
      adapter,
      log,
      approvals: { mode: 'bypass' },
    })
    await supervisor.start({
      run: 'r1',
      task: 'app/refunds',
      cwd: WORKTREE,
      prompt: 'fix the refund flow',
    })
    close = () => log.close()
    return { log, adapter }
  }

  it('names both models and the task, so the move is never silent', async () => {
    const { log, adapter } = await supervised(withFallback(new FakeAdapter()))
    adapter.emit('r1', { type: 'refusal_fallback', from: 'faux/opus', to: 'faux/haiku' })
    await until(async () => (await logged(log, 'warning')).length > 0)
    const warning = (await logged(log, 'warning'))[0]
    expect(warning?.task).toBe('app/refunds')
    expect(warning?.detail.message).toContain('faux/opus')
    expect(warning?.detail.message).toContain('faux/haiku')
    expect(warning?.detail.message).toContain('app/refunds')
    expect(warning?.detail.message).toMatch(/content policy/)
  })

  it('files the turns after the move under the fallback, never under the model that refused', async () => {
    const { log, adapter } = await supervised(withFallback(new FakeAdapter()))
    // Each turn's usage says the model it actually ran on, as the store does.
    const turn = (model: string) => {
      adapter.emit('r1', { type: 'turn_started' })
      adapter.emit('r1', {
        type: 'usage',
        model,
        input: 10,
        output: 5,
        cacheRead: 0,
        cacheWrite: 0,
        tokens: 15,
        usd: 0,
      })
      adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    }
    turn('faux/opus')
    adapter.emit('r1', { type: 'refusal_fallback', from: 'faux/opus', to: 'faux/haiku' })
    turn('faux/haiku')
    await until(async () => (await logged(log, 'usage')).length === 2)
    const spent = spendFrom(await logged(log, 'usage'))
    // The refused turn stays on the model that refused; the next is the fallback's own row.
    expect(spent.byModel['opus']?.tokens).toBe(15)
    expect(spent.byModel['haiku']?.tokens).toBe(15)
    expect(spent.total.tokens).toBe(30)
  })

  it('is not written by a harness that declares no fallback: declared, never sniffed', async () => {
    const { log, adapter } = await supervised(new FakeAdapter())
    adapter.emit('r1', { type: 'refusal_fallback', from: 'faux/opus', to: 'faux/haiku' })
    // Nothing to wait for: a short while is enough for a signal that was never heard.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(await logged(log, 'warning')).toEqual([])
  })
})

describe('the fallback a start is handed', () => {
  const opened: Workbench[] = []
  afterEach(async () => {
    for (const one of opened.splice(0)) {
      for (const task of ['app/fix']) await one.stopAgent(task).catch(() => {})
      await one.close()
    }
  })

  const open = async (make: () => CaptureAdapter) => {
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-refusal-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'workers:',
        '  routes:',
        '    default:',
        '      harness: durable',
        '      model: faux/opus',
        '      fallback: faux/haiku',
        'projects:',
        '  app:',
        '    root: ROOT',
        '',
      ]
        .join('\n')
        .replaceAll('ROOT', repo.root),
    )
    const adapter = make()
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-refusal-own-'),
      harnesses: { durable: () => adapter },
    })
    opened.push(client)
    return { client, adapter }
  }

  const start = async (client: Workbench) => {
    const task = await client.createTask({ project: 'app', slug: 'fix', intent: 'fix it' })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'fix it' })
  }

  it('hands the route’s fallback to a harness that declares it moves on a refusal', async () => {
    const { client, adapter } = await open(() => withFallback(new CaptureAdapter()))
    await start(client)
    const spec = adapter.specs[0]
    // Spelled as the route spells its model, and left whole, as a model is.
    expect(spec?.model).toEqual({ id: 'faux/opus' })
    expect(spec?.fallback).toEqual({ id: 'faux/haiku' })
  })

  it('hands nothing to a harness that declares none: a wish nothing reads is not handed over', async () => {
    const { client, adapter } = await open(() => new CaptureAdapter())
    await start(client)
    expect(adapter.specs[0]?.model).toEqual({ id: 'faux/opus' })
    expect(adapter.specs[0]?.fallback).toBeUndefined()
  })
})

describe('the fallback a boxed start is handed', () => {
  const opened: Array<{ client: Workbench; journal: EventLog }> = []
  afterEach(async () => {
    for (const { client, journal } of opened.splice(0)) {
      for (const task of ['app/fix']) await client.stopAgent(task).catch(() => {})
      await client.close()
      await journal.close()
    }
  })

  /** A server's workbench: the boxes scripted, keeping every start and reopen handed. */
  const open = async (make: () => CaptureAdapter) => {
    const repo = mkrepo()
    repo.commit('first')
    const home = tmp('tade-refusal-boxed-')
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'workers:',
        '  routes:',
        '    default:',
        '      harness: durable',
        '      model: faux/opus',
        '      fallback: faux/haiku',
        'projects:',
        '  app:',
        '    root: ROOT',
        '',
      ]
        .join('\n')
        .replaceAll('ROOT', repo.root),
    )
    const adapter = make()
    const started: BoxedStart[] = []
    const reopened: Array<{ task: string; model?: string; fallback?: string }> = []
    const agents: BoxedAgents = {
      start: async (agent) => {
        started.push(agent)
        return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
      },
      stop: async () => true,
      reopen: async (agent) => {
        reopened.push(agent)
        return { node: 'n', box: 'b', lane: `${agent.task}/agent` }
      },
    }
    const journal = await EventLog.open({ path: join(home, 'events.jsonl') })
    const client = await Workbench.open({
      home,
      version: '9.9.9',
      harnessHome: tmp('tade-refusal-own-'),
      harnesses: { durable: () => adapter },
      held: { journal, agents },
    })
    opened.push({ client, journal })
    const task = await client.createTask({
      project: 'app',
      slug: 'fix',
      intent: 'fix it',
      workspace: 'checkout',
    })
    return { client, adapter, started, reopened, task, repo }
  }

  it('hands the route’s fallback to the boxes with the model, where the harness declares it', async () => {
    const { client, started, task, repo } = await open(() => withFallback(new CaptureAdapter()))
    await client.startAgent({ task: task.id, cwd: repo.root, prompt: 'fix it', pastLimit: true })
    // Spelled as the route spells it, as the model beside it is.
    expect(started[0]?.model).toBe('faux/opus')
    expect(started[0]?.fallback).toBe('faux/haiku')
  })

  it('hands a boxed agent coming back the same fallback a lane coming back is handed', async () => {
    const { client, reopened, task, repo } = await open(() => withFallback(new CaptureAdapter()))
    await client.reopenAgent({ task: task.id, cwd: repo.root })
    expect(reopened[0]?.fallback).toBe('faux/haiku')
  })

  it('hands a box nothing where the harness declares no fallback: a wish nothing reads', async () => {
    const { client, started, task, repo } = await open(() => new CaptureAdapter())
    await client.startAgent({ task: task.id, cwd: repo.root, prompt: 'fix it', pastLimit: true })
    expect(started[0]?.model).toBe('faux/opus')
    expect(started[0]?.fallback).toBeUndefined()
  })
})
