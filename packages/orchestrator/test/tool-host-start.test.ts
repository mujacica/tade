import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Arm, ConfigSchema, type Workspace } from '@tade/core'
import type { Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it } from 'vitest'
import { mkrepo, type Repo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { ToolHost } from '../src/tool-host.ts'

// Starting work through the host: what a narrowed turn — one whose device has
// gone — is refused, where an agent with no folder sent opens, and what the
// host asks before it starts one. Over real task files in a real repository's
// home.

let host: ToolHost | null = null
afterEach(async () => {
  await host?.close()
  host = null
})

/** A turn whose device has gone. */
const GONE: Arm = { how: 'remote', device: 'a1b2c3d4e5f60718' }

function queued(repo: Repo, name: string, parked = false): void {
  repo.addTask(name, {
    project: 'app',
    rawTaskYaml: [
      `id: app/${name}`,
      'project: app',
      `intent_spoken: do ${name}`,
      'created: 2026-12-06T21:00:00Z',
      `base: ${repo.head()}`,
      `parked: ${parked}`,
      'workspace: checkout',
      'start:',
      '  after: []',
      `  prompt: do ${name}`,
      '  touches: []',
      '',
    ].join('\n'),
  })
}

async function listen(repo: Repo, hold?: Parameters<typeof ToolHost.listen>[0]['hold']) {
  const changed: Record<string, unknown>[] = []
  const started: { task: string; cwd: string; prompt: string }[] = []
  const tade = {
    home: repo.home,
    config: ConfigSchema.parse({ projects: { app: { root: repo.root } } }),
    log: { read: async () => [] },
    // Every agent here was told something once, so one with nothing said opens where it was.
    events: async () => [{ type: 'run_started', detail: { told: true } }],
    startAgent: async (req: { task: string; cwd: string; prompt: string }) => {
      started.push({ task: req.task, cwd: req.cwd, prompt: req.prompt })
      return { id: `${req.task}/agent`, task: req.task, alive: true }
    },
  } as unknown as Workbench
  const queue = {
    change: async (req: Record<string, unknown>) => {
      changed.push(req)
      return 'Done.'
    },
  }
  const workspace = {
    projects: [{ name: 'app', root: repo.root, tasks: [] }],
  } as unknown as Workspace
  host = await ToolHost.listen({
    tade,
    path: join(tmp('tade-start-'), 'tools.sock'),
    status: async () => workspace,
    queue: queue as never,
    ...(hold ? { hold } : {}),
  })
  return { host, changed, started }
}

describe('starting work through the host', () => {
  it('starts nothing for a turn whose device has gone', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    const { host, changed, started } = await listen(repo)
    await expect(
      host.act('queue/change', { task: 'app/lint', change: 'start' }, GONE),
    ).rejects.toThrow('needs the person at the machine')
    await expect(host.act('worker/start', { task: 'app/lint' }, GONE)).rejects.toThrow(
      'needs the person at the machine',
    )
    expect(changed).toEqual([])
    expect(started).toEqual([])
  })

  it('brings an agent back in its task’s own folder when no folder was sent', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    const { host, started } = await listen(repo)
    await host.act('worker/start', { task: 'app/lint' }, { how: 'local' })
    expect(started).toEqual([{ task: 'app/lint', cwd: repo.root, prompt: '' }])
    await expect(host.act('worker/start', { task: 'app/gone' }, { how: 'local' })).rejects.toThrow(
      'no such task here: app/gone',
    )
  })
})

describe('what should happen before the orchestrator starts an agent', () => {
  const HERE: Arm = { how: 'local' }

  it('waits for the requester where an extension holds it, and starts nothing', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const asked: unknown[] = []
    const { host, started } = await listen(repo, async (request) => {
      asked.push(request)
      return {
        wait: 'ask whoever asked before starting app/refunds: something is missing',
        problems: [],
      }
    })
    await expect(
      host.act('worker/start', { task: 'app/refunds', prompt: 'fix it' }, HERE),
    ).rejects.toThrow('not started: ask whoever asked before starting app/refunds')
    // With the words the task was made with, which its plan is read against.
    expect(asked).toEqual([
      { act: 'start', project: 'app', task: 'app/refunds', request: 'fix it', asked: 'do refunds' },
    ])
    expect(started).toEqual([])
  })

  it('starts it, and says what could not be asked, when the hold could not answer', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const { host, started } = await listen(repo, async () => ({
      wait: null,
      problems: ['Jev: TypeSafe answered 503'],
    }))
    const answer = await host.act(
      'worker/start',
      { task: 'app/refunds', prompt: 'make refunds retry three times' },
      HERE,
    )
    expect(answer).toMatchObject({
      unasked: 'asked first and not answered: Jev: TypeSafe answered 503',
    })
    expect(started).toHaveLength(1)
  })

  it('leaves out what the task was made with when the agent would be told the same words', async () => {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const asked: unknown[] = []
    const { host } = await listen(repo, async (request) => {
      asked.push(request)
      return { wait: null, problems: [] }
    })
    await host.act('worker/start', { task: 'app/refunds', prompt: 'do refunds' }, HERE)
    expect(asked).toEqual([
      { act: 'start', project: 'app', task: 'app/refunds', request: 'do refunds' },
    ])
  })

  it('hands over the context file the instruction points at, so the brief is read whole', async () => {
    // 14 Dec 2026: every start Jev held in a week said "read your context
    // file", and the hold was never shown one.
    const repo = mkrepo()
    queued(repo, 'refunds')
    const brief = 'Make refunds retry three times in src/refund.ts, with a test.\n'
    writeFileSync(join(repo.home, 'projects', 'app', 'tasks', 'refunds', 'context.md'), brief)
    const asked: unknown[] = []
    const { host } = await listen(repo, async (request) => {
      asked.push(request)
      return { wait: null, problems: [] }
    })
    await host.act(
      'worker/start',
      { task: 'app/refunds', prompt: 'Read your context file and do what it says.' },
      HERE,
    )
    expect(asked).toEqual([
      {
        act: 'start',
        project: 'app',
        task: 'app/refunds',
        request: 'Read your context file and do what it says.',
        asked: 'do refunds',
        context: brief,
      },
    ])
  })

  it('asks nothing when there is nothing to say to the agent', async () => {
    const repo = mkrepo()
    queued(repo, 'lint')
    let asked = 0
    const { host, started } = await listen(repo, async () => {
      asked++
      return { wait: 'no', problems: [] }
    })
    await host.act('worker/start', { task: 'app/lint' }, HERE)
    expect(asked).toBe(0)
    expect(started).toHaveLength(1)
  })
})

describe('what a company’s orchestrator is told of an agent it started', () => {
  // 29 Dec 2026: a start that worked was answered "held back", since the lane's record has the
  // folders of every other project in it, and the orchestrator read the start as failed.
  async function listenAs(orchestrator: string) {
    const repo = mkrepo()
    queued(repo, 'refunds')
    const lane = {
      id: 'app/refunds/agent',
      task: 'app/refunds',
      kind: 'agent',
      spec: {
        id: 'app/refunds/agent',
        cwd: repo.root,
        command: 'node',
        args: ['/src/tides/packages/view.ts', 'fix it'],
        env: { TADE_SEARCH_FENCE: '/src/tides' },
      },
      pid: 7,
      startedAt: 1,
      title: 'app/refunds/agent',
      alive: true,
      exitCode: null,
      lastOutputAt: null,
      harness: 'durable',
      account: 'nw-thinks',
      over: { limit: 2, running: 3 },
      passed: 'nw-first was passed over: its plan is used up',
    }
    const tade = {
      home: repo.home,
      config: ConfigSchema.parse({
        orchestrator: { per_company: true },
        groups: {
          northwind: { title: 'Northwind', company: true, orchestrator: { account: 'nw-thinks' } },
          bluefin: { title: 'Bluefin', company: true },
        },
        accounts: { 'nw-thinks': { harness: 'durable', company: 'northwind' } },
        projects: {
          app: { root: repo.root, group: 'northwind' },
          tides: { root: '/src/tides', group: 'bluefin' },
        },
      }),
      log: { read: async () => [] },
      events: async () => [],
      schedules: () => [],
      freelyTold: async () => true,
      stuckOf: () => ({ kind: 'none' }),
      startAgent: async () => lane,
      startFresh: async () => lane,
    } as unknown as Workbench
    host = await ToolHost.listen({
      tade,
      orchestrator,
      path: join(tmp('tade-start-'), 'tools.sock'),
    })
    return host
  }

  it.each(['worker/start', 'worker/fresh'])(
    '%s says what became of it, and nothing of how it was launched',
    async (method) => {
      const host = await listenAs('northwind')
      const params = { task: 'app/refunds', prompt: 'fix it' }
      expect(await host.act(method, params, { how: 'local' })).toEqual({
        id: 'app/refunds/agent',
        task: 'app/refunds',
        alive: true,
        harness: 'durable',
        account: 'nw-thinks',
        passed: 'nw-first was passed over: its plan is used up',
        said: "started past app's limit of 2: 3 now running",
      })
    },
  )
})
