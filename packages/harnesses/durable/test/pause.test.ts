import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  MemoryStorage,
  type ToolRegistration,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { pauseExtension } from '../src/pause.ts'
import { textOf } from '../src/signals.ts'

// A pause ends the turn between two rounds: against the real Pi Durable Harness, the call it is
// in runs to its end, the model is not asked again, and the next words carry on from there.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context).catch(() => {})
})

describe('a pause', () => {
  it('lets the call it is in end, asks the model nothing more, and carries on when told to', async () => {
    let pausing = false
    let ended = 0
    const work = defineTool({
      name: 'work',
      description: 'takes a while',
      parameters: { type: 'object', properties: {} },
      replay: 'unsafe',
      execute: async (_args: unknown, _api: unknown, ctx: { abortSignal?: AbortSignal }) => {
        // Told in the middle of the call, which goes on.
        pausing = true
        await new Promise((resolve) => setTimeout(resolve, 20))
        if (!ctx.abortSignal?.aborted) ended += 1
        return { output: [{ type: 'text', text: 'worked' }] }
      },
    } as never) as ToolRegistration
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
    const models = createModels()
    models.setProvider(faux.provider)
    faux.setResponses([
      fauxAssistantMessage(fauxToolCall('work', {}, { id: 'c1' }), { stopReason: 'toolUse' }),
      fauxAssistantMessage(fauxText('carried on')),
    ])
    const registry = createRegistry()
    registry.install(defineExtension({ name: 'work', tools: [work] }))
    registry.install(
      pauseExtension(() => {
        const now = pausing
        pausing = false
        return now
      }),
    )
    const cwd = tmp('tade-durable-pause-')
    const harness = await Harness.open(
      new MemoryStorage(),
      { models, registry, env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }) },
      context,
    )
    opened.push(harness)
    const root = await harness.root(context, {
      agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
    })
    await root.submit({ type: 'input', content: 'do the work' }, context)
    await root.waitForIdle(context)
    expect(ended).toBe(1)
    expect(faux.state.callCount).toBe(1)

    await root.submit({ type: 'input', content: 'keep going' }, context)
    await root.waitForIdle(context)
    expect(faux.state.callCount).toBe(2)
    const view = (await root.watch(context)).value as unknown as {
      entries: readonly { model?: readonly { role?: string; content?: unknown }[] }[]
    }
    const said = view.entries.flatMap((one) =>
      (one.model ?? []).map((each) => textOf(each.content)),
    )
    expect(said).toContain('do the work')
    expect(said.at(-1)).toContain('carried on')
  })
})
