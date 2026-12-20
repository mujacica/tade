import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
} from '@earendil-works/pi-ai/providers/faux'
import { type Conversation, createRegistry, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter } from '../src/adapter.ts'
import { type DurableLaunch, readLaunch } from '../src/launch.ts'
import { openLaunchRoot } from '../src/resume.ts'

// A real store and a faux provider: the model each request actually ran on, across a close and reopen.
const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const harness of opened.splice(0)) await harness.close(context)
})

async function open(launch: DurableLaunch, cwd: string, models: ReturnType<typeof createModels>) {
  const harness = await Harness.open(
    await openNodeSqliteStorage(launch.store),
    {
      models: () => models,
      registry: createRegistry(),
      env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }),
    },
    context,
  )
  opened.push(harness)
  return harness
}

async function turn(root: Conversation, words: string): Promise<void> {
  const submission = await root.submit({ type: 'input', content: words }, context)
  await submission.wait(context)
}

describe('the model a restarted durable agent was given', () => {
  it('wins from the first resumed turn and does not flip back', async () => {
    const cwd = tmp('tade-resume-model-cwd-')
    const adapter = new DurableAdapter({ runDir: tmp('tade-resume-model-run-') })
    const launch = (model?: string): DurableLaunch =>
      readLaunch(
        adapter.launchSpec({
          run: 'tade/resume/agent',
          task: 'tade/resume',
          cwd,
          prompt: '',
          ...(model ? { model: { provider: 'faux', id: model } } : {}),
        }).args[1] as string,
      )
    const faux = fauxProvider({
      provider: 'faux',
      models: [
        { id: 'a', contextWindow: 1000 },
        { id: 'b', contextWindow: 1000 },
      ],
    })
    const models = createModels()
    models.setProvider(faux.provider)
    const seen: string[] = []
    const answer = (text: string): FauxResponseFactory => {
      return (_context, _options, _state, model) => {
        seen.push(model.id)
        return fauxAssistantMessage(fauxText(text))
      }
    }

    faux.setResponses([answer('first')])
    const firstLaunch = launch('a')
    const first = await open(firstLaunch, cwd, models)
    const firstRoot = await openLaunchRoot(first, firstLaunch, cwd, context)
    await turn(firstRoot, 'first')
    expect(seen).toEqual(['a'])
    await first.close(context)
    opened.splice(opened.indexOf(first), 1)

    // The second launch names B. `root()` alone would leave this existing root on A.
    faux.setResponses([answer('second'), answer('third')])
    const secondLaunch = launch('b')
    expect(secondLaunch.modelGiven).toBe(true)
    const second = await open(secondLaunch, cwd, models)
    // A launch written before `modelGiven` existed names B outright, with no family.
    const legacyLaunch = { ...secondLaunch, modelGiven: undefined }
    const secondRoot = await openLaunchRoot(second, legacyLaunch, cwd, context)
    expect((await secondRoot.agent(context)).model).toMatchObject({
      provider: 'faux',
      modelId: 'b',
    })
    second.resume()
    await turn(secondRoot, 'second')
    await turn(secondRoot, 'third')
    expect(seen).toEqual(['a', 'b', 'b'])
    await second.close(context)
    opened.splice(opened.indexOf(second), 1)

    // A launch with no model given leaves the resumed session alone, rather than
    // replacing B with the default family the adapter would choose for a new root.
    faux.setResponses([answer('fourth')])
    const fourthLaunch = launch()
    expect(fourthLaunch.modelGiven).toBe(false)
    const fourth = await open(fourthLaunch, cwd, models)
    const fourthRoot = await openLaunchRoot(fourth, fourthLaunch, cwd, context)
    expect((await fourthRoot.agent(context)).model).toMatchObject({
      provider: 'faux',
      modelId: 'b',
    })
    fourth.resume()
    await turn(fourthRoot, 'fourth')
    expect(seen).toEqual(['a', 'b', 'b', 'b'])
  })
})
