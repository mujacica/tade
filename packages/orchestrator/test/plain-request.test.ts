import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ConfigSchema,
  composeAgentPrompt,
  composeChatPrompt,
  composePrompt,
  loadConfig,
} from '@tade/core'
import type { WorkerSpec } from '@tade/harnesses-core'
import { PERSON_ANSWERED_TOOL } from '@tade/harnesses-core/agent-tools'
import { DurableAdapter, type DurableAdapterOptions } from '@tade/harnesses-durable'
import { Agent } from '@tade/harnesses-durable/agent'
import { readLaunch } from '@tade/harnesses-durable/launch'
import { PlainRequests } from '@tade/harnesses-durable/plain'
import { tadeSpecs } from '@tade/harnesses-durable/tools'
import { Workbench } from '@tade/workbench'
import { READ_FOR_BOX_TOOL } from '@tade/workbench/read-for-box'
import { WRITE_FOR_BOX_TOOL } from '@tade/workbench/write-for-box'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type FakeModel, startFakeModel } from '../../../test/fixtures/fake-model.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  BUILTIN_EXTENSIONS,
  loadExtensions,
  orchestratorExtensions,
  workbenchExtensions,
} from '../src/extensions.ts'
import { Orchestrator, type OrchestratorEvent } from '../src/orchestrator.ts'
import { ToolHost } from '../src/tool-host.ts'
import { orchestratorTools } from '../src/tools-extension.ts'

// Whole requests, as they reach a model, with no attribution on: a task made
// and started by the workbench and run by the real agent, and the orchestrator
// in its own process, both on a scripted model server. The name may be only
// where somebody else wrote it, and each of those is named here.

const closing: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close().catch(() => {})
  vi.unstubAllEnvs()
})

async function until(what: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

const GUIDE = 'This repository is about Tade: run `tade status`, and see tade_done.'
const RULES = 'Never rename Tade in a commit.'
const INTENT = 'Fix how Tade says tade_done'

/** A home with one project whose own guide is about Tade, and a scripted model pi can reach. */
async function world(on: boolean, tool?: { name: string; arguments: Record<string, unknown> }) {
  const repo = mkrepo()
  repo.commit('guide', { 'AGENTS.md': GUIDE })
  const home = tmp('tade-plain-home-')
  const path = join(home, 'config.yaml')
  writeFileSync(
    path,
    `agents:\n  no_attribution: ${on}\n  instructions: ${JSON.stringify(RULES)}\nprojects:\n  app:\n    root: ${repo.root}\n`,
  )
  const loaded = await loadConfig(path)
  if (!loaded.ok) throw new Error('no config')
  const model = await startFakeModel({ finalText: 'ok', ...(tool ? { tool } : {}) })
  closing.push(() => model.close())
  const pi = tmp('tade-plain-pi-')
  mkdirSync(pi, { recursive: true })
  writeFileSync(join(pi, 'auth.json'), '{}')
  writeFileSync(
    join(pi, 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          baseUrl: model.url,
          api: 'openai-completions',
          apiKey: 'local',
          models: [{ id: 'm', contextWindow: 400_000, maxTokens: 4_096 }],
        },
      },
    }),
  )
  vi.stubEnv('PI_CODING_AGENT_DIR', pi)
  vi.stubEnv('PI_OFFLINE', '1')
  const host = await loadExtensions({ config: loaded.config, home, env: {} })
  return { repo, home, config: loaded.config, model, host }
}

/** Folders are sent as they are: a fixture's, and this checkout's, where the skills Tade ships are. */
const FOLDERS = [
  new RegExp(`(?:/private)?${tmpdir()}[\\w./-]*`, 'g'),
  new RegExp(`${fileURLToPath(new URL('../../../', import.meta.url))}[\\w./-]*`, 'g'),
]

/** What is left of the name in a request once what somebody else wrote is taken out, and where paths are. */
function named(request: unknown, theirs: readonly string[]): string[] {
  let text = JSON.stringify(request)
  for (const one of theirs) {
    const written = JSON.stringify(one).slice(1, -1)
    expect(text).toContain(written)
    text = text.replaceAll(written, '')
  }
  for (const folder of FOLDERS) text = text.replace(folder, '')
  return [...text.matchAll(/.{0,60}tade.{0,60}/gi)].map((one) => one[0])
}

async function agentOn(on: boolean) {
  const call = { name: on ? 'room_done' : 'tade_done', arguments: { summary: 'Tade says it' } }
  const { repo, home, model, host } = await world(on, call)
  const launched: { file: string; env: Record<string, string>; opening: string }[] = []
  class Captured extends DurableAdapter {
    override launchSpec(spec: WorkerSpec) {
      const real = super.launchSpec(spec)
      const lane = Object.entries({ ...process.env, ...real.env })
      launched.push({
        file: real.args[1] as string,
        env: Object.fromEntries(
          lane.filter((one): one is [string, string] => one[1] !== undefined),
        ),
        opening: real.opening?.[0] ?? '',
      })
      // Its lane does nothing: the agent is run here, on what it was handed.
      return { command: process.execPath, args: ['-e', 'setInterval(() => {}, 1e6)'], env: {} }
    }
  }
  const client = await Workbench.open({
    home,
    version: '9.9.9',
    harnesses: { durable: (opts) => new Captured(opts as DurableAdapterOptions) },
    extensions: workbenchExtensions(host, home, () => null),
  })
  closing.push(() => client.stopEverything())
  const task = await client.createTask({ project: 'app', slug: 'fix', intent: INTENT })
  await client.startAgent({
    task: task.id,
    cwd: task.worktree,
    prompt: INTENT,
    model: { provider: 'local', id: 'm' },
  })
  const one = launched[0]
  if (!one) throw new Error('nothing was launched')
  const agent = new Agent({
    launch: readLaunch(one.file),
    cwd: task.worktree,
    env: one.env,
    calls: join(home, 'calls'),
    lettingGo: () => false,
    log: () => {},
    onEnded: () => {},
  })
  closing.push(() => agent.close())
  await agent.open(one.opening)
  await until(() => model.requests.length >= 2)
  return { client, model, task, repo }
}

describe('an agent’s request', () => {
  it('names Tade nowhere Tade wrote it, and its tools still work', async () => {
    const { client, model, task } = await agentOn(true)
    const theirs = [GUIDE, RULES, INTENT]
    expect(named(model.requests[0], theirs)).toEqual([])
    // And once a tool of Tade's was called and answered: the words it was called with are the model's.
    expect(named(model.requests[1], [...theirs, 'Tade says it'])).toEqual([])
    const text = JSON.stringify(model.requests[1])
    expect(text).toContain('You are running inside a control room for coding agents')
    expect(text).toContain('The control room has it: this task is finished.')
    // The model called it by the name it was offered, and the task is finished.
    await until(async () => (await client.events({ types: ['task_done'] })).length > 0)
    expect((await client.events({ types: ['task_done'] }))[0]).toMatchObject({
      task: task.id,
      detail: { by: 'agent', summary: 'Tade says it' },
    })
  }, 120_000)

  it('is what it always was with it off', async () => {
    const { client, model } = await agentOn(false)
    const text = JSON.stringify(model.requests)
    expect(text).toContain('You are running inside Tade, a control room for coding agents')
    expect(text).toContain('"tade_done"')
    expect(text).toContain('Tade has it: this task is finished.')
    expect(text).not.toMatch(/room_|the control room/)
    await until(async () => (await client.events({ types: ['task_done'] })).length > 0)
  }, 120_000)
})

describe('the orchestrator’s request', () => {
  async function start(on: boolean): Promise<{
    chat: Orchestrator
    model: FakeModel
    events: OrchestratorEvent[]
  }> {
    const name = on ? 'room_run_stop' : 'tade_run_stop'
    const call = { name, arguments: { task: 'app/nothing-here' } }
    const { repo, home, config, model, host } = await world(on, call)
    const tade = await Workbench.open({ home })
    closing.push(() => tade.close())
    const tools = await ToolHost.listen({ tade, path: join(home, 'tools.sock') })
    closing.push(() => tools.close())
    const chat = await Orchestrator.start({
      home,
      socket: tools.path,
      runDir: tmp('tade-plain-run-'),
      cwd: repo.root,
      config,
      model: { provider: 'local', id: 'm' },
      extensions: orchestratorExtensions(host, home, 'durable'),
      env: { ...process.env },
      intake: true,
    })
    closing.push(() => chat.stop())
    const events: OrchestratorEvent[] = []
    chat.onEvent((event) => events.push(event))
    expect(await chat.askFor('Stop what Tade runs', 60_000)).toBe('ok')
    return { chat, model, events }
  }

  it('names Tade nowhere Tade wrote it, and its tools still work', async () => {
    const { chat, model, events } = await start(true)
    expect(named(model.requests[0], ['Stop what Tade runs'])).toEqual([])
    expect(named(model.requests[1], ['Stop what Tade runs'])).toEqual([])
    expect(JSON.stringify(model.requests[0])).toContain(
      'You are the orchestrator of a control room',
    )
    // Everything that watches it hears the tool by its own name.
    expect(events.find((one) => one.type === 'tool')).toMatchObject({ tool: 'tade_run_stop' })
    await chat.tell('Tade says:\nTade is about to carry this conversation on in a fresh one.')
    await until(() => model.requests.length >= 3)
    expect(named(model.requests[2], ['Stop what Tade runs'])).toEqual([])
  }, 120_000)

  it('is what it always was with it off', async () => {
    const { model, events } = await start(false)
    const text = JSON.stringify(model.requests)
    expect(text).toContain('You are Tade: a control room')
    expect(text).not.toMatch(/room_|the control room/)
    expect(events.find((one) => one.type === 'tool')).toMatchObject({ tool: 'tade_run_stop' })
  }, 120_000)
})

describe('everything Tade may say of itself to a model', () => {
  const only = ({ name, description, parameters }: ReturnType<typeof tadeSpecs>[number]) => ({
    name,
    description,
    parameters,
  })
  const lent = BUILTIN_EXTENSIONS.flatMap((one) => one.tools ?? []).map((one) => only(one as never))
  const requests = new PlainRequests(tadeSpecs(lent), { skills: [], cwd: '/work' })
  const left = (request: unknown) => named(request, [])
  const told = (instructions: string) =>
    left(
      requests.out({
        messages: [{ role: 'system', content: '', sections: { instructions }, timestamp: 0 }],
      }),
    )

  it('every tool it declares', () => {
    const tools = [
      ...tadeSpecs(lent),
      ...[READ_FOR_BOX_TOOL, WRITE_FOR_BOX_TOOL, PERSON_ANSWERED_TOOL],
      ...orchestratorTools({ intake: true }),
    ].map((one) => only(one as never))
    const each = [...new Map(tools.map((one) => [one.name, one])).values()]
    expect(each.length).toBeGreaterThan(100)
    const system = { role: 'system' as const, content: '', toolsAdded: each as never, timestamp: 0 }
    expect(left(requests.out({ messages: [system] }))).toEqual([])
  })

  it('what an agent, a chat and the orchestrator are told, whichever way they are set up', () => {
    const checks = ConfigSchema.parse({}).checks
    for (const push of ['never', 'branch', 'branch-and-review'] as const)
      for (const workspace of ['checkout', 'worktree'] as const)
        for (const boxed of [false, true])
          for (const commit of ['when-done', 'own-files', 'as-you-go', 'never'] as const) {
            const prompt = composeAgentPrompt({
              ...{ task: 'app/x', project: 'app', worktree: '/w', root: '/r', intent: 'fix' },
              ...{ push, workspace, boxed, commit, canSayDone: true, noAttribution: true },
              branch: workspace === 'worktree' ? '' : 'main',
              settles: push === 'branch-and-review' && boxed,
              ...{ context: '/h/c.md', documents: '/h/d', produces: '/h/p.md' },
              ...{ readThrough: 'tade_read', writeThrough: 'tade_write' },
              setup: { command: 'pnpm i', log: '/l' },
              checks: { ids: ['tests'], rule: checks, hold: false },
            })
            expect(told(prompt)).toEqual([])
          }
    const thread = { title: 'T', home: '#tade-here' }
    expect(told(composeChatPrompt({ task: 'here/k7f2', cwd: '/c', thread }))).toEqual([])
    expect(told(composeChatPrompt({ task: 'chats/3', cwd: '/c' }))).toEqual([])
    expect(told(composePrompt({ config: ConfigSchema.parse({}) }))).toEqual([])
  })

  it('every skill it ships, by its description', () => {
    for (const one of BUILTIN_EXTENSIONS) {
      const pieces = one.harness?.durable
      for (const path of pieces?.plainSkills ?? pieces?.skills ?? []) {
        const text = readFileSync(join(one.root ?? '', path, 'SKILL.md'), 'utf8')
        expect(told(/^description: (.*)$/m.exec(text)?.[1] ?? '')).toEqual([])
      }
    }
  })
})
