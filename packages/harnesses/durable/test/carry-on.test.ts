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
