import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ConfigSchema, type Plan, taskDir } from '@tade/core'
import { readTaskFile, Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { ToolHost, type ToolHostOptions } from '../src/tool-host.ts'
import { call } from './host-harness.ts'

// An agent the orchestrator starts, against a workbench that only records.
//
// What is under test is what is settled before anything starts — the model it
// was asked to run on — and what goes with it: the files attached to what the
// orchestrator is answering, and nothing with a start that says nothing.

describe('starting an agent for the orchestrator', () => {
  let host: ToolHost | null = null
  const started: Array<Record<string, unknown>> = []
  let handedOff = 0
  const theirs = ['Start refunds now, even past the limit']
  // What the journal says of each task's agent: refunds was told something before.
  const heard: Record<string, Array<Record<string, unknown>>> = {
    'app/refunds': [{ type: 'run_started', detail: { told: true } }],
  }

  const tade = {
    async events(filter: { task: string }) {
      return heard[filter.task] ?? []
    },
    log: {
      async read() {
        return theirs.map((text) => ({ type: 'said', detail: { text } }))
      },
    },
    // Among what the task's own harness offers.
    async resolveModelFor(_task: string, said: string) {
      if (said === 'opus') return { provider: 'openrouter', id: 'anthropic/claude-opus-5' }
      throw new Error(`"${said}" could be gpt-4o, gpt-5: say which`)
    },
    async startAgent(request: Record<string, unknown>) {
      started.push(request)
      const over = request.pastLimit ? { over: { limit: 2, running: 3 } } : {}
      return { id: `${String(request.task)}/agent`, task: request.task, alive: true, ...over }
    },
  }

  async function listen(over: Partial<ToolHostOptions> = {}): Promise<string> {
    started.length = 0
    handedOff = 0
    const home = tmp('tade-tools-')
    const path = join(home, 'tools.sock')
    const dir = taskDir(home, 'app/new')
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      join(dir, 'task.yaml'),
      'project: app\nintent_spoken: fix it\ncreated: 2026-10-31\nsize: small\n',
    )
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}), ...tade, home } as unknown as Workbench,
      path,
      handOff: async (task) => {
        handedOff++
        return {
          note: `An attachment is at ~/.tade/projects/${task}/attachments/shot.png.`,
          images: [{ data: 'iVBORw0K', mimeType: 'image/png' }],
        }
      },
      ...over,
    })
    return path
  }

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('starts it on the model that was named', async () => {
    const path = await listen({ handOff: undefined })
    const answer = await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: 'fix the double charge',
      model: 'opus',
    })
    expect(answer.error).toBeUndefined()
    expect(started).toEqual([
      {
        task: 'app/refunds',
        cwd: '/src/app',
        prompt: 'fix the double charge',
        model: { provider: 'openrouter', id: 'anthropic/claude-opus-5' },
      },
    ])
  })

  it('saves the requested first-start size instead of passing a model override', async () => {
    const path = await listen({ handOff: undefined })
    const answer = await call(path, 'worker/start', {
      task: 'app/new',
      cwd: '/src/app',
      prompt: 'fix the double charge',
      size: 'large',
    })
    expect(answer.error).toBeUndefined()
    // A first start: what the person said before it goes under the brief (`host-recent.ts`).
    expect(started).toEqual([
      {
        task: 'app/new',
        cwd: '/src/app',
        prompt: expect.stringMatching(
          /^fix the double charge\n\n---\n.*The person: Start refunds now, even past the limit$/s,
        ),
      },
    ])
    expect((await readTaskFile(dirname(path), 'app/new'))?.size).toBe('large')
  })

  it('starts nothing when it cannot tell which model was meant, and says what to ask', async () => {
    const path = await listen()
    const answer = await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: 'fix the double charge',
      model: 'gpt',
    })
    expect(answer.error?.message).toMatch(/say which/)
    // Not on some other model, and not with the files either: nothing at all.
    expect(started).toEqual([])
    expect(handedOff).toBe(0)
  })

  it('hands what was attached to the agent, after what it is told', async () => {
    const path = await listen()
    await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: 'look at this',
    })
    expect(started[0]).toMatchObject({
      prompt:
        'look at this\n\nAn attachment is at ~/.tade/projects/app/refunds/attachments/shot.png.',
      images: [{ mimeType: 'image/png' }],
    })
  })

  it('says what the agent was not given of the pictures attached', async () => {
    const without = 'it was started without the pictures attached'
    const path = await listen({
      tade: {
        config: ConfigSchema.parse({}),
        ...tade,
        home: tmp('tade-tools-'),
        startAgent: async (request: Record<string, unknown>) => ({
          id: `${String(request.task)}/agent`,
          task: request.task,
          alive: true,
          pictures: without,
        }),
      } as unknown as Workbench,
    })
    const answer = await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: 'look at this',
    })
    expect(answer.result).toMatchObject({ pictures: without })
  })

  it('starts past max_parallel only on the person’s own words, and says by how much', async () => {
    const path = await listen({ handOff: undefined })
    const answer = await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: '',
      said: 'start refunds now',
    })
    expect(answer.error).toBeUndefined()
    expect(started[0]).toMatchObject({ pastLimit: true })
    expect(answer.result).toMatchObject({ said: "started past app's limit of 2: 3 now running" })
    // Words passed as theirs that they never said start nothing.
    const refused = await call(path, 'worker/start', {
      task: 'app/refunds',
      cwd: '/src/app',
      prompt: '',
      said: 'go past the limit',
    })
    expect(refused.error?.message).toMatch(/nothing the person has said lately/)
    expect(started).toHaveLength(1)
  })

  it('sends nothing with a start that says nothing, which only opens the agent', async () => {
    const path = await listen()
    await call(path, 'worker/start', { task: 'app/refunds', cwd: '/src/app', prompt: '' })
    expect(handedOff).toBe(0)
    expect(started).toEqual([{ task: 'app/refunds', cwd: '/src/app', prompt: '' }])
  })

  // 2026-11-22: started with no prompt, an agent never told anything sat idle
  // while the orchestrator went on as if it were working.
  it('starts nothing that says nothing to an agent never told anything, and says what to pass', async () => {
    const path = await listen()
    const answer = await call(path, 'worker/start', { task: 'app/new', cwd: '/src/app' })
    expect(answer.error?.message).toMatch(/never been told anything, so nothing was started/)
    expect(answer.error?.message).toMatch(/pass prompt/)
    expect(started).toEqual([])
  })
})

// On 2026-10-11 a design task was made three times over: steering it while it
// was queued answered "no agent running", so each time the person said more the
// orchestrator removed it and planned it again.
describe('steering work that has not started', () => {
  let host: ToolHost | null = null
  let client: Workbench | null = null

  afterEach(async () => {
    await host?.close()
    await client?.close().catch(() => {})
    host = null
    client = null
  })

  it('says what reaches queued work instead, and only of work whose agent never ran', async () => {
    const repo = mkrepo()
    const home = tmp('tade-steer-')
    writeFileSync(
      join(home, 'config.yaml'),
      `agents:\n  workspace: checkout\nprojects:\n  app:\n    root: ${repo.root}\n`,
    )
    // Its own sessions, so nothing of a real ~/.pi is read or written.
    const tade = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    client = tade
    const agent = (name: string) => ({ name, said: name, prompt: name, after: [], touches: [] })
    await tade.planTasks({ project: 'app', said: '', agents: [agent('design'), agent('ran')] })
    await tade.log.append({ type: 'run_started', task: 'app/ran', detail: {} })
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })

    const queued = await call(path, 'worker/steer', { task: 'app/design', message: 'add ⌘K' })
    expect(queued.error?.message).toBe(
      'app/design has not started: tade_queue_change retell changes what it will be told; a note scoped to it (tade_remember about: app/design) is in what it is told when it starts',
    )
    // One that ran and stopped is not queued work, and neither is no task at all.
    const stopped = await call(path, 'worker/steer', { task: 'app/ran', message: 'hello' })
    expect(stopped.error?.message).toBe('no agent running on app/ran')
    const none = await call(path, 'worker/steer', { task: 'app/ghost', message: 'hello' })
    expect(none.error?.message).toBe('no agent running on app/ghost')
  })
})

describe('where one task works', () => {
  let host: ToolHost | null = null
  let client: Workbench | null = null

  afterEach(async () => {
    await host?.close()
    await client?.close().catch(() => {})
    host = null
    client = null
  })

  it('is read out of its own records, and is nothing where they cannot say', async () => {
    const repo = mkrepo()
    const home = tmp('tade-where-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const tade = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    client = tade
    const own = await tade.createTask({
      project: 'app',
      slug: 'refunds',
      intent: 'refunds',
      workspace: 'worktree',
    })
    await tade.createTask({ project: 'app', slug: 'vat', intent: 'vat', workspace: 'checkout' })
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })
    const where = async (task: string) => (await call(path, 'task/worktree', { task })).result

    expect(await where('app/refunds')).toBe(own.worktree)
    // Beside the others, in the project's own checkout.
    expect(await where('app/vat')).toBe(repo.root)
    expect(await where('app/ghost')).toBeNull()
    // A worktree that is not where it was made: only `tade status` can find it.
    rmSync(own.worktree, { recursive: true, force: true })
    expect(await where('app/refunds')).toBeNull()
  })
})

describe('what agents said and did, for the orchestrator', () => {
  let host: ToolHost | null = null
  let client: Workbench | null = null

  afterEach(async () => {
    await host?.close()
    await client?.close().catch(() => {})
    host = null
    client = null
  })

  it('is searched through the window, across any project or one, and said a line each', async () => {
    const repo = mkrepo()
    const home = tmp('tade-said-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    const tade = await Workbench.open({ home, sessionsRoot: tmp('tade-sessions-') })
    client = tade
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })
    const search = async (params: Record<string, unknown>) => call(path, 'said/search', params)

    // No window has given it a way to read agents' records: said, not answered with nothing.
    expect((await search({ text: 'refresh token' })).error?.message).toContain('cannot search them')

    const asked: unknown[] = []
    tade.useSaid(async (ask) => {
      asked.push(ask)
      return {
        found: [
          {
            task: 'app/refunds',
            n: 4097,
            at: '2026-12-15T10:20:00.000Z',
            kind: 'call',
            tool: 'bash',
            said: 'bash rg refresh_token',
          },
        ],
        unread: [],
        searched: 3,
      }
    })
    const all = await search({ text: 'Refresh token', limit: 5 })
    expect(all.result).toContain('app/refunds · 2026-12-15 10:20 · it ran bash (#4097)')
    expect(all.result).toContain('What commands printed is never searched.')
    expect(asked[0]).toEqual({ words: ['refresh', 'token'], project: null, task: null, limit: 5 })
    await search({ text: 'token', project: 'app', task: 'app/refunds' })
    expect(asked[1]).toMatchObject({ project: 'app', task: 'app/refunds', limit: 20 })
    expect((await search({ text: 'token', project: 'nope' })).error?.message).toContain(
      'no project',
    )
  })
})

describe('writing a note down', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('keeps the words and the headline apart, and takes neither for the other', async () => {
    const written: unknown[][] = []
    const tade = {
      config: ConfigSchema.parse({}),
      remember: (...args: unknown[]) => {
        written.push(args)
        return { ok: true }
      },
    } as unknown as Workbench
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })

    await call(path, 'memory/remember', {
      text: 'refunds go through the ledger service',
      summary: 'Refunds via the ledger',
      scope: 'app/refunds',
      by: 'orchestrator',
    })
    expect(written[0]).toEqual([
      'refunds go through the ledger service',
      'app/refunds',
      'orchestrator',
      'Refunds via the ledger',
    ])

    // A note taken without one is taken without one: nothing is made up here.
    await call(path, 'memory/remember', { text: 'we pin majors', scope: null })
    expect(written[1]).toEqual(['we pin majors', null, 'tade', null])
  })
})

describe('where everything stands', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('is the window’s answer, and says so when there is no window to ask', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    const seen = { projects: [{ name: 'app', tasks: [{ id: 'app/refunds', state: 'blocked' }] }] }
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      status: async () => seen,
    })
    expect((await call(path, 'status/read', {})).result).toEqual(seen)
    await host.close()

    const bare = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path: bare,
    })
    expect((await call(bare, 'status/read', {})).error?.message).toMatch(/no window to ask/)
  })
})

describe('where every sign-in stands against its plan', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('reads every login, and never turns one that could not say into nothing used', async () => {
    const NOW = Date.now()
    const path = join(tmp('tade-limits-'), 'tools.sock')
    host = await ToolHost.listen({
      tade: {
        config: ConfigSchema.parse({}),
        // Two accounts across two harnesses, one that reports nothing, and a
        // window that has already started over.
        planUsage: () => [
          {
            harness: 'claude-code',
            account: null,
            can: 'while-working',
            pays: 'plan',
            why: 'reports it as one of its agents replies',
            said: {
              at: NOW - 60_000,
              windows: [{ label: '5h', used: 94, resetsAt: NOW + 900_000 }],
            },
          },
          {
            harness: 'codex',
            account: 'work',
            can: 'while-working',
            pays: 'plan',
            why: 'says it as each turn ends',
            said: { at: NOW, windows: [{ label: '5h', used: 20, resetsAt: NOW + 3_600_000 }] },
          },
          {
            harness: 'claude-code',
            account: 'reviews',
            can: 'while-working',
            pays: 'per-token',
            why: 'reports it as one of its agents replies',
            said: {
              at: NOW - 6 * 3_600_000,
              windows: [{ label: '5h', used: 41, resetsAt: NOW - 1 }],
            },
          },
          {
            harness: 'pi',
            account: null,
            can: 'none',
            pays: 'per-token',
            why: 'prices every turn instead',
            said: null,
          },
        ],
      } as unknown as Workbench,
      path,
    })
    const report = (await call(path, 'plan/limits', {})).result as {
      signIns: Array<{ label: string; windows: unknown[]; pressure: string | null }>
      pressed: Array<{ label: string }>
      instead: Array<{ label: string }>
    }
    expect(report.signIns.map((one) => one.label)).toEqual([
      'your own sign-in',
      '@work',
      '@reviews',
      'your own sign-in',
    ])
    // The one at its limit is named, and the two that could not say have no
    // figure at all rather than a zero that would read as a plan with room.
    expect(report.pressed.map((one) => one.label)).toEqual(['your own sign-in'])
    expect(report.signIns.slice(2).map((one) => one.windows)).toEqual([[], []])
    expect(report.signIns.slice(2).map((one) => one.pressure)).toEqual([null, null])
    // And what else there is, which is what somebody can be told to move to.
    expect(report.instead.map((one) => one.label)).toEqual([
      '@work',
      '@reviews',
      'your own sign-in',
    ])
  })
})

describe('a start of queued work, as it reaches the window', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('carries the person’s words that take it past max_parallel, and nothing when blank', async () => {
    const path = join(tmp('tade-start-'), 'tools.sock')
    const changes: Array<Record<string, unknown>> = []
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      queue: {
        describe: async () => '',
        change: async (req) => {
          changes.push(req)
          return 'Done.'
        },
        schedule: async () => '',
        decide: async () => '',
        plan: async () => '',
      },
    })
    await call(path, 'queue/change', {
      task: 'app/receipts',
      change: 'start',
      said: 'start receipts now',
      size: 'large',
    })
    await call(path, 'queue/change', { task: 'app/receipts', change: 'start', said: '  ' })
    expect(changes).toEqual([
      { task: 'app/receipts', change: 'start', said: 'start receipts now', size: 'large' },
      { task: 'app/receipts', change: 'start' },
    ])
  })
})

describe('a plan that spans repositories, as it reaches the window', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('carries each agent’s own project, the name of the change and what all of it is told, and leaves them off when unsaid', async () => {
    const path = join(tmp('tade-plan-'), 'tools.sock')
    const made: Plan[] = []
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      queue: {
        describe: async () => '',
        change: async () => '',
        schedule: async () => '',
        decide: async () => '',
        plan: async (plan) => {
          made.push(plan)
          return 'made'
        },
      },
    })
    await call(path, 'queue/plan', {
      project: 'api',
      said: 'widen the scopes and bump the client',
      effort: 'oauth-scopes',
      context: 'The scopes are listed in docs/scopes.md.',
      agents: [
        { name: 'oauth-scopes', said: 'widen', prompt: 'widen them', size: 'small' },
        {
          name: 'oauth-scopes',
          project: 'cli',
          said: 'bump',
          prompt: 'bump it',
          size: 'large',
          after: [
            { agent: 'api/oauth-scopes', why: 'scopes first' },
            // A wait for the person's approval keeps its flag; anything but
            // `true` is no approval at all.
            { agent: 'api/plan', why: 'the plan, approved', approved: true },
            { agent: 'api/notes', why: 'notes', approved: 'yes' },
          ],
        },
      ],
    })
    expect(made[0]?.effort).toBe('oauth-scopes')
    expect(made[0]?.context).toBe('The scopes are listed in docs/scopes.md.')
    // Unsaid is absent, not empty: the plan's own project is the default, and
    // an empty string would be a project nobody has. Reading is all this does
    // — a plan that spans repositories and leans on that default is refused by
    // `checkPlan`, which is downstream of here and not what this is about.
    expect(made[0]?.agents[0]).not.toHaveProperty('project')
    expect(made[0]?.agents[0]?.size).toBe('small')
    expect(made[0]?.agents[1]?.project).toBe('cli')
    expect(made[0]?.agents[1]?.size).toBe('large')
    expect(made[0]?.agents[1]?.after).toEqual([
      { agent: 'api/oauth-scopes', why: 'scopes first' },
      { agent: 'api/plan', why: 'the plan, approved', approved: true },
      { agent: 'api/notes', why: 'notes' },
    ])

    await call(path, 'queue/plan', {
      project: 'api',
      said: 'just the one',
      agents: [{ name: 'a', said: 'a', prompt: 'a' }],
    })
    expect(made[1]).not.toHaveProperty('effort')
    expect(made[1]).not.toHaveProperty('context')
    expect(made[1]).not.toHaveProperty('parked')
    expect(made[1]?.agents[0]).not.toHaveProperty('size')

    // Asked for paused, carried whole; anything but `true` is not a park.
    await call(path, 'queue/plan', {
      project: 'api',
      said: 'queue it paused',
      parked: true,
      agents: [{ name: 'b', said: 'b', prompt: 'b' }],
    })
    expect(made[2]?.parked).toBe(true)
    await call(path, 'queue/plan', {
      project: 'api',
      said: 'not really',
      parked: 'yes',
      agents: [{ name: 'c', said: 'c', prompt: 'c' }],
    })
    expect(made[3]).not.toHaveProperty('parked')
  })
})

describe('changing queued work, from the tool to the window', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
    delete process.env.TADE_SOCKET
    vi.resetModules()
  })

  // The orchestrator once called `tade_queue_change` twelve times and was told
  // "say which" every time; its session shows it sent `{"change":"wait"}` and
  // nothing else. This is the other half of that finding: the tool the model
  // is given, the socket and the host carry a `task` that was sent, whole.
  it('hands the window the task the tool was called with', async () => {
    const path = join(tmp('tade-queue-'), 'tools.sock')
    const asked: Record<string, unknown>[] = []
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      queue: {
        describe: async () => '',
        decide: async () => '',
        change: async (req) => {
          asked.push(req)
          return 'done'
        },
        schedule: async () => '',
        plan: async () => '',
      },
    })
    vi.resetModules()
    process.env.TADE_SOCKET = path
    const { orchestratorTools } = await import('../src/tools-extension.ts')
    const tool = orchestratorTools().find((one) => one.name === 'tade_queue_change')
    const schema = tool?.parameters as { properties: Record<string, unknown>; required: string[] }
    expect(Object.keys(schema.properties)).toContain('task')
    expect(schema.required).toEqual(['change'])

    expect(
      await tool?.run({ change: 'wait', task: 'tade/perf-draw-gate-subjects' }, 'c1', { cwd: '/' }),
    ).toBe('done')
    expect(asked).toEqual([{ change: 'wait', task: 'tade/perf-draw-gate-subjects' }])

    // A wait written on queued work, and a retelling, carried whole. A plain
    // name, or the plan's own `agent` spelling, is the same wait.
    await tool?.run(
      {
        change: 'after',
        task: 'tade/lane-echo',
        after: [
          { task: 'open-paints-first', why: 'app.ts' },
          { agent: 'tade/docs', why: '' },
          'x',
          { task: 'tade/plan', why: 'approved first', approved: true },
        ],
        replace: true,
      },
      'c2',
      { cwd: '/' },
    )
    await tool?.run(
      { change: 'retell', task: 'tade/lane-echo', prompt: 'only the echo', touches: ['app.ts'] },
      'c3',
      { cwd: '/' },
    )
    expect(asked.slice(1)).toEqual([
      {
        change: 'after',
        task: 'tade/lane-echo',
        after: [
          { task: 'open-paints-first', why: 'app.ts' },
          { task: 'tade/docs', why: '' },
          { task: 'x', why: '' },
          { task: 'tade/plan', why: 'approved first', approved: true },
        ],
        replace: true,
      },
      { change: 'retell', task: 'tade/lane-echo', prompt: 'only the echo', touches: ['app.ts'] },
    ])

    // What becomes of what waited on removed work is carried; anything but
    // the two answers is refused, saying what they are.
    await tool?.run({ change: 'remove', task: 'tade/lane-echo', dependents: 'inherit' }, 'c4', {
      cwd: '/',
    })
    expect(asked.at(-1)).toEqual({
      change: 'remove',
      task: 'tade/lane-echo',
      dependents: 'inherit',
    })
    await expect(
      tool?.run({ change: 'remove', task: 'tade/lane-echo', dependents: 'drop' }, 'c5', {
        cwd: '/',
      }),
    ).rejects.toThrow('dependents is hold, which leaves what waited on it held, or inherit')
    expect(asked).toHaveLength(4)
  })
})

describe('putting work on a clock', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('hands the window a watch as asked, looking as often as the watch says when no rule is given', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    const asked: Record<string, unknown>[] = []
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      queue: {
        describe: async () => '',
        change: async () => '',
        plan: async () => '',
        schedule: async (req) => {
          asked.push(req as unknown as Record<string, unknown>)
          return 'scheduled'
        },
        decide: async (req) => {
          asked.push({ decided: req })
          return 'decided'
        },
        leftovers: async (req) => {
          asked.push({ listed: req })
          return 'listed'
        },
      },
    })
    const base = { name: 'New errors', project: 'app', said: 'fix new errors as they come' }
    // An empty rule is no rule: the watch's own.
    expect(
      (
        await call(path, 'queue/schedule', {
          ...base,
          when: {},
          watch: 'sentry.new-errors',
          input: { query: 'level:error' },
          found: 'ask',
          most: 3,
        })
      ).result,
    ).toBe('scheduled')
    expect(asked[0]).toEqual({
      ...base,
      watch: 'sentry.new-errors',
      input: { query: 'level:error' },
      found: 'ask',
      most: 3,
    })
    expect(
      (await call(path, 'queue/schedule', { ...base, watch: 'sentry.new-errors', input: 'all' }))
        .error?.message,
    ).toMatch(/input is what the watch is turned on with/)
    expect(
      (await call(path, 'queue/schedule', { ...base, when: { every: 3 }, agent: 'x' })).error
        ?.message,
    ).toMatch(/when is not a rule/)
    // Who decides is carried when it is one of the two answers, and dropped
    // rather than guessed when it is not.
    await call(path, 'queue/schedule', {
      ...base,
      agent: 'x',
      when: { every: '1d' },
      decides: 'itself',
    })
    expect(asked.at(-1)).toMatchObject({ agent: 'x', decides: 'itself' })
    await call(path, 'queue/schedule', {
      ...base,
      agent: 'x',
      when: { every: '1d' },
      decides: 'me',
    })
    expect(asked.at(-1)).not.toHaveProperty('decides')
    // Where its runs land is handed on as said, and left out where it says nothing (THREADS.md §3.7).
    await call(path, 'queue/schedule', {
      ...base,
      ask: 'x',
      when: { every: '1d' },
      posts: { place: '#releases', thread: 'new' },
    })
    expect(asked.at(-1)).toMatchObject({ posts: { place: '#releases', thread: 'new' } })
    await call(path, 'queue/schedule', { ...base, ask: 'x', when: { every: '1d' }, posts: {} })
    expect(asked.at(-1)).not.toHaveProperty('posts')
    expect(
      (await call(path, 'queue/schedule', { ...base, ask: 'x', posts: 'here' })).error?.message,
    ).toMatch(/posts is where its runs land/)
    expect(
      (await call(path, 'queue/schedule', { ...base, ask: 'x', posts: { channel: 'x' } })).error
        ?.message,
    ).toMatch(/posts takes place and thread, not channel/)
    // A decision about proposed work is handed on as the model sent it.
    expect(
      (
        await call(path, 'queue/decide', {
          task: 'app/fix-ci',
          decision: 'after',
          because: 'the other agent is on the same commit',
          on: 'app/fix-ci-first',
          size: 'small',
        })
      ).result,
    ).toBe('decided')
    expect(asked.at(-1)).toEqual({
      decided: {
        task: 'app/fix-ci',
        decision: 'after',
        because: 'the other agent is on the same commit',
        on: 'app/fix-ci-first',
        size: 'small',
      },
    })
    // One agent's list, decided whole: entries read carefully, and what is malformed said.
    expect(
      (
        await call(path, 'queue/leftovers', {
          task: 'app/refunds',
          start: [{ items: [1, 2], size: 'small' }],
          fold: [{ items: [3], into: ' app/search ', message: 'look here too' }],
          because: 'one change to the ledger',
        })
      ).result,
    ).toBe('listed')
    expect(asked.at(-1)).toEqual({
      listed: {
        task: 'app/refunds',
        start: [{ items: [1, 2], size: 'small' }],
        fold: [{ items: [3], into: 'app/search', message: 'look here too' }],
        because: 'one change to the ledger',
      },
    })
    expect(
      (await call(path, 'queue/leftovers', { task: 'app/refunds', start: [{ items: [] }] })).error
        ?.message,
    ).toMatch(/each start needs items/)
    expect(
      (await call(path, 'queue/leftovers', { task: 'app/refunds', start: { items: [1] } })).error
        ?.message,
    ).toMatch(/start is a list of entries/)
    expect(
      (await call(path, 'queue/leftovers', { task: 'app/refunds', fold: [{ items: [1] }] })).error
        ?.message,
    ).toMatch(/each fold needs into/)
  })
})

describe('changing how Tade is set up', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('hands each act to the window, with what it was given', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    const asked: Record<string, unknown>[] = []
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      config: {
        settings: async (find) => {
          asked.push({ settings: find })
          return 'agents.commit = own-files'
        },
        change: async (req) => {
          asked.push({ change: req })
          // The boundary lives in the window, so a refusal reaches the model
          // as a tool that failed rather than as an answer it can argue with.
          if (req.path.startsWith('approvals.')) throw new Error('not mine to change')
          return 'Saved.'
        },
        openProject: async (req) => {
          asked.push({ open: req })
          return 'Opened payments.'
        },
        closeProject: async (req) => {
          asked.push({ close: req })
          return 'Closed payments.'
        },
        renameProject: async (req) => {
          asked.push({ rename: req })
          return 'payments shows as Payments.'
        },
        reorderProjects: async (req) => {
          asked.push({ reorder: req })
          return 'The tabs are now payments, docs.'
        },
        configureProject: async (req) => {
          asked.push({ configure: req })
          return 'Saved.'
        },
        syncProject: async (req) => {
          asked.push({ sync: req })
          return 'payments was fast-forwarded.'
        },
      },
    })
    expect((await call(path, 'config/settings', { find: 'commit' })).result).toContain(
      'agents.commit',
    )
    expect(
      (
        await call(path, 'config/change', {
          path: 'agents.commit',
          value: 'as-you-go',
          said: 'commit as you go',
        })
      ).result,
    ).toBe('Saved.')
    expect(
      (await call(path, 'config/change', { path: 'approvals.mode', value: 'bypass' })).error
        ?.message,
    ).toMatch(/not mine to change/)
    expect(
      (await call(path, 'project/open', { path: '~/src/payments', create: true })).result,
    ).toBe('Opened payments.')
    expect(
      (await call(path, 'project/close', { project: 'payments', said: 'close payments' })).result,
    ).toBe('Closed payments.')
    expect(
      (
        await call(path, 'project/rename', {
          project: 'payments',
          name: 'Payments',
          said: 'call payments Payments',
        })
      ).result,
    ).toBe('payments shows as Payments.')
    expect((await call(path, 'project/reorder', { order: ['payments', 'docs'] })).result).toBe(
      'The tabs are now payments, docs.',
    )
    // An order that is not a list is refused here rather than reaching the
    // window as `[object Object]`: what comes over this socket is whatever a
    // model put in a tool call, and every other argument is read as text.
    expect((await call(path, 'project/reorder', { order: 'payments' })).error?.message).toMatch(
      /a list of their names/,
    )
    expect(
      (
        await call(path, 'project/configure', {
          project: 'payments',
          setting: 'budget.usd_per_day',
          value: '20',
          said: 'give payments a budget of 20 a day',
        })
      ).result,
    ).toBe('Saved.')
    // Only what was given is carried: no empty said in its place, and no machine at all.
    expect((await call(path, 'project/sync', { project: 'payments' })).result).toBe(
      'payments was fast-forwarded.',
    )
    expect(
      (
        await call(path, 'project/sync', {
          project: 'payments',
          machine: 'vps',
          said: 'pull origin into payments',
        })
      ).result,
    ).toBe('payments was fast-forwarded.')
    expect(asked).toEqual([
      { settings: 'commit' },
      { change: { path: 'agents.commit', value: 'as-you-go', said: 'commit as you go' } },
      { change: { path: 'approvals.mode', value: 'bypass', said: '' } },
      { open: { path: '~/src/payments', create: true } },
      { close: { project: 'payments', said: 'close payments' } },
      { rename: { project: 'payments', name: 'Payments', said: 'call payments Payments' } },
      { reorder: { order: ['payments', 'docs'] } },
      {
        configure: {
          project: 'payments',
          setting: 'budget.usd_per_day',
          value: '20',
          said: 'give payments a budget of 20 a day',
        },
      },
      { sync: { project: 'payments' } },
      { sync: { project: 'payments', said: 'pull origin into payments' } },
    ])
  })

  it('says there is nothing to configure with when no window is holding the config', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade: { config: ConfigSchema.parse({}) } as Workbench, path })
    for (const method of [
      'config/settings',
      'config/change',
      'project/open',
      'project/close',
      'project/rename',
      'project/reorder',
      'project/configure',
      'project/sync',
    ]) {
      expect((await call(path, method, {})).error?.message, method).toMatch(/window open/)
    }
  })
})

// Words steered that ran as one of the harness's commands reached the agent as
// no words at all, and a bare ok read as "it was told".
describe('a steer that runs as one of its harness’s commands', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('says it ran as that command, and says nothing more of words', async () => {
    const told: string[] = []
    const tade = {
      config: ConfigSchema.parse({}),
      async steerAgent(_task: string, message: string) {
        told.push(message)
      },
      async agentHarness() {
        return { harness: 'claude-code', account: null, capabilities: { commands: ['compact'] } }
      },
    } as unknown as Workbench
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })

    const ran = await call(path, 'worker/steer', { task: 'app/refunds', message: '/compact' })
    expect(ran.result).toEqual({
      ok: true,
      said: "/compact is one of claude-code's own commands, so it ran as that command and was not said to the agent: it begins no turn, and the agent read none of it as words. To tell it something, steer words that do not begin with /compact.",
    })
    const words = await call(path, 'worker/steer', {
      task: 'app/refunds',
      message: '/zatvoreni never looks up numbers',
    })
    expect(words.result).toEqual({ ok: true })
    expect(told).toEqual(['/compact', '/zatvoreni never looks up numbers'])
  })

  it('answers ok where the harness cannot be asked, since the words were delivered, and says what was not', async () => {
    const tade = {
      config: ConfigSchema.parse({}),
      async steerAgent() {},
      async agentHarness() {
        throw new Error('no route for app')
      },
    } as unknown as Workbench
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })
    const ran = await call(path, 'worker/steer', { task: 'app/refunds', message: '/compact' })
    expect(ran.result).toEqual({
      ok: true,
      unasked: "whether it ran as one of its harness's own commands: no route for app",
    })
    const words = await call(path, 'worker/steer', { task: 'app/refunds', message: 'hello' })
    expect(words.result).toEqual({ ok: true })
  })
})

// 29 December: a steer said 24 minutes into a `pnpm check` was answered `ok`, and the agent read
// nothing until a second one said now stopped the run. A bare ok read as "it was told".
describe('a steer said behind a long tool call', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('answers what it waits behind, and that now would stop it; said now, it waits for nothing', async () => {
    const asked: { now?: boolean }[] = []
    const at = Date.now()
    const tade = {
      config: ConfigSchema.parse({}),
      async steerAgent(_task: string, _message: string, opts: { now?: boolean } = {}) {
        asked.push(opts)
        return opts.now ? null : { tool: 'bash', about: 'pnpm check', since: at - 18 * 60_000, at }
      },
      async agentHarness() {
        return { harness: 'durable', account: null, capabilities: { commands: null } }
      },
    } as unknown as Workbench
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade, path })
    const plain = await call(path, 'worker/steer', { task: 'app/refunds', message: 'CI only' })
    expect(plain.result).toEqual({
      ok: true,
      queued:
        'Its agent is in a tool call running 18 min (pnpm check); it reads this when that call ends. To stop the call and have it read now, send it again with now.',
    })
    const now = await call(path, 'worker/steer', {
      task: 'app/refunds',
      message: 'CI only',
      now: true,
    })
    expect(now.result).toEqual({ ok: true })
    expect(asked).toEqual([{}, { now: true }])
  })
})

describe('removing agents for the orchestrator', () => {
  let host: ToolHost | null = null

  afterEach(async () => {
    await host?.close()
    host = null
  })

  it('says when no window holds the removal path', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({ tade: { config: ConfigSchema.parse({}) } as Workbench, path })
    const answer = await call(path, 'worker/remove', { tasks: ['app/one'] })
    expect(answer.error?.message).toBe('removing agents needs the Tade window open')
  })

  it('refuses a batch that is not a list', async () => {
    const path = join(tmp('tade-tools-'), 'tools.sock')
    host = await ToolHost.listen({
      tade: { config: ConfigSchema.parse({}) } as Workbench,
      path,
      removeAgents: async () => [],
    })
    const answer = await call(path, 'worker/remove', { tasks: 'app/one' })
    expect(answer.error?.message).toBe('worker/remove needs a list of tasks')
  })
})
