import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WorkerSpec } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { EventLog } from '../src/events.ts'
import { Workbench } from '../src/workbench.ts'
import { WorkerSupervisor, type WorkerSupervisorOptions } from '../src/workers.ts'
import { FakeAdapter, logged, until, WORKTREE } from './workers-harness.ts'

// A line an extension has for an agent about a file it just wrote: said into
// the turn it wrote it in, and never what wakes one that has stopped.

const TASK = 'app/page'
type Says = NonNullable<WorkerSupervisorOptions['wroteSays']>

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const one of closing.splice(0).reverse()) await one()
})

async function agent(wroteSays: Says) {
  const log = await EventLog.open({ path: join(tmp('tade-wrote-'), 'events.jsonl') })
  const adapter = new FakeAdapter()
  const supervisor = new WorkerSupervisor({
    home: tmp('tade-wrote-home-'),
    adapter,
    log,
    approvals: { mode: 'bypass' },
    wroteSays,
  })
  closing.push(async () => {
    await supervisor.detach()
    await log.close()
  })
  await supervisor.start({ run: 'r1', task: TASK, cwd: WORKTREE, prompt: 'draw it' })
  adapter.emit('r1', { type: 'turn_started' })
  await until(() => supervisor.turnOf('r1') === 'running')
  let calls = 0
  const writes = (path: string, ok = true) => {
    const callId = `c${++calls}`
    const input = { path }
    adapter.emit('r1', { type: 'tool_call', callId, tool: 'write', input, writes: [path] })
    adapter.emit('r1', { type: 'tool_result', callId, ok, summary: '' })
  }
  return { log, adapter, supervisor, writes }
}

describe('what is said of a file an agent wrote', () => {
  it('is said into its turn, with what it had written before, and not of a write that failed', async () => {
    const asked: Parameters<Says>[0][] = []
    const one = await agent(async (about) => {
      asked.push(about)
      return about.paths[0] === 'b.html' ? 'look it over' : null
    })
    one.writes('no.html', false)
    one.writes('a.ts')
    one.writes('b.html')
    await until(() => one.adapter.steered.length === 1)
    expect(one.adapter.steered[0]?.message).toBe('look it over')
    expect(asked.map(({ paths, before }) => [paths, before])).toEqual([
      [['a.ts'], []],
      [['b.html'], ['a.ts']],
    ])
    expect(asked[0]).toMatchObject({ task: TASK, cwd: WORKTREE })
  })

  it('wakes nobody whose turn ended meanwhile, and what broke is written down', async () => {
    let answer: (words: string) => void = () => {}
    const waits = new Promise<string>((done) => {
      answer = done
    })
    const one = await agent((about) =>
      about.paths[0] === 'bad.html' ? Promise.reject(new Error('it broke')) : waits,
    )
    one.writes('bad.html')
    await until(async () => (await logged(one.log, 'warning')).length === 1)
    one.writes('a.html')
    one.adapter.emit('r1', { type: 'turn_done', status: 'ok' })
    one.adapter.emit('r1', { type: 'idle' })
    await until(() => one.supervisor.turnOf('r1') === 'idle')
    answer('too late')
    await one.supervisor.detach()
    expect(one.adapter.steered).toEqual([])
  })
  it('is asked of the extensions with the project, the task and where it works', async () => {
    const repo = mkrepo()
    const home = tmp('tade-wrote-bench-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  harbor:\n    root: ${repo.root}\n`)
    class Lane extends FakeAdapter {
      run = ''
      override launchSpec(spec: WorkerSpec) {
        this.run = spec.run
        return { command: process.execPath, args: ['-e', 'setInterval(() => {}, 60_000)'], env: {} }
      }
    }
    const adapter = new Lane()
    const asked: object[] = []
    const client = await Workbench.open({
      home,
      harnessHome: tmp('tade-wrote-own-'),
      harnesses: { durable: () => adapter },
      extensions: {
        extras: () => undefined,
        call: async () => '',
        caution: async () => ({ caution: null, problems: [] }),
        wroteSays: (about) => {
          asked.push(about)
          return 'look it over'
        },
      },
    })
    closing.push(() => client.close())
    const task = await client.createTask({ project: 'harbor', slug: 'page', intent: 'draw it' })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: 'draw it' })
    closing.push(() => client.stopAgent(task.id).catch(() => {}))
    const { run } = adapter
    const call = { callId: 'c1', tool: 'write', input: {}, writes: ['a.html'] }
    adapter.emit(run, { type: 'turn_started' })
    adapter.emit(run, { type: 'tool_call', ...call })
    adapter.emit(run, { type: 'tool_result', callId: 'c1', ok: true, summary: '' })
    await until(() => adapter.steered.length === 1)
    expect(adapter.steered[0]?.message).toBe('look it over')
    expect(asked).toEqual([
      {
        project: 'harbor',
        task: task.id,
        cwd: task.worktree,
        boxed: false,
        paths: ['a.html'],
        before: [],
      },
    ])
  })
})
