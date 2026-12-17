import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import {
  type Conversation,
  createRegistry,
  type Extension,
  Harness,
  MemoryStorage,
} from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { createCodingTools } from '@earendil-works/pi-durable/tools'
import type { Said } from '@tade/harnesses-acp/client'
import { pictureProcessor } from '@tade/harnesses-core/fit'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { png } from '../../../../test/fixtures/png.ts'
import { type Asked, Decision, gateExtension } from '../src/gate.ts'
import { Watcher } from '../src/signals.ts'
import { type Answer, DONE, type TadeDoor, tadeExtension, tadeSpecs } from '../src/tools.ts'

// A real Pi Durable Harness, in memory, on pi-ai's faux provider: no model, no network, no lane.
// What the lane does with it — the gate, Tade's tools, the signals — held against the real thing.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context)
})

/** Wait for something the harness does in its own time, up to a deadline: never a fixed sleep. */
async function until(what: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function open(
  steps: ReturnType<typeof fauxAssistantMessage>[],
  extensions: Extension[],
  cwd = tmp('tade-durable-work-'),
): Promise<{ harness: Harness; root: Conversation; said: Said[] }> {
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 1000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(steps)
  const registry = createRegistry()
  // As the lane installs them: with the processor that shrinks a picture too large for a model.
  registry.install(createCodingTools({ images: await pictureProcessor() }))
  for (const extension of extensions) registry.install(extension)
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry, env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }) },
    context,
  )
  opened.push(harness)
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
  })
  const watcher = new Watcher({ now: Date.now })
  const said: Said[] = []
  const watch = await root.watch(context)
  watcher.step(watch.value as never)
  watch.start(async (call) => {
    if (call.kind === 'value') said.push(...watcher.step(call.value as never).said)
  })
  return { harness, root, said }
}

const ended = (said: Said[]) => said.some((one) => one.type === 'idle')

/**
 * An answer that calls a tool, as a provider ends one: `toolUse`. pi-ai's faux provider says `stop`
 * unless told, and Pi Durable 1.10.0 runs a round's tools only on `toolUse` (`generation.js`), so
 * a faux call left at `stop` is a final answer whose call never runs — no result, and the turn over.
 */
const calling = (call: ReturnType<typeof fauxToolCall>) =>
  fauxAssistantMessage(call, { stopReason: 'toolUse' })

describe('a durable agent’s turn, as Tade hears it', () => {
  it('says the call it made, what came back and what it answered, then that it is idle', async () => {
    const { root, said } = await open(
      [
        calling(fauxToolCall('bash', { command: 'echo durable' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('It said durable.')),
      ],
      [],
    )
    await root.submit({ type: 'input', content: 'say it' }, context)
    await until(() => ended(said))
    const types = said.map((one) => one.type).filter((type) => type !== 'context')
    expect(types[0]).toBe('turn_started')
    expect(types.slice(-2)).toEqual(['turn_done', 'idle'])
    const call = said.find((one) => one.type === 'tool_call')
    expect(call).toMatchObject({ callId: 'c1', tool: 'bash', input: { command: 'echo durable' } })
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ callId: 'c1', ok: true })
    expect((result as { summary: string }).summary).toContain('durable')
    expect(said).toContainEqual({ type: 'message', text: 'It said durable.' })
    expect(said.find((one) => one.type === 'turn_done')).toMatchObject({ status: 'ok' })
  })
})

describe('a picture larger than a model takes', () => {
  it('is shrunk by read to fit rather than refused, as Claude Code reads it', async () => {
    const cwd = tmp('tade-durable-work-')
    // The size of the screenshot a durable agent could not read: wider than 2000 px.
    writeFileSync(join(cwd, 'shot.png'), png(3384, 222))
    const { root, said } = await open(
      [
        calling(fauxToolCall('read', { path: 'shot.png' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('I see it.')),
      ],
      [],
      cwd,
    )
    await root.submit({ type: 'input', content: 'look' }, context)
    await until(() => ended(said))
    const result = said.find((one) => one.type === 'tool_result') as {
      ok: boolean
      summary: string
    }
    expect(result.ok).toBe(true)
    expect(result.summary).toContain('Read image file [image/png]')
    expect(result.summary).not.toContain('no image processor')
    expect(result.summary).not.toContain('<harness>')
  })
})

describe('the gate', () => {
  function gate(gated: boolean, reachable = true) {
    const asked: Asked[] = []
    return {
      asked,
      extension: gateExtension({
        gated,
        reachable: () => reachable,
        ask: (one) => asked.push(one),
      }),
    }
  }

  it('asks nothing under bypass', async () => {
    const { asked, extension } = gate(false)
    const { root, said } = await open(
      [
        calling(fauxToolCall('bash', { command: 'echo free' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('done')),
      ],
      [extension],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => ended(said))
    expect(asked).toEqual([])
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({ ok: true })
  })

  it('holds a call under policy until Tade allows it, reading back its exact command', async () => {
    const { asked, extension } = gate(true)
    const { harness, root, said } = await open(
      [
        calling(fauxToolCall('bash', { command: 'echo allowed' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('done')),
      ],
      [extension],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => asked.length > 0)
    expect(asked[0]).toMatchObject({ tool: 'bash', summary: 'echo allowed' })
    expect(said.some((one) => one.type === 'tool_result')).toBe(false)
    const one = asked[0] as Asked
    await harness.signal(one.taskId, Decision, one.requestId, { allow: true, reason: '' }, context)
    await until(() => ended(said))
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ ok: true })
    expect((result as { summary: string }).summary).toContain('allowed')
  })

  it('refuses a call Tade refused, with its reason, and the agent carries on', async () => {
    const { asked, extension } = gate(true)
    const { harness, root, said } = await open(
      [
        calling(fauxToolCall('bash', { command: 'rm -rf build' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('I will not.')),
      ],
      [extension],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => asked.length > 0)
    const one = asked[0] as Asked
    await harness.signal(
      one.taskId,
      Decision,
      one.requestId,
      { allow: false, reason: 'not on main' },
      context,
    )
    await until(() => ended(said))
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ ok: false })
    expect((result as { summary: string }).summary).toContain('not on main')
  })

  it('refuses at once under policy when Tade cannot be asked', async () => {
    const { asked, extension } = gate(true, false)
    const { root, said } = await open(
      [
        calling(fauxToolCall('bash', { command: 'echo nope' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('ok')),
      ],
      [extension],
    )
    await root.submit({ type: 'input', content: 'go' }, context)
    await until(() => ended(said))
    expect(asked).toEqual([])
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({ ok: false })
  })
})

describe('Tade’s tools', () => {
  function door(answers: Record<string, Answer>, connected = true) {
    const calls: { name: string; input: Record<string, unknown> }[] = []
    const done: string[] = []
    const one: TadeDoor = {
      connected: () => connected,
      async call(name, input) {
        calls.push({ name, input })
        return answers[name] ?? { ok: false, text: `no ${name}` }
      },
      done: (summary) => done.push(summary),
    }
    return { calls, done, door: one }
  }

  const lent = [
    {
      name: 'checks_run',
      description: 'Run the checks',
      parameters: { type: 'object', properties: { related: { type: 'boolean' } } },
    },
  ]

  it('asks the window for a lent tool and hands the model its answer', async () => {
    const tade = door({ checks_run: { ok: true, text: 'all green' } })
    const { root, said } = await open(
      [
        calling(fauxToolCall('checks_run', { related: true }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('green')),
      ],
      [tadeExtension(tadeSpecs(lent), tade.door)],
    )
    await root.submit({ type: 'input', content: 'check' }, context)
    await until(() => ended(said))
    expect(tade.calls).toEqual([{ name: 'checks_run', input: { related: true } }])
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: true,
      summary: 'all green',
    })
  })

  it('reports what it left before it says it is done', async () => {
    const tade = door({ tade_leftovers: { ok: true, text: 'Taken.' } })
    const leftovers = [
      { title: 'flaky test', where: 'a.test.ts:3', why: 'not mine', sure: 'likely' },
    ]
    const { root, said } = await open(
      [
        calling(fauxToolCall(DONE.name, { summary: 'did it', leftovers }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('bye')),
      ],
      [tadeExtension(tadeSpecs([]), tade.door)],
    )
    await root.submit({ type: 'input', content: 'finish' }, context)
    await until(() => ended(said))
    expect(tade.calls).toEqual([
      { name: 'tade_leftovers', input: { items: leftovers, finishing: true } },
    ])
    expect(tade.done).toEqual(['did it'])
  })

  it('finishes nothing when what it left was refused', async () => {
    const tade = door({ tade_leftovers: { ok: false, text: 'too many' } })
    const leftovers = [{ title: 'x', where: 'y', why: 'z', sure: 'unsure' }]
    const { root, said } = await open(
      [
        calling(fauxToolCall(DONE.name, { summary: 'did it', leftovers }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('oh')),
      ],
      [tadeExtension(tadeSpecs([]), tade.door)],
    )
    await root.submit({ type: 'input', content: 'finish' }, context)
    await until(() => ended(said))
    expect(tade.done).toEqual([])
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ ok: false })
    expect((result as { summary: string }).summary).toContain('Nothing is finished yet')
  })

  it('says it cannot run while Tade is not open, as a failed call', async () => {
    const tade = door({}, false)
    const { root, said } = await open(
      [
        calling(fauxToolCall('checks_run', {}, { id: 'c1' })),
        fauxAssistantMessage(fauxText('later')),
      ],
      [tadeExtension(tadeSpecs(lent), tade.door)],
    )
    await root.submit({ type: 'input', content: 'check' }, context)
    await until(() => ended(said))
    expect(tade.calls).toEqual([])
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({ ok: false })
  })
})
