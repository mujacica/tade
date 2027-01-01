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
import { createCodingTools, type ImageProcessor } from '@earendil-works/pi-durable/tools'
import { pictureProcessor } from '@tade/harnesses-core/fit'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { png } from '../../../../test/fixtures/png.ts'
import { type Asked, Decision, gateExtension } from '../src/gate.ts'
import { healingExtension, looksLikeOffered, toolNames } from '../src/heal.ts'
import type { Said } from '../src/said.ts'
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
  /** The coding tools' picture processor: the shared one unless a test breaks it. */
  images?: ImageProcessor,
): Promise<{ harness: Harness; root: Conversation; said: Said[] }> {
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 1000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(steps)
  const registry = createRegistry()
  // As the lane installs them: with the processor that shrinks a picture too large for a model.
  registry.install(createCodingTools({ images: images ?? (await pictureProcessor()) }))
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
    expect(result.summary).toContain('Read image file shot.png [image/png]')
    expect(result.summary).not.toContain('no image processor')
    expect(result.summary).not.toContain('<harness>')
  })
})

describe('a fault of the harness', () => {
  /** A processor that fails every picture, as a worker that died does. */
  const broken: ImageProcessor = {
    prepare: async () => {
      throw new Error('the worker is gone')
    },
  } as unknown as ImageProcessor

  it('is healed in place where a picture can be prepared again, and said as healed', async () => {
    const cwd = tmp('tade-durable-work-')
    writeFileSync(join(cwd, 'shot.png'), png(3384, 222))
    const { root, said } = await open(
      [
        calling(fauxToolCall('read', { path: 'shot.png' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('I see it.')),
      ],
      [healingExtension({ cwd, processor: pictureProcessor })],
      cwd,
      broken,
    )
    await root.submit({ type: 'input', content: 'look' }, context)
    await until(() => ended(said))
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({
      ok: true,
      fault: { kind: 'image_unprepared', healed: true, tool: 'read' },
    })
    expect((result as { summary: string }).summary).toContain('Tade prepared it again')
  })

  it('is declared, not healed, where the picture cannot be prepared at all', async () => {
    const cwd = tmp('tade-durable-work-')
    writeFileSync(join(cwd, 'shot.png'), png(3384, 222))
    const { root, said } = await open(
      [
        calling(fauxToolCall('read', { path: 'shot.png' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('I cannot.')),
      ],
      [healingExtension({ cwd, processor: async () => broken })],
      cwd,
      broken,
    )
    await root.submit({ type: 'input', content: 'look' }, context)
    await until(() => ended(said))
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: false,
      fault: { kind: 'image_unprepared', healed: false, tool: 'read' },
    })
  })

  it("leaves the agent's own failure alone: a path that is not there is no fault", async () => {
    const cwd = tmp('tade-durable-work-')
    const { root, said } = await open(
      [
        calling(fauxToolCall('read', { path: 'nowhere.png' }, { id: 'c1' })),
        calling(fauxToolCall('bash', { command: 'exit 3' }, { id: 'c2' })),
        fauxAssistantMessage(fauxText('Neither worked.')),
      ],
      [healingExtension({ cwd, processor: pictureProcessor })],
      cwd,
    )
    await root.submit({ type: 'input', content: 'look' }, context)
    await until(() => ended(said))
    const results = said.filter((one) => one.type === 'tool_result')
    expect(results).toHaveLength(2)
    for (const one of results) {
      expect(one).toMatchObject({ ok: false })
      expect(one).not.toHaveProperty('fault')
    }
  })

  it('never heals a read Tade’s gate refused', async () => {
    const cwd = tmp('tade-durable-work-')
    writeFileSync(join(cwd, 'shot.png'), png(3384, 222))
    const asked: Asked[] = []
    const { harness, root, said } = await open(
      [
        calling(fauxToolCall('read', { path: 'shot.png' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('Refused.')),
      ],
      [
        gateExtension({ gated: true, reachable: () => true, ask: (one) => asked.push(one) }),
        healingExtension({ cwd, processor: pictureProcessor }),
      ],
      cwd,
    )
    await root.submit({ type: 'input', content: 'look' }, context)
    await until(() => asked.length > 0)
    const one = asked[0] as Asked
    await harness.signal(
      one.taskId,
      Decision,
      one.requestId,
      { allow: false, reason: 'no' },
      context,
    )
    await until(() => ended(said))
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ ok: false })
    expect(result).not.toHaveProperty('fault')
  })

  it('declares a tool the harness could not run as its own fault', async () => {
    const { root, said } = await open(
      [
        calling(fauxToolCall('no_such_tool', {}, { id: 'c1' })),
        fauxAssistantMessage(fauxText('It was not there.')),
      ],
      [],
    )
    await root.submit({ type: 'input', content: 'try' }, context)
    await until(() => ended(said))
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: false,
      fault: { kind: 'tool_unavailable', healed: false, tool: 'no_such_tool' },
    })
  })

  it("is not counted for a name nothing offered that looks like no tool: the model's slip, told the tool to use", async () => {
    const cwd = tmp('tade-durable-work-')
    const registry = createRegistry()
    registry.install(createCodingTools({ images: await pictureProcessor() }))
    const tools = () => toolNames(registry)
    const { root, said } = await open(
      [
        calling(fauxToolCall('python3', { code: 'print(1)' }, { id: 'c1' })),
        calling(fauxToolCall('mcp_pi__bash', { command: 'true' }, { id: 'c2' })),
        fauxAssistantMessage(fauxText('Neither was there.')),
      ],
      [healingExtension({ cwd, processor: pictureProcessor, tools })],
      cwd,
    )
    await root.submit({ type: 'input', content: 'try' }, context)
    await until(() => ended(said))
    const [stray, misspelt] = said.filter((one) => one.type === 'tool_result')
    expect(stray).toMatchObject({ callId: 'c1', ok: false })
    expect(stray).not.toHaveProperty('fault')
    expect((stray as { summary: string }).summary).toContain('call bash with the command')
    // A misspelt offered tool is the harness's to resolve (`piToolName`): still counted.
    expect(misspelt).toMatchObject({
      callId: 'c2',
      ok: false,
      fault: { kind: 'tool_unavailable', healed: false, tool: 'mcp_pi__bash' },
    })
  })

  it('tells a name like an offered tool from one like none', () => {
    const tools = ['read', 'write', 'edit', 'bash', 'checks_run', 'mcp_unsampled_meter_get']
    for (const name of ['mcp_pi__checks_run', 'mcp_pi_read', 'Bash', 'check_run', 'reads'])
      expect(looksLikeOffered(name, tools), name).toBe(true)
    for (const name of ['python3', 'grep', 'ls', 'no_such_tool', 'cat'])
      expect(looksLikeOffered(name, tools), name).toBe(false)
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
      done: (summary) => void done.push(summary),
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
      { name: 'tade_off_main', input: {} },
      { name: 'tade_leftovers', input: { items: leftovers, finishing: true } },
    ])
    expect(tade.done).toEqual(['did it'])
  })

  it('hands the model what saying it is done came to', async () => {
    const tade = door({})
    const held = 'app/a is not finished yet: it is held · done-gate. Tade can overrule it.'
    const { root, said } = await open(
      [
        calling(fauxToolCall(DONE.name, { summary: 'did it' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('held')),
      ],
      [tadeExtension(tadeSpecs([]), { ...tade.door, done: async () => held })],
    )
    await root.submit({ type: 'input', content: 'finish' }, context)
    await until(() => ended(said))
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: true,
      summary: expect.stringContaining('not finished yet'),
    })
  })

  it('finishes nothing while a commit of its own is not on local main, and names it', async () => {
    const off = "local main doesn't have 1a2b3c4d5 (Fix the door)"
    const tade = door({ tade_off_main: { ok: true, text: off } })
    const { root, said } = await open(
      [
        calling(fauxToolCall(DONE.name, { summary: 'did it' }, { id: 'c1' })),
        fauxAssistantMessage(fauxText('oh')),
      ],
      [tadeExtension(tadeSpecs([]), tade.door)],
    )
    await root.submit({ type: 'input', content: 'finish' }, context)
    await until(() => ended(said))
    expect(tade.done).toEqual([])
    const result = said.find((one) => one.type === 'tool_result')
    expect(result).toMatchObject({ ok: false })
    expect((result as { summary: string }).summary).toContain(`Nothing is finished yet: ${off}`)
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
    // Tade's fault, not the agent's: declared as such, so the window is told.
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: false,
      fault: { kind: 'tade_unreachable', healed: false, tool: 'checks_run' },
    })
  })

  it('waits for a dropped link to come back and runs the call once, said as healed', async () => {
    const tade = door({ checks_run: { ok: true, text: 'all green' } }, false)
    let waited = 0
    tade.door.reconnected = async () => {
      waited += 1
      return true
    }
    const { root, said } = await open(
      [
        calling(fauxToolCall('checks_run', {}, { id: 'c1' })),
        fauxAssistantMessage(fauxText('green')),
      ],
      [tadeExtension(tadeSpecs(lent), tade.door)],
    )
    await root.submit({ type: 'input', content: 'check' }, context)
    await until(() => ended(said))
    expect(waited).toBe(1)
    expect(tade.calls).toHaveLength(1)
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: true,
      fault: { kind: 'tade_unreachable', healed: true },
    })
  })

  it('never sends a call again that the link dropped under, and says it as Tade’s', async () => {
    const tade = door({ checks_run: { ok: false, text: 'Tade closed', unreachable: true } })
    const { root, said } = await open(
      [calling(fauxToolCall('checks_run', {}, { id: 'c1' })), fauxAssistantMessage(fauxText('hm'))],
      [tadeExtension(tadeSpecs(lent), tade.door)],
    )
    await root.submit({ type: 'input', content: 'check' }, context)
    await until(() => ended(said))
    expect(tade.calls).toHaveLength(1)
    expect(said.find((one) => one.type === 'tool_result')).toMatchObject({
      ok: false,
      fault: { kind: 'tade_unreachable', healed: false },
    })
  })
})
