import { join } from 'node:path'
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, fauxText } from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { retuneRoot } from '../src/retune-root.ts'

it('keeps the same Durable root and sends its history to the next provider, not a fresh opening', async () => {
  const cwd = tmp('tade-retune-')
  const first = fauxProvider({ provider: 'first', models: [{ id: 'a', contextWindow: 4000 }] })
  const second = fauxProvider({ provider: 'second', models: [{ id: 'b', contextWindow: 4000 }] })
  const models = createModels()
  models.setProvider(first.provider)
  models.setProvider(second.provider)
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(cwd, 'store.db')),
    {
      models: () => models,
      registry: createRegistry(),
      env: () => new NodeExecutionEnv({ cwd }),
    },
    context,
  )
  try {
    const root = await harness.root(context, {
      agent: { model: { provider: 'first', modelId: 'a' }, instructions: 'Keep working here.' },
    })
    first.setResponses([fauxAssistantMessage(fauxText('saved first answer'))])
    const opening = await root.submit({ type: 'input', content: 'original task' }, context)
    await opening.wait(context)
    const request = {
      operation: 'one',
      deadline: Date.now() + 10_000,
      sessionId: `durable-${root.id}`,
      from: 'first/a',
      fromThinking: 'off',
      provider: 'second',
      id: 'b',
      thinking: null,
      note: 'You were moved to second/b because the task grew.',
    }
    expect(await retuneRoot(root, request, () => false, context)).toBe(false)
    expect(await retuneRoot(root, request, () => true, context)).toBe(true)
    expect((await harness.root(context)).id).toBe(root.id)
    expect((await root.agent(context)).instructions).toContain(request.note)
    const seen: string[] = []
    second.setResponses([
      (answer, _options, _state, model) => {
        expect(model.id).toBe('b')
        seen.push(JSON.stringify(answer.messages))
        return fauxAssistantMessage(fauxText('continued'))
      },
    ])
    const next = await root.submit({ type: 'input', content: 'continue the same task' }, context)
    await next.wait(context)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('original task')
    expect(seen[0]).toContain('saved first answer')
    expect(seen[0]).toContain('continue the same task')
    expect(await retuneRoot(root, request, () => true, context)).toBe(false)
  } finally {
    await harness.close(context)
  }
})
