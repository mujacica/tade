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
import { Inbox, idOfRequest, requestOf } from '../src/inbox.ts'
import { LaneInput } from '../src/input.ts'
import { textOf } from '../src/signals.ts'
import { sendsNow } from '../src/terminal.ts'

// Words a person wants read now. A steer waits in Pi Durable's inbox for the turn's next boundary,
// and a tool that runs for minutes — a test suite, a build — is no boundary until it ends: the
// words sat unread behind it. ctrl+enter (ctrl+s anywhere) stops the turn as Escape does and says
// them at once. Held here against the real Pi Durable Harness, with a tool that runs until it is
// stopped: the words are read before it would ever have ended, and what else was owed comes after.

const context = BACKGROUND_CONTEXT
const opened: Harness[] = []
afterEach(async () => {
  for (const one of opened.splice(0)) await one.close(context).catch(() => {})
})

/** Wait for something done in its own time, up to a deadline: never a fixed sleep. */
async function until(what: () => boolean | Promise<boolean>, ms = 10_000): Promise<void> {
  const end = Date.now() + ms
  while (!(await what())) {
    if (Date.now() > end) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

/** A tool that runs until its turn is stopped: a suite that would take minutes. */
function forever(started: { now: boolean }): ToolRegistration {
  return defineTool({
    name: 'forever',
    description: 'runs until stopped',
    parameters: { type: 'object', properties: {} },
    replay: 'unsafe',
    execute: (_args: unknown, _api: unknown, ctx: { abortSignal?: AbortSignal }) =>
      new Promise((resolve) => {
        started.now = true
        ctx.abortSignal?.addEventListener('abort', () =>
          resolve({ output: [{ type: 'text', text: 'stopped' }], isError: true }),
        )
      }),
  } as never) as ToolRegistration
}

async function busy() {
  const started = { now: false }
  const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('forever', {}, { id: 'c1' }), { stopReason: 'toolUse' }),
    ...Array.from({ length: 6 }, (_, n) => fauxAssistantMessage(fauxText(`answer ${n}`))),
  ])
  const registry = createRegistry()
  registry.install(defineExtension({ name: 'held', tools: [forever(started)] }))
  const cwd = tmp('tade-durable-now-')
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry, env: ({ cwd: at }) => new NodeExecutionEnv({ cwd: at ?? cwd }) },
    context,
  )
  opened.push(harness)
  const root = await harness.root(context, {
    agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
  })
  await root.submit({ type: 'input', content: 'run the suite' }, context)
  await until(() => started.now)
  return { root, harness }
}

type Root = Awaited<ReturnType<typeof busy>>['root']

/** What the user said in the conversation, in order. */
async function userWords(root: Root): Promise<string[]> {
  const watch = await root.watch(context)
  const view = watch.value as unknown as {
    entries: readonly { model?: readonly { role?: string; content?: unknown }[] }[]
  }
  return view.entries.flatMap((entry) => {
    const message = entry.model?.[0]
    return message?.role === 'user' ? [textOf(message.content)] : []
  })
}

/** As the lane does: whether words landed is looked at on every view of the conversation. */
function looking(one: Inbox, root: Root): void {
  void root.watch(context).then((watch) =>
    watch.start(async (call) => {
      if (call.kind === 'value') void one.look()
    }),
  )
}

function inbox(harness: Harness | null = null) {
  const told: string[] = []
  const one = new Inbox(
    {
      received: (id) => told.push(`received ${id}`),
      delivered: (id) => told.push(`delivered ${id}`),
      lost: (id, _words, why) => told.push(`lost ${id}: ${why}`),
      unsure: (why) => told.push(`unsure: ${why}`),
    },
    context,
    (submission) => requestOf(harness, submission),
  )
  return { one, told }
}

describe('the key that sends what is typed now', () => {
  it('is ctrl+enter where the terminal tells it from enter, and ctrl+s in every terminal', () => {
    // The kitty protocol, which Tade's window hands a lane; xterm's modifyOtherKeys.
    expect(sendsNow('\x1b[13;5u')).toBe(true)
    expect(sendsNow('\x1b[27;5;13~')).toBe(true)
    // Where ctrl+enter is only enter, ctrl+s: raw, and as kitty spells it.
    expect(sendsNow('\x13')).toBe(true)
    expect(sendsNow('\x1b[115;5u')).toBe(true)
    // Enter, shift+enter and alt+enter stay what they were.
    for (const key of ['\r', '\x1b[13;2u', '\x1b\r', 's']) expect(sendsNow(key)).toBe(false)
  })

  it('takes what is typed out of the box whole, pastes and all, and leaves an empty box alone', () => {
    const sent: string[] = []
    const input = new LaneInput(
      () => 30,
      (text) => sent.push(text),
    )
    expect(input.take()).toBeNull()
    for (const ch of 'stop, ') input.key(ch)
    input.paste(Array.from({ length: 20 }, (_, n) => `line ${n}`).join('\n'))
    const taken = input.take()
    expect(taken).toContain('stop, line 0')
    expect(taken).toContain('line 19')
    expect(input.empty).toBe(true)
    // Taken, not sent: what the key does with it is the lane's.
    expect(sent).toEqual([])
  })
})

describe('words said now to a durable agent', () => {
  it('stop a turn held in a long tool call and are read at once, where a steer waits behind it', async () => {
    const { root } = await busy()
    const { one, told } = inbox()
    one.open(root)
    looking(one, root)
    one.say('a steer, at the next boundary', 'steer', 'plain')
    await until(async () => (await one.count()) === 1)
    // The tool is no boundary: the plain steer is still waiting, unread.
    expect(await userWords(root)).toEqual(['run the suite'])

    one.now('read this now', 'now')
    await until(() => told.includes('delivered now') && told.includes('delivered plain'))
    await root.waitForIdle(context)
    const said = await userWords(root)
    // Read first, and what was already owed after it, never lost.
    expect(said).toEqual(['run the suite', 'read this now', 'a steer, at the next boundary'])
    expect(told.filter((line) => line.startsWith('lost'))).toEqual([])
    expect(await one.count()).toBe(0)
  })

  it('keep the order of everything else owed', async () => {
    const { root } = await busy()
    const { one, told } = inbox()
    one.open(root)
    looking(one, root)
    one.say('first', 'steer', 'a')
    one.say('second', 'followUp', 'b')
    one.say('third', 'steer', 'c')
    one.now('now', 'n')
    await until(() => ['a', 'b', 'c', 'n'].every((id) => told.includes(`delivered ${id}`)))
    await root.waitForIdle(context)
    const said = await userWords(root)
    expect(said[0]).toBe('run the suite')
    expect(said[1]).toBe('now')
    expect(said.slice(2).sort()).toEqual(['first', 'second', 'third'])
    // First before third, as they came; a follow-up never ahead of the steer before it.
    expect(said.indexOf('first')).toBeLessThan(said.indexOf('third'))
    expect(said.indexOf('first')).toBeLessThan(said.indexOf('second'))
  })

  it('to an agent that is not busy are the same as enter', async () => {
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'm', contextWindow: 10_000 }] })
    const models = createModels()
    models.setProvider(faux.provider)
    faux.setResponses([fauxAssistantMessage(fauxText('ok'))])
    const cwd = tmp('tade-durable-now-idle-')
    const harness = await Harness.open(
      new MemoryStorage(),
      { models, registry: createRegistry(), env: () => new NodeExecutionEnv({ cwd }) },
      context,
    )
    opened.push(harness)
    const root = await harness.root(context, {
      agent: { model: { provider: 'faux', modelId: 'm' }, cwd },
    })
    const { one, told } = inbox()
    one.open(root)
    looking(one, root)
    one.now('hello', 'h')
    await until(() => told.includes('delivered h'))
    await root.waitForIdle(context)
    expect(await userWords(root)).toEqual(['hello'])
    expect(told.filter((line) => line.startsWith('lost') || line.startsWith('unsure'))).toEqual([])
  })

  it('sent with enter and still waiting are read now, once, when hurried', async () => {
    const { root } = await busy()
    const { one, told } = inbox()
    one.open(root)
    looking(one, root)
    one.say('just push', 'steer', 'a')
    one.say('and let CI run it', 'steer', 'b')
    await until(async () => (await one.count()) === 2)
    expect(await userWords(root)).toEqual(['run the suite'])

    expect(one.hurry()).toBe(true)
    await until(() => told.includes('delivered a') && told.includes('delivered b'))
    await root.waitForIdle(context)
    // In the order they came, each once: never twice for being taken back and said again.
    expect(await userWords(root)).toEqual(['run the suite', 'just push', 'and let CI run it'])
    expect(told.filter((line) => line.startsWith('delivered'))).toEqual([
      'delivered a',
      'delivered b',
    ])
    expect(told.filter((line) => line.startsWith('lost'))).toEqual([])
    // Nothing owed now: hurrying does nothing.
    expect(one.hurry()).toBe(false)
  })

  it('with nothing owed leave the turn alone', async () => {
    const { root } = await busy()
    const { one } = inbox()
    one.open(root)
    expect(one.hurry()).toBe(false)
    expect(await userWords(root)).toEqual(['run the suite'])
  })

  it('hurried before the conversation is open stop its turn once it is', async () => {
    const { root } = await busy()
    const { one, told } = inbox()
    one.say('owed', 'steer', 'o')
    expect(one.hurry()).toBe(true)
    one.open(root)
    looking(one, root)
    await until(() => told.includes('delivered o'))
    await root.waitForIdle(context)
    expect(await userWords(root)).toEqual(['run the suite', 'owed'])
  })

  it('stop the turn without losing a steer a host before this one left waiting in the store', async () => {
    // 29 December: a steer was said behind a long `pnpm check`, and the agent host started again
    // on new code 23 s later. The new host's inbox held nothing, while the steer still waited in
    // the store; a steer said now 72 s after stopped the turn, the stop withdrew the old one, and
    // nobody said it again — the agent never read it, and Tade was never told.
    const { root, harness } = await busy()
    await root.submit(
      {
        type: 'input',
        content: 'run full gates in CI only',
        whenBusy: 'steer',
        requestId: 'tade-old',
      },
      context,
    )
    expect(await userWords(root)).toEqual(['run the suite'])
    // The host after it: an inbox that never held the old steer.
    const { one, told } = inbox(harness)
    one.open(root)
    looking(one, root)
    one.now('stop the full run', 'new')
    await until(() => told.includes('delivered new') && told.includes('delivered old'))
    await root.waitForIdle(context)
    const said = await userWords(root)
    // Read now first, then the one left waiting, once each; never lost.
    expect(said).toEqual(['run the suite', 'stop the full run', 'run full gates in CI only'])
    expect(told.filter((line) => line.startsWith('lost'))).toEqual([])
  })

  it("know Tade's words again by the request id they were admitted under", () => {
    expect(idOfRequest('tade-my8nvp8r-0-6ht01m')).toEqual({ id: 'my8nvp8r-0-6ht01m', again: 0 })
    expect(idOfRequest('tade-abc~2')).toEqual({ id: 'abc', again: 2 })
    // An opening is said once by its own id, never again as a steer; anything else is not Tade's.
    expect(idOfRequest('tade-opening-35f14b256d4c547f')).toBeNull()
    expect(idOfRequest(undefined)).toBeNull()
    expect(idOfRequest('person-1')).toBeNull()
  })

  it('said before the conversation is open go first once it is', async () => {
    const { root } = await busy()
    const { one, told } = inbox()
    one.say('owed', 'steer', 'o')
    one.now('first of all', 'f')
    one.open(root)
    looking(one, root)
    await until(() => told.includes('delivered f') && told.includes('delivered o'))
    await root.waitForIdle(context)
    const said = await userWords(root)
    expect(said.indexOf('first of all')).toBeLessThan(said.indexOf('owed'))
  })
})
