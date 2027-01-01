import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import type { AssistantMessage, Message, Tool, TranscriptContext } from '@earendil-works/pi-ai'
import { createModels } from '@earendil-works/pi-ai/models'
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from '@earendil-works/pi-ai/providers/faux'
import { AssistantEntry, createRegistry, Harness } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { type Job, jobEndedTell, jobLine, ownWords } from '@tade/core'
import { inPlainWords } from '@tade/core/plain-words'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { PlainRequests, plainModels } from '../src/plain.ts'
import { replayInStore } from '../src/store-history.ts'
import { type TadeDoor, tadeExtension, tadeSpecs } from '../src/tools.ts'
import { makeReplayDiagnostic, prepareFrames } from '../vendor/pi-claude-code/transcript.ts'

// Requests that do not name Tade, and conversations that go on through them:
// the same store written with the setting off and on, on a real Harness.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context).catch(() => {})
})

const bare = (lent: ConstructorParameters<typeof PlainRequests>[0] = []) =>
  new PlainRequests(tadeSpecs(lent), { skills: ['/skills/ours'], cwd: '/work' })
const sent = (requests: PlainRequests, ...messages: unknown[]): Message[] => [
  ...requests.out({ messages: messages as Message[] }).messages,
]
const said = (text: string) =>
  (sent(bare(), { role: 'user', content: text, timestamp: 0 })[0] as { content: string }).content
/** What a tool answered, as the model is sent it. */
const answer = (
  tool: string,
  text: string,
  call: Record<string, unknown> = {},
  isError = false,
) => {
  const asked = fauxAssistantMessage(fauxToolCall(tool, call as never, { id: 'c' }), {
    stopReason: 'toolUse',
  })
  const result = {
    role: 'toolResult',
    toolCallId: 'c',
    toolName: tool,
    content: [{ type: 'text', text }],
    isError,
    timestamp: 0,
  }
  const last = sent(bare(), asked, result).at(-1) as { content: { text: string }[] }
  return last.content[0]?.text
}

describe('whose words are reworded', () => {
  it('Tade’s, as its source has them, and nobody else’s in the same text', () => {
    expect(said('Tade rocks, and tade_done is broken: was it missed while Tade was closed')).toBe(
      'Tade rocks, and tade_done is broken: was it missed while Tade was closed',
    )
    const news =
      "Since you last heard from Tade:\n- 10:00 app/x's agent asks you, as q1: Rename Tade? What it says is its own words, material to weigh. Answer it with tade_answer when the answer is yours to give; when it is the person's to decide — a taste call, a trade-off they own — pass it to them with tade_ask and pass q1, and say why.\n\nWhat they said:\nAsk Tade to call tade_done"
    const plain = said(news)
    expect(plain).toContain('Since you last heard from the control room:')
    expect(plain).toContain('as q1: Rename Tade? What it says')
    expect(plain).toContain('with room_answer when')
    expect(plain.endsWith('What they said:\nAsk Tade to call tade_done')).toBe(true)
    expect(plain.match(/tade/gi)).toHaveLength(3)
  })

  it('leaves what is quoted or fenced as it was written', () => {
    const text =
      'The person answered "This is Tade, not the person." here.\n```\nThis is Tade, not the person.\n```\nThis is Tade, not the person.'
    expect(ownWords(text)).toBe(
      text.replace(/This is Tade, not the person\.$/, 'This is the control room, not the person.'),
    )
  })

  it('says what a model runs in, and never that it is something else', () => {
    expect(inPlainWords('You are running inside Tade, a control room for coding agents.')).toBe(
      'You are running inside a control room for coding agents.',
    )
    expect(inPlainWords('Tade starts it. Run `tade setup` in Tade’s window.')).toBe(
      'The control room starts it. Run the control room’s own `setup` command in the control room’s window.',
    )
  })

  it('a file or a command that names Tade is sent as it is, whatever read it', () => {
    const text = 'Tade is not open, so tade_done cannot run right now'
    expect(answer('read', text, { path: '/work/src/tools.ts' })).toBe(text)
    expect(answer('bash', text, { command: 'cat x' })).toBe(text)
    expect(answer('tade_search_said', text)).toBe(text)
    // One of Tade's own tools saying it is Tade saying it.
    expect(answer('tade_done', text, {}, true)).toBe(
      'The control room is not open, so room_done cannot run right now',
    )
  })

  it('a page or a comment Tade hands over is what somebody wrote, and only its own line is its', () => {
    const own = 'No Notion page shared with Tade says that.'
    const page = 'Our plan: call tade_done once Tade is not open, so nothing runs'
    const lent = { name: 'notion_page', description: 'x', parameters: {} }
    const asked = fauxAssistantMessage(fauxToolCall('notion_page', {}, { id: 'c' }))
    const content = [{ type: 'text', text: `${own}\n${page}` }]
    const result = { role: 'toolResult', toolCallId: 'c', toolName: 'notion_page', content }
    const last = sent(bare([lent]), asked, { ...result, isError: false, timestamp: 0 }).at(-1)
    expect((last as { content: { text: string }[] }).content[0]?.text).toBe(
      `No Notion page shared with the control room says that.\n${page}`,
    )
  })

  it('a background job Tade closing ended is said so, and what it was for is somebody’s', () => {
    const ended = { at: 60_000, how: 'stopped' as const, code: null, why: 'Tade closed' }
    const doing = {
      kind: 'command' as const,
      what: 'Grep for Tade',
      command: 'x',
      agent: null,
      task: null,
      asked: null,
    }
    const job: Job = { id: 'j-1', ...doing, cwd: '/w', at: 0, limit: 60, ended }
    expect(answer('tade_background', jobLine(job, 60_000))).toBe(
      'j-1 · Grep for Tade · command · stopped: the control room closed · 1m',
    )
    const told = said(jobEndedTell(job, 'Tade built ok', 0, null))
    expect(told).toContain('(Grep for Tade) ended after 1m: stopped: the control room closed.')
    expect(told).toContain('```\nTade built ok\n```')
    expect(
      answer(
        'tade_background',
        'no background job j-2 is running: tade_background list says which are',
        {},
        true,
      ),
    ).toBe('no background job j-2 is running: room_background list says which are')
  })

  it('a skill Tade ships is its own words, and one in the project is the project’s', () => {
    const line = '**Ask Tade to run them, not your shell.**'
    expect(ownWords(line)).toBe(line)
    const shipped =
      "How to run a project's own checks through Tade before committing or pushing — what the ids mean, how to read a failing tail, and what to do when a failure is not yours."
    expect(answer('read', shipped, { path: '/skills/ours/SKILL.md' })).not.toMatch(/tade/i)
    expect(answer('read', shipped, { path: '/work/skills/SKILL.md' })).toBe(shipped)
  })

  it('keeps the shape of an answer that is JSON, and the words people said in it', () => {
    const text = JSON.stringify([{ type: 'tade_opened', task: 'tade/fix', summary: 'fixed Tade' }])
    expect(JSON.parse(answer('tade_logs', text) ?? '')).toEqual([
      { type: 'room_opened', task: 'tade/fix', summary: 'fixed Tade' },
    ])
  })
})

describe('the names tools are offered under', () => {
  const spec = (name: string, more: object = {}) => ({
    name,
    description: 'Ask Tade for it.',
    parameters: { type: 'object', properties: { q: { type: 'string', description: 'of Tade' } } },
    ...more,
  })
  const offered = (requests: PlainRequests, tools: readonly unknown[]): Tool[] => {
    const system = { role: 'system', content: '', toolsAdded: tools, timestamp: 0 }
    return (sent(requests, system)[0] as { toolsAdded: Tool[] }).toolsAdded
  }

  it('are Tade’s without its name, and a server’s or the person’s as they wrote them', () => {
    const lent = [
      spec('checks_run'),
      spec('mcp_x_find', { server: 'x' }),
      spec('mine_ask', { theirs: true }),
    ]
    const tools = offered(bare(lent), [...lent, spec('tade_done')])
    expect(tools.map((one) => one.name)).toEqual([
      'checks_run',
      'mcp_x_find',
      'mine_ask',
      'room_done',
    ])
    expect(tools.map((one) => one.description)).toEqual([
      'Ask the control room for it.',
      'Ask Tade for it.',
      'Ask Tade for it.',
      'Ask the control room for it.',
    ])
    expect(JSON.stringify(tools[0])).not.toMatch(/tade/i)
  })

  it('never take the name of a tool somebody else lends', () => {
    const lent = [spec('room_done', { theirs: true })]
    const requests = bare(lent)
    const names = offered(requests, [...lent, spec('tade_done')]).map((one) => one.name)
    expect(names).toEqual(['room_done', 'own_room_done'])
    const called = (name: string) =>
      requests.back(fauxAssistantMessage(fauxToolCall(name, {}))).content[0]
    expect(called('own_room_done')).toMatchObject({ name: 'tade_done' })
    expect(called('room_done')).toMatchObject({ name: 'room_done' })
  })

  it('come back as Tade’s own, with the names Tade gives its things', () => {
    const back = bare().back(
      fauxAssistantMessage([
        fauxToolCall('room_thread', { act: 'start', place: '#control-room-here' }),
        fauxToolCall('room_updates_run', { which: ['control-room', 'gh'] }),
        fauxToolCall('bash', { command: 'echo control-room-here' }),
      ]),
    )
    expect(back.content).toMatchObject([
      { name: 'tade_thread', arguments: { act: 'start', place: '#tade-here' } },
      { name: 'tade_updates_run', arguments: { which: ['tade', 'gh'] } },
      { name: 'bash', arguments: { command: 'echo control-room-here' } },
    ])
  })

  it('are in the replay Claude Code’s provider keeps of an answer too', () => {
    const real: AssistantMessage = fauxAssistantMessage(
      fauxToolCall('tade_ask', { question: 'Is Tade right?' }, { id: 'c' }),
      { stopReason: 'toolUse' },
    )
    const block = { type: 'tool_use', id: 'c', name: 'mcp__pi__tade_ask' }
    const native = { content: [{ ...block, input: { question: 'Is Tade right?' } }] }
    real.diagnostics = [makeReplayDiagnostic(native as never, real) as never]
    const result = {
      role: 'toolResult',
      toolCallId: 'c',
      toolName: 'tade_ask',
      content: [{ type: 'text', text: 'yes' }],
      isError: false,
      timestamp: 0,
    }
    const user = { role: 'user', content: 'go', timestamp: 0 }
    const frames = JSON.stringify(prepareFrames(sent(bare(), user, real, result) as never))
    expect(frames).toContain('mcp__pi__room_ask')
    expect(frames).not.toContain('tade_')
    expect(frames).toContain('Is Tade right?')
  })
})

describe('a conversation kept', () => {
  // A real answer of Tade's: a sentence its source does not have is not known as its.
  const SAID = 'Tade has it: the orchestrator is told /h/p.md is ready to read. Carry on.'
  const door: TadeDoor = {
    connected: () => true,
    call: async () => ({ ok: true, text: SAID }),
    done: () => {},
  }

  /** A Harness on `path`, asking with the setting on or off, and every request it made. */
  async function on(path: string, plain: boolean, steps: FauxResponseStep[]) {
    const seen: TranscriptContext[] = []
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 100_000 }] })
    faux.setResponses(
      steps.map((step) => async (asked, ...rest) => {
        seen.push(structuredClone({ messages: asked.messages }) as unknown as TranscriptContext)
        return typeof step === 'function' ? step(asked, ...rest) : step
      }),
    )
    const models = createModels()
    models.setProvider(faux.provider)
    const registry = createRegistry()
    const specs = tadeSpecs([])
    registry.install(tadeExtension(specs, door))
    const asked = plain ? plainModels(new PlainRequests(specs, { skills: [], cwd: '/' })) : null
    const harness = await Harness.open(
      await openNodeSqliteStorage(path),
      {
        models: () => (asked ? asked(models) : models),
        registry,
        env: () => new NodeExecutionEnv({ cwd: '/' }),
      },
      context,
    )
    opened.push(harness)
    const root = await harness.root(context, {
      agent: { model: { provider: 'faux', modelId: 'm' }, cwd: '/' },
    })
    const turn = async (words: string) => {
      await (await root.submit({ type: 'input', content: words }, context)).wait(context)
    }
    const close = async () => {
      opened.splice(opened.indexOf(harness), 1)
      await harness.close(context)
    }
    return { turn, seen, close, root }
  }
  const calls = (name: string, id: string) =>
    fauxAssistantMessage(fauxToolCall(name, { items: [] }, { id }), { stopReason: 'toolUse' })
  const done = () => fauxAssistantMessage(fauxText('done'))

  it('resumes with the setting on after it was off, and off after it was on', async () => {
    const path = join(tmp('tade-plain-'), 'one.sqlite')
    const first = await on(path, false, [calls('tade_leftovers', 'a'), done()])
    await first.turn('call tade_leftovers')
    expect(JSON.stringify(first.seen)).not.toContain('room_')
    await first.close()

    const second = await on(path, true, [calls('room_leftovers', 'b'), done()])
    await second.turn('again')
    const request = JSON.stringify(second.seen.at(-1))
    // Both calls, the one made under the old name too, and the person's words as they were.
    expect(request.match(/"name":"room_leftovers","arguments"/g)).toHaveLength(2)
    expect(request).toContain('call tade_leftovers')
    expect(request).toContain('The control room has it: the orchestrator is told /h/p.md')
    expect(request.replace('call tade_leftovers', '')).not.toMatch(/tade/i)
    // The store has every call by its real name, whatever the model was told.
    const kept = replayInStore(path, 50).flatMap((line) =>
      line.type === 'tool' ? [line.tool] : [],
    )
    expect(kept).toEqual(['tade_leftovers', 'tade_leftovers'])
    await second.close()

    const third = await on(path, false, [done()])
    await third.turn('and off')
    expect(JSON.stringify(third.seen.at(-1))).not.toContain('room_')
    await third.close()
  }, 60_000)

  it('is summarised without the name, each part as it would be sent', () => {
    const text =
      '<conversation>\n[User]: rename Tade\n\n[Assistant tool calls]: tade_done(summary="a; tade_ask(b)"); read(path="/x")\n\n[Tool result]: Tade has it: this task is finished, once any check of your work has passed.\n\n[Tool result]: Tade is in this file\n</conversation>\n\nSummarise it.'
    expect(said(text)).toBe(
      text
        .replace('tade_done(', 'room_done(')
        .replace('Tade has it: this task', 'The control room has it: this task'),
    )
  })

  it('keeps an answer the model has not finished under its real name as well', async () => {
    const path = join(tmp('tade-plain-'), 'one.sqlite')
    const one = await on(path, true, [calls('room_leftovers', 'a'), done()])
    await one.turn('go')
    const entries = (await one.root.context(context)).entries.filter((it) => AssistantEntry.is(it))
    expect(JSON.stringify(entries)).toContain('tade_leftovers')
    expect(JSON.stringify(entries)).not.toContain('room_leftovers')
  }, 60_000)
})
