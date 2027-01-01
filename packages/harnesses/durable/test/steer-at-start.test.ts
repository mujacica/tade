import { mkdirSync } from 'node:fs'
import { connect, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { createModels } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, fauxText } from '@earendil-works/pi-ai/providers/faux'
import { createRegistry, Harness, MemoryStorage } from '@earendil-works/pi-durable'
import { NodeExecutionEnv } from '@earendil-works/pi-durable/env/node'
import { type WorkerCommand, type WorkerSignal, withSkill } from '@tade/harnesses-core'
import { afterEach, describe, expect, it } from 'vitest'
import { tmp } from '../../../../test/fixtures/mkrepo.ts'
import { DurableAdapter, runSocket } from '../src/adapter.ts'
import { Inbox } from '../src/inbox.ts'
import { storePath } from '../src/record.ts'
import { textOf, Watcher } from '../src/signals.ts'
import { DONE, type TadeDoor, tadeTool } from '../src/tools.ts'
import { stored } from './stored.ts'

// A steer that arrives while a durable lane is still opening. Its socket dials Tade first thing,
// and its conversation opens seconds later — fifteen and more while a sign-in is checked — and
// what was said in between was dropped (`if (!root) return`), Tade answered `{ok: true}`, and the
// agent finished its opening without it, twice on 17 December. Held here against the real Pi
// Durable Harness and a real socket: the words wait, arrive after the opening, are told back as
// received and delivered, and an agent owed them cannot say it is finished.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
const closing: (() => unknown)[] = []
afterEach(async () => {
  for (const one of closing.splice(0)) await one()
  for (const one of opened.splice(0)) await one.close(context)
})

/** Wait for something done in its own time, up to a deadline: never a fixed sleep. */
async function until(what: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!what()) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function conversation(answers: number) {
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(
    Array.from({ length: answers }, (_, n) => fauxAssistantMessage(fauxText(`answer ${n}`))),
  )
  const cwd = tmp('tade-durable-steer-')
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      models,
      registry: createRegistry(),
      env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }),
    },
    context,
  )
  opened.push(harness)
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
  })
  return { harness, root }
}

/** What the user said in the conversation, in order. */
async function userWords(root: Awaited<ReturnType<typeof conversation>>['root']) {
  const watch = await root.watch(context)
  const view = watch.value as unknown as {
    entries: readonly { model?: readonly { role?: string; content?: unknown }[] }[]
  }
  return view.entries.flatMap((entry) => {
    const message = entry.model?.[0]
    return message?.role === 'user' ? [textOf(message.content)] : []
  })
}

describe('a steer to a durable agent that is still opening', () => {
  it('is held, said after its opening once the conversation is open, and told back as delivered', async () => {
    const told: string[] = []
    const inbox = new Inbox(
      {
        received: (id, words) => told.push(`received ${id}`, `drawn ${words}`),
        delivered: (id) => told.push(`delivered ${id}`),
        lost: (id, _words, why) => told.push(`lost ${id}: ${why}`),
        unsure: (why) => told.push(`unsure: ${why}`),
      },
      context,
    )
    // Arrives before there is any conversation: the moment that lost it.
    inbox.say('Amir decided: keep us-east-1.', 'steer', 's1')
    // The lane has the words at once, to draw as not read yet, long before the agent reads them.
    expect(told).toEqual(['received s1', 'drawn Amir decided: keep us-east-1.'])
    expect(inbox.waiting()).toEqual(['Amir decided: keep us-east-1.'])
    expect(await inbox.count()).toBe(1)

    const { root } = await conversation(2)
    await root.submit({ type: 'input', content: 'the opening', requestId: 'tade-opening' }, context)
    inbox.open(root)
    // As the lane does: whether it landed is looked at on every view of the conversation.
    const watcher = new Watcher({ now: Date.now })
    let idle = 0
    const watch = await root.watch(context)
    watcher.step(watch.value as never)
    watch.start(async (call) => {
      if (call.kind !== 'value') return
      idle += watcher.step(call.value as never).said.filter((one) => one.type === 'idle').length
      void inbox.look()
    })
    await until(() => told.includes('delivered s1'))
    expect(await inbox.count()).toBe(0)
    // Both answered: the opening's turn, and the steer's in it or after it.
    await until(() => idle > 0 && !watcher.working)
    const said = await userWords(root)
    expect(said).toContain('Amir decided: keep us-east-1.')
    // After its opening, never ahead of it.
    expect(said.indexOf('the opening')).toBeLessThan(said.indexOf('Amir decided: keep us-east-1.'))
  })

  it('cannot be finished while it is owed words it has not read', async () => {
    const finished: string[] = []
    let owed = 1
    const door: TadeDoor = {
      connected: () => true,
      call: async () => ({ ok: true, text: '' }),
      done: (summary) => void finished.push(summary),
      owed: async () => owed,
    }
    const tool = tadeTool(DONE, door) as unknown as {
      execute: (args: unknown, api: unknown, ctx: { abortSignal?: AbortSignal }) => Promise<unknown>
    }
    const refused = (await tool.execute({ summary: 'done' }, {}, {})) as {
      isError?: boolean
      output: { text: string }[]
    }
    expect(refused.isError).toBe(true)
    expect(refused.output[0]?.text).toContain('not read')
    expect(finished).toEqual([])
    owed = 0
    await tool.execute({ summary: 'done' }, {}, {})
    expect(finished).toEqual(['done'])
  })
})

/** The lane's end of a run's socket, played by hand: what it is sent, and what it says. */
async function lane(path: string) {
  const heard: WorkerCommand[] = []
  const socket: Socket = await new Promise((resolve, reject) => {
    const one = connect(path, () => resolve(one))
    one.on('error', reject)
  })
  closing.push(() => socket.destroy())
  let buffer = ''
  socket.setEncoding('utf8')
  socket.on('data', (chunk: string) => {
    buffer += chunk
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      heard.push(JSON.parse(buffer.slice(0, end)))
      buffer = buffer.slice(end + 1)
    }
  })
  const say = (signal: Record<string, unknown>) =>
    socket.write(`${JSON.stringify({ run: 't/agent', at: Date.now(), ...signal })}\n`)
  return { heard, say }
}

describe('the durable adapter steering a lane', () => {
  async function supervised(receivedMs?: number) {
    const runDir = tmp('tade-durable-steer-run-')
    const adapter = new DurableAdapter({
      runDir,
      home: tmp('tade-steer-home-'),
      ...(receivedMs ? { receivedMs } : {}),
    })
    closing.push(() => adapter.shutdown())
    const signals: WorkerSignal[] = []
    adapter.onSignal('t/agent', (signal) => signals.push(signal))
    await adapter.supervise({ run: 't/agent', task: 't' as never, cwd: runDir, prompt: '' })
    return { adapter, signals, path: runSocket(runDir, 't/agent'), runDir }
  }

  it('holds a steer sent before its lane connected, and settles it once the lane has it', async () => {
    const { adapter, path } = await supervised()
    let settled = false
    const steering = adapter.steer('t/agent', 'read this first').then(() => {
      settled = true
    })
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    await until(() => end.heard.length > 0)
    const sent = end.heard[0] as Extract<WorkerCommand, { type: 'steer' }>
    expect(sent).toMatchObject({ type: 'steer', message: 'read this first' })
    expect(settled).toBe(false)
    end.say({ type: 'received', id: sent.id })
    await steering
    // Received, not read: owed until it is in the conversation.
    expect(adapter.unread('t/agent')).toBe(1)
    end.say({ type: 'delivered', id: sent.id, words: 'read this first' })
    await until(() => adapter.unread('t/agent') === 0)
  })

  it('reads a steer the store shows in the conversation after its delivered signal was missed', async () => {
    const { adapter, path, runDir } = await supervised()
    const steering = adapter.steer('t/agent', 'read this first')
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    await until(() => end.heard.length === 1)
    const sent = end.heard[0] as Extract<WorkerCommand, { type: 'steer' }>
    if (!sent.id) throw new Error('the steer had no id')
    end.say({ type: 'received', id: sent.id })
    await steering
    expect(adapter.unread('t/agent')).toBe(1)

    // The agent host was handed on before it could say `delivered`. Its replacement did not hold
    // the inbox entry, but Pi Durable committed the same request into the conversation.
    const store = storePath(runDir, 't')
    mkdirSync(dirname(store), { recursive: true })
    const conversation = await stored(store, runDir, [fauxAssistantMessage(fauxText('answer'))])
    closing.push(conversation.close)
    const submission = await conversation.root.submit(
      { type: 'input', content: 'read this first', requestId: `tade-${sent.id}` },
      context,
    )
    await submission.wait(context)
    expect(adapter.unread('t/agent')).toBe(0)

    // Reconciling one delivered steer does not clear another the store has not received.
    const pending = adapter.steer('t/agent', 'still queued')
    await until(() => end.heard.length === 2)
    const next = end.heard[1] as Extract<WorkerCommand, { type: 'steer' }>
    end.say({ type: 'received', id: next.id })
    await pending
    expect(adapter.unread('t/agent')).toBe(1)
  })

  it('says a steer to be read now as one, and a plain one without it', async () => {
    const { adapter, path } = await supervised()
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    const plain = adapter.steer('t/agent', 'when you get to it')
    const now = adapter.steer('t/agent', 'stop and read this', { now: true })
    await until(() => end.heard.length === 2)
    const [first, second] = end.heard as Extract<WorkerCommand, { type: 'steer' }>[]
    expect(first).toMatchObject({ type: 'steer', message: 'when you get to it' })
    expect(first?.now).toBeUndefined()
    expect(second).toMatchObject({ type: 'steer', message: 'stop and read this', now: true })
    for (const one of [first, second]) end.say({ type: 'received', id: one?.id })
    await Promise.all([plain, now])
  })

  it('says news that answers nothing as such, so a question goes on waiting', async () => {
    const { adapter, path } = await supervised()
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    const news = adapter.steer('t/agent', 'HEAD moved', { aside: true })
    await until(() => end.heard.length === 1)
    const sent = end.heard[0] as Extract<WorkerCommand, { type: 'steer' }>
    expect(sent).toMatchObject({ type: 'steer', message: 'HEAD moved', aside: true })
    end.say({ type: 'received', id: sent.id })
    await news
  })

  it('tells its lane to hurry, and a steer it still holds goes as one to be read now', async () => {
    const { adapter, path } = await supervised()
    const held = adapter.steer('t/agent', 'when you get to it')
    await adapter.hurry('t/agent')
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    await until(() => end.heard.length === 1)
    const sent = end.heard[0] as Extract<WorkerCommand, { type: 'steer' }>
    expect(sent).toMatchObject({ type: 'steer', message: 'when you get to it', now: true })
    end.say({ type: 'received', id: sent.id })
    await held
    await adapter.hurry('t/agent')
    await until(() => end.heard.length === 2)
    expect(end.heard[1]).toEqual({ type: 'hurry' })
  })

  it('sends a skill whole under the words that call it', async () => {
    const { adapter, path } = await supervised()
    const skill = { name: 'deploy', path: '/s/deploy/SKILL.md', text: 'Run it.' }
    const said = adapter.steer('t/agent', '/deploy the site', { skill })
    const end = await lane(path)
    end.say({ type: 'received', id: null })
    await until(() => end.heard.length === 1)
    const sent = end.heard[0] as Extract<WorkerCommand, { type: 'steer' }>
    expect(sent.message).toBe(withSkill('/deploy the site', skill))
    end.say({ type: 'received', id: sent.id })
    await said
    // What is still owed is told back as the person said it.
    expect(adapter.takeUnsent('t/agent')).toEqual([{ words: '/deploy the site', typed: true }])
  })

  it('throws rather than answering ok when its lane never has the words', async () => {
    const { adapter } = await supervised(200)
    await expect(adapter.steer('t/agent', 'anyone there?')).rejects.toThrow(/did not connect/)
    expect(adapter.unread('t/agent')).toBe(0)
  })
})
