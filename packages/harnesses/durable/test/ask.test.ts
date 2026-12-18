import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { type Conversation, createRegistry, Harness } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { ASK, answerSaid, answerWaiting, askTool, waitingAsk } from '../src/ask.ts'
import { type Answer, type TadeDoor, tadeExtension, tadeSpecs } from '../src/tools.ts'
import { calling, until } from './stored.ts'

// A durable agent's `tade_ask`: put to Tade, then waiting on a signal until somebody answers it,
// in a real Harness on a SQLite store, so the wait is held against a store opened again too.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context).catch(() => {})
})

function door(answer: Answer = { ok: true, text: 'Tade has it, as q1.' }) {
  const calls: { name: string; input: Record<string, unknown> }[] = []
  const one: TadeDoor = {
    connected: () => true,
    async call(name, input) {
      calls.push({ name, input })
      return answer
    },
    done: () => {},
  }
  return { calls, door: one }
}

async function open(
  path: string,
  steps: FauxResponseStep[],
  tade: TadeDoor,
): Promise<{ harness: Harness; root: Conversation }> {
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(steps)
  const registry = createRegistry()
  registry.install(tadeExtension(tadeSpecs([]), tade, askTool))
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    { models, registry },
    context,
  )
  opened.push(harness)
  const root = await harness.root(context, { agent: { model: { provider: 'faux', modelId: 'm' } } })
  return { harness, root }
}

/** The text of the result its question was given, once there is one. */
async function resultOf(root: Conversation): Promise<{ text: string; isError: boolean } | null> {
  const page = await root.entries({ order: 'descending' }, 50, undefined, context)
  for (const entry of page.items) {
    const message = entry.model?.[0] as
      | {
          role?: string
          toolName?: string
          content?: { type: string; text?: string }[]
          isError?: boolean
        }
      | undefined
    if (message?.role === 'toolResult' && message.toolName === ASK) {
      return {
        text: (message.content ?? []).map((part) => part.text ?? '').join(''),
        isError: message.isError === true,
      }
    }
  }
  return null
}

const asking = (id = 'q') =>
  calling(fauxToolCall(ASK, { question: 'A or B?', options: ['A', 'B'] }, { id }))

describe('a durable agent’s question', () => {
  it('is put to Tade, waits, and is answered by the words said to it, as its result', async () => {
    const path = join(tmp('tade-ask-'), 'a.sqlite')
    const tade = door()
    const { harness, root } = await open(
      path,
      [asking(), fauxAssistantMessage(fauxText('Going with B.'))],
      tade.door,
    )
    const submission = await root.submit({ type: 'input', content: 'decide' }, context)
    await until(async () => (await waitingAsk(harness, root.id, context)) !== null)
    expect(tade.calls).toEqual([{ name: ASK, input: { question: 'A or B?', options: ['A', 'B'] } }])
    // Nothing timed it out: still waiting, still unanswered.
    expect(await resultOf(root)).toBeNull()

    expect(await answerWaiting(harness, root.id, 'B, please', context)).toBe(true)
    await submission.wait(context)
    expect(await resultOf(root)).toEqual({ text: answerSaid('B, please'), isError: false })
    // Answered once: nothing waits now, so the next words are words.
    expect(await waitingAsk(harness, root.id, context)).toBeNull()
    expect(await answerWaiting(harness, root.id, 'and again', context)).toBe(false)
  })

  it('still waits after the store is opened again, as after the host restarted, and is answered there', async () => {
    const path = join(tmp('tade-ask-'), 'a.sqlite')
    const tade = door()
    const first = await open(path, [asking()], tade.door)
    await first.root.submit({ type: 'input', content: 'decide' }, context)
    await until(async () => (await waitingAsk(first.harness, first.root.id, context)) !== null)
    await first.harness.close(context)

    const again = door()
    const second = await open(path, [fauxAssistantMessage(fauxText('A it is.'))], again.door)
    second.harness.resume()
    await until(async () => (await waitingAsk(second.harness, second.root.id, context)) !== null)
    // Not put to Tade a second time: it was put once, and is the same question.
    expect(again.calls).toEqual([])
    expect(await answerWaiting(second.harness, second.root.id, 'A', context)).toBe(true)
    await until(async () => (await resultOf(second.root)) !== null)
    expect(await resultOf(second.root)).toEqual({ text: answerSaid('A'), isError: false })
  })

  it('fails at once, saying why, where Tade refused the question, and nothing waits', async () => {
    const path = join(tmp('tade-ask-'), 'a.sqlite')
    const tade = door({ ok: false, text: 'this is a conversation with the person: ask them here' })
    const { harness, root } = await open(
      path,
      [asking(), fauxAssistantMessage(fauxText('I will ask in words.'))],
      tade.door,
    )
    const submission = await root.submit({ type: 'input', content: 'decide' }, context)
    await submission.wait(context)
    expect(await resultOf(root)).toEqual({
      text: 'this is a conversation with the person: ask them here',
      isError: true,
    })
    expect(await waitingAsk(harness, root.id, context)).toBeNull()
  })

  it('is an ordinary call answered at once where it is not made to wait', async () => {
    const path = join(tmp('tade-ask-'), 'a.sqlite')
    const tade = door()
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
    const models = createModels()
    models.setProvider(faux.provider)
    faux.setResponses([asking(), fauxAssistantMessage(fauxText('ok'))])
    const registry = createRegistry()
    registry.install(tadeExtension(tadeSpecs([]), tade.door))
    const harness = await Harness.open(
      await openNodeSqliteStorage(path),
      { models, registry },
      context,
    )
    opened.push(harness)
    const root = await harness.root(context, {
      agent: { model: { provider: 'faux', modelId: 'm' } },
    })
    const submission = await root.submit({ type: 'input', content: 'decide' }, context)
    await submission.wait(context)
    expect(await resultOf(root)).toEqual({ text: 'Tade has it, as q1.', isError: false })
  })
})
