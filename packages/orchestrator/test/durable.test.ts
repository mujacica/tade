import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type Arm, ConfigSchema, LOCAL, loadConfig } from '@tade/core'
import { Workbench } from '@tade/workbench'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startFakeAnthropic } from '../../../test/fixtures/fake-anthropic.ts'
import { type FakeModel, startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { Orchestrator, type OrchestratorEvent } from '../src/orchestrator.ts'
import { ToolHost } from '../src/tool-host.ts'

// The thing you talk to, on Pi Durable (`orchestrator.harness: durable`).
//
// The same Orchestrator over the same signals as on pi and Claude Code: Tade's own tools, an
// answer drawn as it is written, interrupting a turn without ending the conversation, compacting
// between turns, and coming back to the same conversation — here because the conversation is the
// store, so started again for any reason, a killed process included, it opens the same file.
//
// The model is a scripted OpenAI-compatible server on this machine, reached the way any provider
// pi does not ship is: a `models.json` in pi's agent folder (`PI_CODING_AGENT_DIR`). No network,
// no sign-in, nothing of anybody's own read.

async function until(check: () => boolean | Promise<boolean>, timeout = 60_000): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 25))
  }
}

/** pi's agent folder, with a provider pointing at the scripted model. */
function agentDir(url: string): string {
  const dir = tmp('tade-durable-pi-')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, 'models.json'),
    JSON.stringify({
      providers: {
        'tade-test': {
          baseUrl: url,
          api: 'openai-completions',
          apiKey: 'test-key',
          models: [{ id: 'fake', contextWindow: 128000, maxTokens: 4096 }],
        },
      },
    }),
  )
  writeFileSync(join(dir, 'auth.json'), '{}')
  return dir
}

describe('the orchestrator on Pi Durable', () => {
  let tade: Workbench
  let tools: ToolHost
  let model: FakeModel | null = null
  let orchestrator: Orchestrator | null = null
  let home: string
  let repo: ReturnType<typeof mkrepo>
  let arm: Arm = LOCAL
  const refusals: { tool: string; why: string }[] = []

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-durable-chat-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    tade = await Workbench.open({ home })
    arm = LOCAL
    refusals.length = 0
    tools = await ToolHost.listen({
      tade,
      path: join(home, 'tools.sock'),
      remote: {
        arm: () => arm,
        seen: async () => ({ tasks: [] }),
        refused: (_one, tool, why) => refusals.push({ tool, why }),
      },
    })
  })

  afterEach(async () => {
    await orchestrator?.stop().catch(() => {})
    await model?.close()
    await tools.close().catch(() => {})
    await tade.close().catch(() => {})
    orchestrator = null
    model = null
  })

  async function start(
    options: Parameters<typeof startFakeModel>[0],
    over: Partial<Parameters<typeof Orchestrator.start>[0]> = {},
  ): Promise<Orchestrator> {
    model ??= await startFakeModel(options)
    orchestrator = await Orchestrator.start({
      home,
      socket: tools.path,
      runDir: over.runDir ?? tmp('tade-durable-run-'),
      cwd: repo.root,
      config: ConfigSchema.parse({
        orchestrator: { harness: 'durable' },
        projects: { app: { root: repo.root } },
      }),
      model: { provider: 'tade-test', id: 'fake' },
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir(model.url) },
      ...over,
    })
    return orchestrator
  }

  const told = (request = 0) => JSON.stringify(model?.requests[request] ?? {})

  // What it writes as it goes is said too (`message_delta`), from the partial answer Pi Durable
  // stores every `partialIntervalMs`: a scripted model's answer is one chunk and lands whole, so
  // that half is the Watcher's own test (`durable/test/signals.test.ts`), not this one.
  it('answers, and says when it has finished', async () => {
    const chat = await start({ finalText: 'Nothing is running.' })
    let idle = false
    chat.onIdle(() => {
      idle = true
    })
    expect(await chat.askFor('where are we', 60_000)).toBe('Nothing is running.')
    await until(() => idle)
    expect(await chat.model()).toEqual({ provider: 'tade-test', id: 'fake' })
  }, 120_000)

  it("calls Tade's own tools by their own names, answered by the window", async () => {
    const events: OrchestratorEvent[] = []
    const chat = await start({
      tool: { name: 'tade_run_stop', arguments: { task: 'app/nothing-here' } },
      finalText: 'There was nothing to stop.',
    })
    chat.onEvent((event) => events.push(event))
    expect(await chat.askFor('stop the nothing-here agent', 60_000)).toBe(
      'There was nothing to stop.',
    )
    const called = events.find((event) => event.type === 'tool')
    expect(called).toMatchObject({ tool: 'tade_run_stop', input: { task: 'app/nothing-here' } })
    // The window answered it, and the model was handed that answer.
    expect(events.some((event) => event.type === 'tool_done')).toBe(true)
    // Offered beside its own coding tools.
    const offered = JSON.stringify(model?.requests[0]?.tools ?? [])
    expect(offered).toContain('tade_status')
    expect(offered).toContain('"bash"')
  }, 120_000)

  // 31 December: the words were drawn as they were written, the call under them, and then the same
  // words whole under the call, while it thought about what the tool said.
  it('says words it wrote before a call once, before the call, while it thinks on after', async () => {
    const words = 'The cause is clear.'
    const events: OrchestratorEvent[] = []
    let think = () => {}
    const thought = new Promise<void>((resolve) => {
      think = resolve
    })
    const drawn = () => events.some((event) => event.type === 'delta')
    const chat = await start({
      tool: { name: 'tade_run_stop', arguments: { task: 'app/nothing-here' } },
      before: { text: words, written: () => until(drawn) },
      hold: async () => {
        if ((model?.requests.length ?? 0) > 1) await thought
      },
      finalText: 'Nothing to stop.',
    })
    chat.onEvent((event) => events.push(event))
    try {
      await chat.ask('why?')
      await until(() => (model?.requests.length ?? 0) > 1)
      await until(() => events.some((event) => event.type === 'tool_done'))
      const order = events.flatMap((event) =>
        ['message', 'tool', 'tool_done'].includes(event.type) ? [event.type] : [],
      )
      expect(order).toEqual(['message', 'tool', 'tool_done'])
      expect(events.flatMap((event) => (event.type === 'message' ? [event.text] : []))).toEqual([
        words,
      ])
    } finally {
      think()
    }
    await until(() => events.some((event) => event.type === 'idle'))
  }, 120_000)

  it('has none of its own tools where it is told so, only Tade’s', async () => {
    const chat = await start({ finalText: 'ok' }, { ownTools: false })
    await chat.askFor('hello', 60_000)
    const offered = JSON.stringify(model?.requests[0]?.tools ?? [])
    expect(offered).toContain('tade_status')
    expect(offered).not.toContain('"bash"')
  }, 120_000)

  it('is told the skills an extension ships for it, by name and where to read them', async () => {
    const skill = join(tmp('tade-durable-skill-'), 'deploy-it')
    mkdirSync(skill, { recursive: true })
    writeFileSync(
      join(skill, 'SKILL.md'),
      '---\nname: deploy-it\ndescription: How this team deploys.\n---\n\n# body\n',
    )
    const chat = await start(
      { finalText: 'ok' },
      { extensions: { prompt: '', extras: { skills: [skill] } } },
    )
    await chat.askFor('hello', 60_000)
    expect(told()).toContain('deploy-it: How this team deploys.')
    expect(told()).toContain(join(skill, 'SKILL.md'))
  }, 120_000)

  it('refuses its shell on a narrowed turn, through the same gate as on pi', async () => {
    const chat = await start({
      tool: { name: 'bash', arguments: { command: 'echo reached' } },
      finalText: 'I could not.',
    })
    arm = { how: 'remote', who: { kind: 'device', name: 'phone' } } as unknown as Arm
    await chat.askFor('run something', 60_000)
    expect(refusals.map((one) => one.tool)).toContain('bash')
    // The model was told no, not handed the command's output.
    expect(JSON.stringify(model?.requests.at(-1))).not.toContain('reached\\n')
  }, 120_000)

  it('stops the turn it is on, and carries on the same conversation after', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let holding = true
    const chat = await start({
      finalText: 'Back with you.',
      hold: async () => {
        if (holding) await held
      },
    })
    const events: OrchestratorEvent[] = []
    chat.onEvent((event) => events.push(event))
    await chat.ask('run the webhook tests')
    await until(() => (model?.requests.length ?? 0) > 0)
    await chat.interrupt()
    await until(() => events.some((event) => event.type === 'idle'))
    expect(chat.stopped).toBeNull()
    expect(events.some((event) => event.type === 'exited')).toBe(false)
    holding = false
    release()
    expect(await chat.askFor('and now?', 60_000)).toBe('Back with you.')
    const carried = told((model?.requests.length ?? 1) - 1)
    expect(carried).toContain('run the webhook tests')
    expect(carried).toContain('and now?')
  }, 120_000)

  it('compacts between turns in Pi Durable’s own way, keeping the conversation', async () => {
    const long = `Nothing is running. ${'The queue is empty and every agent is idle. '.repeat(2_000)}`
    const chat = await start({ finalText: long })
    await chat.askFor('where are we', 60_000)
    await chat.askFor('and the queue', 60_000)
    const asked = model?.requests.length ?? 0
    await chat.compact()
    // The summary was asked of the model, and told to keep what may never be dropped.
    expect(model?.requests.length).toBeGreaterThan(asked)
    expect(told(asked)).toContain('Open questions to the person')
    await chat.askFor('and now', 60_000)
    expect(told((model?.requests.length ?? 1) - 1)).toContain('and now')
  }, 180_000)

  it('resumes on the exact saved OpenRouter Opus version, through the Messages endpoint', async () => {
    const api = await startFakeAnthropic({ finalText: 'Noted.' })
    try {
      const dir = tmp('tade-openrouter-pi-')
      const runDir = tmp('tade-durable-run-')
      const intercept = join(dir, 'fetch.mjs')
      // Redirect only OpenRouter's origin, not its protocol path. The fake accepts /v1/messages
      // (under OpenRouter's /api prefix), not the old cache's /v1/v1/messages.
      writeFileSync(
        intercept,
        `const fetch = globalThis.fetch;
         globalThis.fetch = (input, init) => {
           const url = new URL(input instanceof Request ? input.url : input);
           if (url.origin !== 'https://openrouter.ai' || !url.pathname.startsWith('/api/')) {
             throw new Error('unexpected request outside OpenRouter');
           }
           return fetch(new URL(url.pathname.slice(4) + url.search, ${JSON.stringify(api.url)}), init);
         };`,
      )
      const alias = '~anthropic/claude-opus-latest'
      const pinned = 'anthropic/claude-opus-5.5'
      writeFileSync(
        join(dir, 'auth.json'),
        JSON.stringify({ openrouter: { type: 'api_key', key: 'fake-key' } }),
      )
      writeFileSync(
        join(dir, 'models-store.json'),
        JSON.stringify({
          openrouter: {
            checkedAt: Date.now(),
            models: [alias, pinned].map((id) => ({
              id,
              name: id,
              provider: 'openrouter',
              api: 'anthropic-messages',
              baseUrl: id === pinned ? 'https://openrouter.ai/api/v1' : 'https://openrouter.ai/api',
              reasoning: false,
              input: ['text'],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 128000,
              maxTokens: 4096,
            })),
          },
        }),
      )
      const launch = async (id: string) => {
        const file = join(home, 'config.yaml')
        writeFileSync(
          file,
          `orchestrator:\n  provider: openrouter\n  model: ${JSON.stringify(id)}\n`,
        )
        const loaded = await loadConfig(file)
        if (!loaded.ok) throw new Error('test config did not load')
        orchestrator = await Orchestrator.start({
          home,
          runDir,
          cwd: repo.root,
          socket: tools.path,
          config: loaded.config,
          env: {
            PATH: process.env.PATH,
            HOME: home,
            PI_OFFLINE: '1',
            PI_CODING_AGENT_DIR: dir,
            NODE_OPTIONS: `--import=${pathToFileURL(intercept).href}`,
          },
        })
        return orchestrator
      }
      const first = await launch(alias)
      expect(await first.askFor('The release is on the 14th.', 60_000)).toBe('Noted.')
      await first.stop()

      const resumed = await launch(pinned)
      expect(await resumed.model()).toEqual({ provider: 'openrouter', id: pinned })
      expect(await resumed.askFor('When is the release?', 60_000)).toBe('Noted.')
      expect(api.requests.map((request) => request.model)).toEqual([alias, pinned])
      expect(JSON.stringify(api.requests.at(-1)?.messages)).toContain('The release is on the 14th.')
    } finally {
      await orchestrator?.stop()
      orchestrator = null
      await api.close()
    }
  }, 120_000)

  it('picks its conversation back up when it is started again, killed mid-turn or not', async () => {
    const runDir = tmp('tade-durable-run-')
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    let holding = false
    const first = await start(
      {
        finalText: 'Noted.',
        hold: async () => {
          if (holding) await held
        },
      },
      { runDir },
    )
    expect(await first.askFor('the release is on the 14th', 60_000)).toBe('Noted.')
    // Cut off in the middle of a turn: its process goes with the request in the air.
    holding = true
    await first.ask('and the freeze is on the 10th')
    await until(() => (model?.requests.length ?? 0) >= 2)
    await first.stop()
    holding = false
    release()

    const again = await start({ finalText: 'Noted.' }, { runDir })
    // The turn it died in is taken up again by itself, and it is busy until that is answered.
    let over = false
    again.onIdle(() => {
      over = true
    })
    await until(() => over || !again.busy)
    expect(await again.askFor('when is the release?', 60_000)).toBe('Noted.')
    const last = told((model?.requests.length ?? 1) - 1)
    expect(last).toContain('the release is on the 14th')
    expect(last).toContain('the freeze is on the 10th')
    // Never introduced again: one copy of the first thing said, not a fresh start.
    expect(last.split('the release is on the 14th').length - 1).toBe(1)
  }, 180_000)
})
