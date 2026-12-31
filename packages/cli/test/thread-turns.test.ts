import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Heart } from '@tade/app/heart'
import { TADE } from '@tade/core'
import { ExtensionHost } from '@tade/extensions-core'
import { ORCHESTRATOR_RUN } from '@tade/orchestrator'
import type { StatusCollector } from '@tade/status'
import { Workbench } from '@tade/workbench'
import { readThreadWords } from '@tade/workbench/thread-words'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import { FakeAdapter } from '../../workbench/test/workers-harness.ts'
import { type Orchestrating, orchestrating } from '../src/orchestrating.ts'

// What is asked in a thread is answered in that thread, whatever else the
// orchestrator is on: the whole of it as `tade serve` holds it — a heart, the
// orchestrator and its threads — with only its harness scripted, so when a
// turn speaks and ends is what each test says.

/** A look that always knows, and has nothing in it. */
const looking: StatusCollector = {
  id: 'scripted',
  collect: async () => ({ known: false, why: 'the scripted look has nothing to say' }),
  close: async () => {},
}

const opened: Array<() => Promise<unknown>> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const close of opened.splice(0).reverse()) await close().catch(() => {})
})

async function opening() {
  const home = tmp('tade-thread-turns-')
  const configPath = join(home, 'config.yaml')
  writeFileSync(configPath, `projects: { app: { root: ${mkrepo().root} } }\n`)
  const client = await Workbench.open({ home })
  opened.push(() => client.close())
  const adapter = new FakeAdapter()
  adapter.capabilities.mcp = true
  const tools: Orchestrating = await orchestrating({
    client,
    home,
    configPath,
    config: client.config,
    safe: true,
    looking,
    extensions: ExtensionHost.empty(home),
    forExtensions: () => null,
    without: 'needs the window',
    ownTools: false,
    adapter,
  })
  opened.push(async () => {
    for (const one of tools.closes()) await one.close()
  })
  const heart = await Heart.alone({ client, config: client.config, home, cwd: home }, () => {})
  opened.push(() => heart.stop())
  await heart.threads.ready()
  const ready = new Promise<void>((resolve) => {
    const attach = heart.attachThinker.bind(heart)
    heart.attachThinker = (thinker, id) => {
      attach(thinker, id)
      resolve()
    }
  })
  tools.hold(heart)
  tools.start()
  await ready
  const topic = (thread: string) =>
    heart.threads.told(
      'thread_started',
      { thread, home: 'channel:general', title: thread, said: '' },
      'you',
    )
  const say = (text: string) => adapter.emit(ORCHESTRATOR_RUN, { type: 'message', text })
  const idle = () => adapter.emit(ORCHESTRATOR_RUN, { type: 'idle' })
  const asked = () => adapter.prompted.map((one) => one.message)
  const words = async (thread: string) =>
    (await readThreadWords(home, thread)).map((one) => [one.author, one.text])
  return { heart, client, adapter, topic, say, idle, asked, words }
}

describe('what is asked in a thread', () => {
  it('is a turn of its own: two asked back to back are each answered in their own thread (F1)', async () => {
    const { heart, adapter, topic, say, idle, asked, words } = await opening()
    await topic('topic:disk')
    await topic('topic:login')
    const first = heart.threadTalk.typed('topic:disk', '@orch what is eating my disk?')
    await vi.waitFor(() => expect(asked().join()).toContain('eating my disk'))
    const second = heart.threadTalk.typed('topic:login', '@orch login fails on Safari')
    // Its words are in its thread at once, and wait there for the turn before them.
    await vi.waitFor(async () => expect(await words('topic:login')).toHaveLength(1))
    await new Promise((resolve) => setImmediate(resolve))
    expect(adapter.prompted).toHaveLength(1)
    say('Old Docker images.')
    idle()
    await vi.waitFor(() => expect(asked().at(-1)).toContain('login fails on Safari'))
    expect(asked().at(-1)).not.toContain('eating my disk')
    say('The cookie lost SameSite.')
    idle()
    await Promise.all([first, second])
    expect(await words('topic:disk')).toEqual([
      ['you', '@orch what is eating my disk?'],
      ['tade', 'Old Docker images.'],
    ])
    expect(await words('topic:login')).toEqual([
      ['you', '@orch login fails on Safari'],
      ['tade', 'The cookie lost SameSite.'],
    ])
  })

  it('is answered however long that takes, and never with a sentence about waiting (F2)', async () => {
    const { heart, topic, say, idle, asked, words } = await opening()
    await topic('topic:slow')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const asking = heart.threadTalk.typed('topic:slow', '@orch read the whole journal')
    while (!asked().join().includes('read the whole journal'))
      await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(121_000)
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    expect(await words('topic:slow')).toHaveLength(1)
    say('It says 103,000 things.')
    idle()
    await asking
    expect(await words('topic:slow')).toEqual([
      ['you', '@orch read the whole journal'],
      ['tade', 'It says 103,000 things.'],
    ])
  })

  it('says in the thread why nothing was answered, and the next is answered as ever (F8)', async () => {
    const { heart, client, adapter, topic, say, idle, asked, words } = await opening()
    await topic('topic:t')
    const asking = heart.threadTalk.typed('topic:t', '@orch are we done?')
    await vi.waitFor(() => expect(asked()).toHaveLength(1))
    adapter.emit(ORCHESTRATOR_RUN, {
      type: 'turn_done',
      status: 'error',
      reason: 'no_model: Model claude-code/x is not available',
    } as never)
    idle()
    await asking
    const [trouble] = await client.log.read({ types: ['thread_trouble'] })
    expect(trouble?.detail).toMatchObject({
      thread: 'topic:t',
      says: 'Tade could not answer: the model it is set to run on is not one its sign-in can use',
    })
    const again = heart.threadTalk.typed('topic:t', '@orch and now?')
    await vi.waitFor(() => expect(asked()).toHaveLength(2))
    say('Yes.')
    idle()
    await again
    expect((await words('topic:t')).at(-1)).toEqual(['tade', 'Yes.'])
  })

  it('has the work Tade starts while it answers, and nothing it starts after', async () => {
    const { heart, client, topic, say, idle, asked } = await opening()
    await topic('topic:t')
    const make = (slug: string) =>
      client.createTask({ project: 'app', slug, intent: 'fix it', by: 'orchestrator' })
    const asking = heart.threadTalk.typed('topic:t', '@orch login fails, get it fixed')
    await vi.waitFor(() => expect(asked()).toHaveLength(1))
    await make('login')
    say('On it.')
    idle()
    await asking
    await make('later')
    const attached = await client.log.read({ types: ['conversation_attached'] })
    expect(attached.map((one) => [one.task, one.detail.thread, one.detail.place])).toEqual([
      ['app/login', 'topic:t', 'channel:general'],
    ])
    const thread = (await heart.threads.ready()).fold.byKey.get('topic:t')
    expect(thread).toMatchObject({ task: 'app/login', agents: ['app/login'] })
  })

  it('keeps what is typed to Tade meanwhile, and what Tade is told, out of the thread’s turn', async () => {
    const { heart, adapter, topic, say, idle, asked, words } = await opening()
    await topic('topic:t')
    const asking = heart.threadTalk.typed('topic:t', '@orch how far is it?')
    await vi.waitFor(() => expect(asked()).toHaveLength(1))
    const main = heart.orchestrator.ask('open a terminal')
    say('Half way.')
    void heart.orchestrators.tellable(TADE).tell('A watch found a red check.')
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
    expect(adapter.prompted).toHaveLength(1)
    idle()
    await asking
    await vi.waitFor(() => expect(asked().join()).toContain('open a terminal'))
    say('Opened.')
    idle()
    expect(await main).toBe('Opened.')
    await vi.waitFor(() => expect(asked().join()).toContain('A watch found a red check.'))
    expect((await words('topic:t')).map(([, text]) => text)).toEqual([
      '@orch how far is it?',
      'Half way.',
    ])
  })
})
