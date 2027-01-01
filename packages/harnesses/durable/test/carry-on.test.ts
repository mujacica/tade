import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { createRegistry, Harness, LiveDoc } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { afterEach, expect, it, vi } from 'vitest'
import { startFakeModel } from '../../../../test/fixtures/fake-model.ts'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { Agent } from '../src/agent.ts'
import { readLaunch } from '../src/launch.ts'

// An agent the host opened again mid-task carries on, whatever route it is on. On 22 December a
// host started again on new code and handed its twenty agents to the next; the Claude ones went on
// and the four on OpenRouter came back idle until somebody said "Continue". Their run had been cut
// off, and the new host resumed it before OpenRouter's catalog had loaded in that process, so it
// ended `no_model` — and nothing told it to go on. Claude Code's provider is there from the first
// instant, so it never met this. Held here with a route that is not Claude's: a pi `models.json`
// endpoint, a real store, the real Agent, and no words from anybody.

const context = BACKGROUND_CONTEXT
afterEach(() => vi.unstubAllEnvs())

async function until(what: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

it('carries on a run a reopen left failed for want of its model, without anybody saying so', async () => {
  const model = await startFakeModel({ finalText: 'carried on' })
  const cwd = tmp('tade-carry-on-')
  const pi = join(cwd, 'pi')
  mkdirSync(pi, { recursive: true })
  vi.stubEnv('PI_CODING_AGENT_DIR', pi)
  vi.stubEnv('PI_OFFLINE', '1')
  const adapter = new DurableAdapter({ home: cwd, runDir: join(cwd, 'runs') })
  const spec = adapter.launchSpec({
    run: 'shop/refund/agent',
    task: 'shop/refund',
    cwd,
    prompt: '',
    model: { provider: 'local', id: 'm' },
  })
  const launch = readLaunch(spec.args[1] as string)

  // The host before: the run under way when it was handed on, resumed where the model was not
  // loaded yet, and ended there `no_model` — the four stores read exactly so.
  mkdirSync(join(cwd, 'runs', 'durable'), { recursive: true })
  const before = await Harness.open(
    await openNodeSqliteStorage(launch.store),
    {
      models: () => createModels(),
      registry: createRegistry(),
      env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }),
    },
    context,
  )
  const root = await before.root(context, {
    agent: { model: { provider: 'local', modelId: 'm' }, cwd },
  })
  before.resume()
  await (await root.submit({ type: 'input', content: 'do the task' }, context)).wait(context)
  expect((await before.snapshot(LiveDoc, root.id, context))?.runFailure?.reason).toBe('no_model')
  await before.close(context)

  // The model is reachable now, as it was a moment later that day.
  writeFileSync(
    join(pi, 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          baseUrl: model.url,
          api: 'openai-completions',
          apiKey: 'local',
          models: [{ id: 'm', contextWindow: 32_768 }],
        },
      },
    }),
  )
  const agent = new Agent({
    launch,
    cwd,
    env: { HOME: cwd, PATH: process.env.PATH ?? '' },
    calls: join(cwd, 'calls'),
    lettingGo: () => false,
    log: () => {},
    onEnded: () => {},
  })
  try {
    await agent.open('')
    await until(() => model.requests.length > 0)
    // Asked on what the cut-off run had, its user's words included: carried on, not started over.
    expect(JSON.stringify(model.requests[0])).toContain('do the task')
  } finally {
    await agent.close()
    await model.close()
  }
})

it('asks the model its opening where a second lane says it while the first is still opening it', async () => {
  // `tade run start` closing: its lane and the window letting go of it both say `open` to the host
  // (`DurableAdapter.detach`). The second came between the conversation being open and its model's
  // provider being loaded, so the opening ended `no_model`, and was never said again.
  const model = await startFakeModel({ finalText: 'on it' })
  const cwd = tmp('tade-told-twice-')
  const pi = join(cwd, 'pi')
  mkdirSync(pi, { recursive: true })
  vi.stubEnv('PI_CODING_AGENT_DIR', pi)
  vi.stubEnv('PI_OFFLINE', '1')
  writeFileSync(
    join(pi, 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          baseUrl: model.url,
          api: 'openai-completions',
          apiKey: 'local',
          models: [{ id: 'm', contextWindow: 32_768 }],
        },
      },
    }),
  )
  const adapter = new DurableAdapter({ home: cwd, runDir: join(cwd, 'runs') })
  const spec = adapter.launchSpec({
    run: 'shop/refund/agent',
    task: 'shop/refund',
    cwd,
    prompt: 'do the task',
    model: { provider: 'local', id: 'm' },
  })
  const agent = new Agent({
    launch: readLaunch(spec.args[1] as string),
    cwd,
    env: { HOME: cwd, PATH: process.env.PATH ?? '' },
    calls: join(cwd, 'calls'),
    lettingGo: () => false,
    log: () => {},
    onEnded: () => {},
  })
  // The second `open`, at the moment that lost it: the conversation there, its provider not yet.
  const inside = agent as unknown as {
    root: { submit(...args: unknown[]): unknown }
    reach(model: unknown): Promise<void>
  }
  const reach = inside.reach.bind(agent)
  let again: Promise<boolean> | null = null
  let tooEarly = 0
  inside.reach = async (ref) => {
    if (!again) {
      // Submitting is the first thing saying it does, so this is known at once, on any machine.
      const submit = vi.spyOn(inside.root, 'submit')
      again = agent.opening('do the task')
      tooEarly = submit.mock.calls.length
      submit.mockRestore()
    }
    await reach(ref)
  }
  try {
    await agent.open('do the task')
    await again
    expect(tooEarly).toBe(0)
    await until(() => model.requests.length > 0)
    await until(() => !agent.working)
    // Said once, whoever said it.
    expect(model.requests).toHaveLength(1)
  } finally {
    await agent.close()
    await model.close()
  }
})
