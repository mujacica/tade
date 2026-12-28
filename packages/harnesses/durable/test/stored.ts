import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { type Conversation, createRegistry, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { createCodingTools } from '@earendil-works/pi-durable/tools'
import { ASK, answerWaiting, askTool, waitingAsk } from '../src/ask.ts'
import { tadeExtension, tadeSpecs } from '../src/tools.ts'

// A durable agent's store, written by a real Pi Durable Harness on pi-ai's faux provider: what the
// agent host writes, with no model, no host and no lane. What the readers are held against.

const context = BACKGROUND_CONTEXT

/** Wait for something the harness does in its own time, up to a deadline: never a fixed sleep. */
export async function until(what: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** An answer that calls a tool, as a provider ends one (`toolUse`), so its call runs. */
export const calling = (call: ReturnType<typeof fauxToolCall>) =>
  fauxAssistantMessage(call, { stopReason: 'toolUse' })

export interface Stored {
  harness: Harness
  root: Conversation
  /** Say something, and wait for its answer to be stored. */
  turn(words: string): Promise<void>
  /** Say something it answers by asking, answer that, and wait for its answer to be stored. */
  asked(words: string, answer: string): Promise<void>
  close(): Promise<void>
}

/**
 * A store at `path` with a Harness on it answering `steps` in order. `slow` streams answers a few
 * characters at a time, committing what is written as it goes, so a reader sees it unfinished.
 */
export async function stored(
  path: string,
  cwd: string,
  steps: FauxResponseStep[],
  opts: { slow?: boolean } = {},
): Promise<Stored> {
  const faux = fauxProvider({
    provider: 'faux',
    models: [{ id: 'm', contextWindow: 100_000 }],
    ...(opts.slow ? { tokensPerSecond: 40, tokenSize: { min: 1, max: 2 } } : {}),
  })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(steps)
  const registry = createRegistry()
  registry.install(createCodingTools())
  // Tade's `tade_ask`, put to a Tade that takes every question, so a store can hold one asked.
  registry.install(
    tadeExtension(
      tadeSpecs([]),
      {
        connected: () => true,
        call: async () => ({ ok: true, text: 'Tade has it.' }),
        done: () => {},
      },
      askTool,
    ),
  )
  const harness = await Harness.open(
    await openNodeSqliteStorage(path),
    {
      models,
      registry,
      env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }),
      // What is being written reaches the file at once, so a reader beside it sees it as it grows.
      settings: { progress: { partialIntervalMs: 10, outputIntervalMs: 10, persistWithinMs: 10 } },
    },
    context,
  )
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
  })
  return {
    harness,
    root,
    async turn(words) {
      const submission = await root.submit({ type: 'input', content: words }, context)
      await submission.wait(context)
    },
    async asked(words, answer) {
      const submission = await root.submit({ type: 'input', content: words }, context)
      await until(async () => (await waitingAsk(harness, root.id, context)) !== null)
      if (!(await answerWaiting(harness, root.id, answer, context))) {
        throw new Error('the question was not waiting')
      }
      await submission.wait(context)
    },
    close: () => harness.close(context),
  }
}

/** One of everything a durable agent's work holds: something sent, a thought, a call and its answer, a reply. */
export function aTurn(id: string, said: string): FauxResponseStep[] {
  return [
    fauxAssistantMessage(
      [
        fauxThinking(`I will check ${id}.`),
        fauxToolCall('bash', { command: `echo ${id}` }, { id }),
      ],
      {
        stopReason: 'toolUse',
      },
    ),
    fauxAssistantMessage(fauxText(said)),
  ]
}

/** A question asked with `tade_ask`, then the answer it was given. */
export function aQuestion(id: string, said: string): FauxResponseStep[] {
  return [
    calling(fauxToolCall(ASK, { question: 'A or B?', options: ['A', 'B'] }, { id })),
    fauxAssistantMessage(fauxText(said)),
  ]
}

/** A call of pi's own `write` of `file`, answered as it worked, then a reply. */
export function aWrite(id: string, file: string): FauxResponseStep[] {
  return [
    calling(fauxToolCall('write', { path: file, content: 'written' }, { id })),
    fauxAssistantMessage(fauxText('Wrote it.')),
  ]
}
