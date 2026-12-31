import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHATS, placesFrom, type TadeEvent, type TaskId, threadsFrom } from '@tade/core'
import { type HarnessSession, resumeOffer } from '@tade/harnesses-core'
import { conversationKey } from '@tade/harnesses-durable'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  durableConversation,
  durableLaunchOf,
  durableStoreOf,
  endDurableHost,
} from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  BACKGROUND_ENDED,
  bringBackThreadAgent,
  type ClosedChatHost,
  channelSummariesFor,
  chatCwd,
  chatFromSession,
  chatSessions,
  chatsFrom,
  chatsHeard,
  freshThreadAgent,
  lostChats,
  openChat,
  openThreadAgent,
  reopenChat,
  reopenClosedChat,
  STARTED_FRESH,
  stopThreadAgent,
  TOLD_THE_THREAD,
  threadAgentCwdRefused,
  threadAgentIn,
  threadAgentsFrom,
  threadAgentsHeard,
  threadAgentsKnown,
  threadConversationOf,
  threadKnowsOf,
} from '../src/chats.ts'
import { terminalsFrom } from '../src/terminals.ts'
import { readThreadWords, summaryInThread, ThreadWords, threadFile } from '../src/thread-words.ts'
import { Workbench } from '../src/workbench.ts'
import { FakeAdapter } from './workers-harness.ts'

// Chats against a real workbench: a real lane with a real harness in it, no
// model, so one starts and waits. What is tested is the three things a chat
// does that a task's agent does not — where it stands, how it is numbered, and
// what closing one leaves behind — and that none of it disturbs an agent on a
// task beside it.

const INTENT = 'the refund flow double-charges when the webhook retries'

describe('chats', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench
  /**
   * Where the chats these tests open actually stand.
   *
   * Not `homedir()`, which is where a chat opened by a person stands and what
   * `chatCwd` is asserted on below: a suite may not start a real agent in the
   * developer's own home, and one that did would leave its harness's files
   * there. The default is a pure decision and is tested as one.
   */
  let somewhere: string

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-chats-')
    somewhere = tmp('tade-chats-cwd-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9' })
  })

  /**
   * What a chat's Pi Durable store keeps once something was said in it. A chat
   * with no model says nothing, so a test that needs the conversation kept
   * writes it the way the agent host does.
   */
  const said = (task: string, cwd: string, words: string) =>
    durableConversation(home, task, cwd, words)

  /** What a chat's lane was launched on: its launch file. */
  const launchOf = (lane: string) => durableLaunchOf(client.lane(lane as never)?.spec.args ?? [])

  afterEach(async () => {
    // Stopped, not let go of: a window that closes hands its agents to their agent host — and the
    // tests that close one on purpose leave that host holding them, so it is ended too.
    await client.stopEverything().catch(() => {})
    endDurableHost(home)
  })

  it('stands in your home folder when nobody said where', () => {
    // Not a project's checkout, where a stray edit is indistinguishable from
    // somebody's work, and not Tade's own home, which holds every key.
    expect(chatCwd({})).toBe(homedir())
    expect(chatCwd({ cwd: '  ' })).toBe(homedir())
    expect(chatCwd({ cwd: '/tmp/somewhere' })).toBe('/tmp/somewhere')
  })

  it('opens one as a lane with no project', async () => {
    const chat = await openChat(client, { cwd: somewhere })

    expect(chat).toMatchObject({
      id: `${CHATS}/1/agent`,
      task: `${CHATS}/1`,
      // The whole of what makes it reachable from wherever you are standing.
      project: '',
      cwd: somewhere,
      harness: 'durable',
      name: 'chat 1',
    })
    // No worktree was made and nothing was written into a repository: Tade
    // fabricates neither for something that is not work.
    expect(client.lane(chat.id as never)?.spec.cwd).toBe(somewhere)
    // An agent like any other, so its turns are supervised and its spend is
    // journalled under a task that can be added up.
    expect((await client.runs()).map((run) => run.task)).toEqual([`${CHATS}/1`])
    const [started] = await client.events({ types: ['run_started'] })
    expect(started?.task).toBe(`${CHATS}/1`)
  }, 60_000)

  it('starts in a folder when one is asked for, and never guesses a project’s', async () => {
    const chat = await openChat(client, { cwd: repo.root })
    expect(chat.cwd).toBe(repo.root)
    // Still no project: a folder to look at is not a repository to work in.
    expect(chat.project).toBe('')
    expect(chatsFrom(client.lanes())[0]?.project).toBe('')
  }, 60_000)

  it('never gives a closed chat’s number to a new one', async () => {
    const first = await openChat(client, { cwd: somewhere })
    await client.stopAgent(first.task)
    const second = await openChat(client, { cwd: somewhere })

    // A harness names its conversation after the task, so a reused number
    // would not open a new conversation: it would carry the old one on.
    expect(second.task).toBe(`${CHATS}/2`)
    expect(launchOf(second.id).store).not.toBe(durableStoreOf(home, first.task))
  }, 90_000)

  it('leaves the conversation where it was when one is closed', async () => {
    const chat = await openChat(client, { cwd: somewhere })
    const store = launchOf(chat.id).store
    await client.stopAgent(chat.task)
    // What it was told, kept as its store keeps it (a chat with no model says nothing).
    await said(chat.task, somewhere, 'what is in this folder?')

    // The lane is gone and the chat is off the tabs...
    expect(client.lane(chat.id as never)?.alive).toBe(false)
    expect(chatsFrom(client.lanes())).toEqual([])
    // ...and nothing of what was said went with it: the conversation is its
    // store, named after the task, which is still there under the same name.
    expect(store).toBe(durableStoreOf(home, chat.task))
    expect(existsSync(store)).toBe(true)
    expect((await chatSessions(client)).closed.map((one) => one.task)).toEqual([chat.task])
  }, 60_000)

  it('is told it is a chat, and given none of the tools a task’s agent has', async () => {
    const chat = await openChat(client, { cwd: somewhere })
    // A durable lane is told it in its launch file, after its own instructions.
    const line = launchOf(chat.id).instructions
    expect(line).toContain('You have no task and no project')
    // Every tool Tade's extensions hand an agent is about a task's files.
    expect(line).not.toContain('tade_done')
    expect(line).not.toContain('Tade-Task:')
  }, 60_000)

  it('sits beside an agent on a task without either one knowing', async () => {
    const task = await client.createTask({
      project: 'app',
      slug: 'refunds',
      intent: INTENT,
      workspace: 'worktree',
    })
    await client.startAgent({ task: task.id, cwd: task.worktree, prompt: '' })
    const chat = await openChat(client, { cwd: somewhere })
    const terminal = await client.openTerminal({ project: 'app' })

    // Three lanes, and each list keeps to its own kind: a chat is not a
    // terminal and a terminal is not a chat, whatever tab they share.
    expect(chatsFrom(client.lanes()).map((one) => one.id)).toEqual([chat.id])
    expect(terminalsFrom(client.lanes()).map((one) => one.id)).toEqual([terminal.id])
    expect((await client.runs()).map((run) => run.task).sort()).toEqual([
      'app/refunds',
      `${CHATS}/1`,
    ])
    // And the task's own agent still answers to the task: closing the chat
    // takes nothing of its.
    await client.stopAgent(chat.task)
    expect((await client.runs()).map((run) => run.task)).toEqual(['app/refunds'])
  }, 120_000)

  it('brings a closed chat back on the conversation its harness kept, in its own tab', async () => {
    const chat = await openChat(client, { cwd: somewhere })
    const beside = await openChat(client, { cwd: somewhere })
    await client.stopAgent(chat.task)
    await said(chat.task, somewhere, 'research how SA:MP servers sync players')

    const found = await chatSessions(client)
    expect(found.problems).toEqual([])
    expect(found.closed).toMatchObject([
      {
        id: chat.id,
        task: chat.task,
        name: 'chat 1',
        cwd: somewhere,
        harness: 'durable',
        first: 'research how SA:MP servers sync players',
        session: conversationKey(chat.task),
      },
    ])
    expect(found.closed[0]?.closedAt).toEqual(expect.any(Number))

    const back = await reopenClosedChat(client, chat.task)
    // The same chat — its number, its folder, its harness — on the same
    // store, which is what carries the conversation on.
    expect(back.chat).toMatchObject({
      id: chat.id,
      task: chat.task,
      cwd: somewhere,
      harness: 'durable',
    })
    expect(launchOf(chat.id).store).toBe(durableStoreOf(home, chat.task))
    // Its tab goes back where it was — before the chat opened after it — and
    // what it was running in the background is said to have gone with it.
    expect(chatsFrom(client.lanes()).map((one) => one.id)).toEqual([chat.id, beside.id])
    expect(back.said).toBe(BACKGROUND_ENDED)
    // Open again, it is not a closed chat any more.
    expect((await chatSessions(client)).closed).toEqual([])
    await expect(reopenClosedChat(client, chat.task)).rejects.toThrow(/open already/)
  }, 120_000)

  it('refuses a chat whose conversation is gone, and one that never was', async () => {
    const chat = await openChat(client, { cwd: somewhere })
    await client.stopAgent(chat.task)

    // Nothing was ever said in it, so its store holds nothing: not a chat to bring back.
    expect((await chatSessions(client)).closed).toEqual([])
    await expect(reopenClosedChat(client, chat.task)).rejects.toThrow(
      /durable no longer keeps chats\/1's conversation/,
    )
    await expect(reopenClosedChat(client, 'chats/9')).rejects.toThrow(/no chat called chats\/9/)
    await expect(reopenClosedChat(client, 'refunds')).rejects.toThrow(/not a chat/)
  }, 60_000)

  it('keeps the tabs in the order they were first opened when the window brings them back', async () => {
    const first = await openChat(client, { cwd: somewhere })
    const second = await openChat(client, { cwd: somewhere })
    await client.close()
    client = await Workbench.open({ home, version: '9.9.9' })
    const lost = lostChats(client.lanes())
    // Brought back the other way round, as harnesses coming up at once may be.
    for (const lane of [...lost].reverse()) await reopenChat(client, lane)

    expect(chatsFrom(client.lanes()).map((one) => one.id)).toEqual([first.id, second.id])
    expect(chatsFrom(client.lanes()).map((one) => one.openedAt)).toEqual([
      first.openedAt,
      second.openedAt,
    ])
  }, 120_000)

  it('comes back where it stood after the window closed on it', async () => {
    const chat = await openChat(client, { cwd: repo.root })
    await client.close()
    // Reopened over the same home: the lane was alive when the file was last
    // written and is gone now, which is what `lost` means.
    client = await Workbench.open({ home, version: '9.9.9' })
    const lost = lostChats(client.lanes())
    expect(lost.map((lane) => lane.id)).toEqual([chat.id])

    await reopenChat(client, lost[0] as never)
    // The same chat, in the same folder — read off its own stored spec, since
    // a chat has no worktree anything could look up.
    expect(chatsFrom(client.lanes())).toMatchObject([
      { id: chat.id, task: chat.task, cwd: repo.root },
    ])
  }, 120_000)
})

describe('thread agents: here/<topic> (THREADS-FLOW.md §4)', () => {
  let repo: ReturnType<typeof mkrepo>
  let home: string
  let client: Workbench
  /** Where these agents stand: never the developer's own home (see `chats` above). */
  let somewhere: string

  beforeEach(async () => {
    repo = mkrepo()
    home = tmp('tade-thread-agents-')
    somewhere = tmp('tade-thread-agents-cwd-')
    writeFileSync(join(home, 'config.yaml'), `projects:\n  app:\n    root: ${repo.root}\n`)
    client = await Workbench.open({ home, version: '9.9.9' })
  })

  afterEach(async () => {
    await client.stopEverything().catch(() => {})
    endDurableHost(home)
  })

  /** An agent's turn ends having said this last, as its supervisor tells what threads asked. */
  const ends = async (task: string, said: string) => {
    client.threadAsks.ended(task, said)
    await vi.waitFor(async () =>
      expect(await client.log.read({ types: ['said_back'] })).not.toHaveLength(0),
    )
  }

  /** A topic started in `#tade-here`, as the orchestrator or the person starts one. */
  const started = (topic: string, title: string) =>
    client.log.append({
      type: 'thread_started',
      detail: { thread: topic, home: 'channel:tade-here', title, said: title },
    })

  const launchOf = (lane: string) => durableLaunchOf(client.lane(lane as never)?.spec.args ?? [])

  it('starts, stops and brings back an agent by its topic', async () => {
    await started('topic:k7f2', 'Fan noise')
    const agent = await openThreadAgent(client, 'topic:k7f2', { cwd: somewhere })
    expect(agent).toMatchObject({
      id: 'here/k7f2/agent',
      task: 'here/k7f2',
      topic: 'topic:k7f2',
      project: '',
      cwd: somewhere,
    })
    expect(threadAgentsFrom(client.lanes()).map((one) => one.topic)).toEqual(['topic:k7f2'])
    // Its spend and turns are a run like any other agent's, under its own id.
    expect((await client.runs()).map((run) => run.task)).toEqual(['here/k7f2'])
    // Told it has no task, which thread it answers in, and none of a task's tools.
    const told = launchOf(agent.id).instructions
    expect(told).toContain('You have no task and no project')
    expect(told).toContain('the thread “Fan noise” in #general')
    expect(told).not.toContain('tade_done')
    await expect(openThreadAgent(client, 'topic:k7f2', { cwd: somewhere })).rejects.toThrow(
      /running already/,
    )

    await stopThreadAgent(client, 'topic:k7f2')
    expect(threadAgentsFrom(client.lanes())).toEqual([])
    await expect(stopThreadAgent(client, 'topic:k7f2')).rejects.toThrow(/no agent running/)
    expect(threadAgentsHeard(await client.events()).get('topic:k7f2')).toMatchObject({
      task: 'here/k7f2',
      cwd: somewhere,
      closedAt: expect.any(Number),
    })
    // Started again under the same id it would carry its old conversation on as new.
    await expect(openThreadAgent(client, 'topic:k7f2', { cwd: somewhere })).rejects.toThrow(
      /bring it back/,
    )

    await durableConversation(home, 'here/k7f2', somewhere, 'why is the fan going?')
    const heard = threadAgentsHeard(await client.events()).get('topic:k7f2')
    const back = await bringBackThreadAgent(client, 'topic:k7f2')
    expect(back.agent).toMatchObject({ id: agent.id, topic: 'topic:k7f2', cwd: somewhere })
    // Its tab goes back where it was: when its lane first opened, as the journal heard it.
    expect(back.agent.openedAt).toBe(heard?.openedAt)
    expect(back.said).toBe(BACKGROUND_ENDED)
    expect(launchOf(agent.id).store).toBe(durableStoreOf(home, 'here/k7f2'))
    await expect(bringBackThreadAgent(client, 'topic:k7f2')).rejects.toThrow(/running already/)
  }, 180_000)

  it('starts a topic’s agent the first time and brings it back after, whoever asks', async () => {
    await started('topic:c3', 'Disk')
    const first = await threadAgentIn(client, 'topic:c3', { cwd: somewhere })
    expect(first).toMatchObject({ back: false, agent: { task: 'here/c3', cwd: somewhere } })
    expect((await threadAgentsKnown(client)).get('topic:c3')).toMatchObject({ running: true })
    await expect(threadAgentIn(client, 'topic:c3')).rejects.toThrow(/running already/)

    await stopThreadAgent(client, 'topic:c3')
    expect((await threadAgentsKnown(client)).get('topic:c3')).toMatchObject({
      agent: 'here/c3',
      running: false,
      cwd: somewhere,
    })
    await durableConversation(home, 'here/c3', somewhere, 'how full is the disk?')
    const again = await threadAgentIn(client, 'topic:c3')
    expect(again).toMatchObject({ back: true, said: BACKGROUND_ENDED, agent: { task: 'here/c3' } })
  }, 180_000)

  it('refuses a folder inside an open project, and says why', async () => {
    await started('topic:a1', 'Look at the app')
    const inside = join(repo.root, 'src')
    for (const cwd of [repo.root, inside]) {
      await expect(openThreadAgent(client, 'topic:a1', { cwd })).rejects.toThrow(
        /inside the project app .*is a task: make one in app instead/,
      )
    }
    // Nothing was started for it.
    expect(await client.runs()).toEqual([])
    // A folder beside a project, whose name only begins like it, is not in it.
    expect(threadAgentCwdRefused(`${repo.root}-notes`, { app: { root: repo.root } })).toBeNull()
    // Your home holds every project and is in none: the default stays allowed.
    expect(threadAgentCwdRefused(homedir(), { app: { root: repo.root } })).toBeNull()
  })

  it('refuses a key that is no topic, and a topic nobody started', async () => {
    await expect(openThreadAgent(client, 'task:app/x', { cwd: somewhere })).rejects.toThrow(
      /not a thread a person started/,
    )
    await expect(openThreadAgent(client, 'topic:none', { cwd: somewhere })).rejects.toThrow(
      /no thread topic:none was started here/,
    )
    await expect(bringBackThreadAgent(client, 'topic:none')).rejects.toThrow(/never had an agent/)
  })

  it('starts on what its thread runs on: its own choice, else its channel’s, else medium (design §5.1)', async () => {
    writeFileSync(
      join(home, 'config.yaml'),
      [
        'projects:',
        `  app:\n    root: ${repo.root}`,
        'workers:',
        '  routes:\n    default:\n      harness: durable\n      thinking: high',
        '  sizes:',
        '    small: openrouter/mistralai/mistral-5-flash',
        '    medium:\n      model: anthropic/claude-opus-5-5\n      thinking: medium',
        'channels:',
        '  ops:\n    model: small\n    thinking: low',
        '',
      ].join('\n'),
    )
    await client.close()
    client = await Workbench.open({ home, version: '9.9.9' })
    const asked: Parameters<Workbench['startAgent']>[0][] = []
    const watched = Object.assign(Object.create(client) as Workbench, {
      startAgent: (req: Parameters<Workbench['startAgent']>[0]) => {
        asked.push(req)
        return client.startAgent(req)
      },
    })
    // Nothing said: medium, with medium's thinking.
    await started('topic:m1', 'Fan noise')
    await openThreadAgent(watched, 'topic:m1', { cwd: somewhere })
    // In a channel that says small.
    await client.log.append({
      type: 'thread_started',
      detail: { thread: 'topic:m2', home: 'channel:ops', title: 'Disk', said: 'disk' },
    })
    await openThreadAgent(watched, 'topic:m2', { cwd: somewhere })
    // Its own choice over its channel's.
    await client.log.append({
      type: 'thread_started',
      detail: { thread: 'topic:m3', home: 'channel:ops', title: 'Refunds', said: 'refunds' },
    })
    await client.log.append({
      type: 'thread_model',
      detail: { thread: 'topic:m3', model: 'medium', account: '', thinking: 'max' },
    })
    await openThreadAgent(watched, 'topic:m3', { cwd: somewhere })
    expect(asked.map(({ model, thinking, harness }) => ({ model, thinking, harness }))).toEqual([
      {
        harness: 'durable',
        model: { id: 'anthropic/claude-opus-5-5' },
        thinking: 'medium',
      },
      {
        harness: 'durable',
        model: { id: 'openrouter/mistralai/mistral-5-flash' },
        thinking: 'low',
      },
      { harness: 'durable', model: { id: 'anthropic/claude-opus-5-5' }, thinking: 'max' },
    ])
    // What reached its harness is what was asked.
    expect(launchOf('here/m2/agent')).toMatchObject({
      model: { provider: 'openrouter', modelId: 'mistralai/mistral-5-flash' },
      thinking: 'low',
    })
  }, 180_000)

  it('starts again told the thread when its conversation is gone, and says so (design §9.1)', async () => {
    await started('topic:g1', 'Fan noise')
    const agent = await openThreadAgent(client, 'topic:g1', { cwd: somewhere })
    // What was said in its thread: the person's words, and its own reply filed at a turn's end.
    const words = new ThreadWords(home, (input) => client.log.append(input))
    await words.say('topic:g1', 'why is my laptop’s fan going?', { key: 'k1', surface: 'tade' })
    await ends('here/g1', 'mds_stores is reindexing ~/Library.')
    await stopThreadAgent(client, 'topic:g1')
    const asked: Parameters<Workbench['startAgent']>[0][] = []
    const watched = Object.assign(Object.create(client) as Workbench, {
      startAgent: (req: Parameters<Workbench['startAgent']>[0]) => {
        asked.push(req)
        return client.startAgent(req)
      },
    })
    // Its harness keeps nothing of it: never refused, never passed off as the old one.
    const back = await bringBackThreadAgent(watched, 'topic:g1')
    expect(back).toMatchObject({ said: TOLD_THE_THREAD, told: true, agent: { id: agent.id } })
    const told = asked[0]?.prompt ?? ''
    expect(told).toContain('Your earlier conversation in the thread “Fan noise” was not kept')
    expect(told).toContain('the person: why is my laptop’s fan going?')
    expect(told).toContain('agent: mds_stores is reindexing ~/Library.')
    expect(told.indexOf('the person:')).toBeLessThan(told.indexOf('agent: mds_stores'))
    expect(asked[0]).toMatchObject({ worktree: '', extras: {}, cwd: somewhere })
  }, 180_000)

  it('starts fresh told only the thread, its old conversation set aside whole, and says it in what it knows (design §9.2)', async () => {
    await started('topic:f1', 'Fan noise')
    await openThreadAgent(client, 'topic:f1', { cwd: somewhere })
    const words = new ThreadWords(home, (input) => client.log.append(input))
    await words.say('topic:f1', 'why is my laptop’s fan going?', { key: 'k1', surface: 'tade' })
    await ends('here/f1', 'mds_stores is reindexing ~/Library.')
    client.memory.remember('Answer in short sentences.', null, 'you')
    client.memory.remember('About the app only.', 'app', 'you')
    const before = await threadKnowsOf(client, 'topic:f1', client.memory.all())
    expect(before.conversation).toMatchObject({ harness: 'durable', kept: true, told: false })
    expect(before.fresh).toBeNull()
    // Only the notes about everything: a thread is nobody's project (D10).
    expect(before.notes).toEqual([{ text: 'Answer in short sentences.', from: null }])
    await durableConversation(home, 'here/f1', somewhere, 'why is the fan going?')
    const asked: Parameters<Workbench['startAgent']>[0][] = []
    const watched = Object.assign(Object.create(client) as Workbench, {
      startAgent: (req: Parameters<Workbench['startAgent']>[0]) => {
        asked.push(req)
        return client.startAgent(req)
      },
    })
    const done = await freshThreadAgent(watched, 'topic:f1', { why: 'asked', by: 'device d1' })
    expect(done).toMatchObject({ said: STARTED_FRESH, agent: { id: 'here/f1/agent' } })
    // Told the thread so far and nothing of the old conversation, which is kept aside.
    const told = asked[0]?.prompt ?? ''
    expect(told).toContain('the person: why is my laptop’s fan going?')
    expect(told).toContain('agent: mds_stores is reindexing ~/Library.')
    expect(existsSync(durableStoreOf(home, 'here/f1'))).toBe(false)
    const [line] = await client.log.read({ types: ['conversation_unresumable'] })
    expect(line).toMatchObject({
      task: 'here/f1',
      detail: { fresh: 'started', by: 'device d1', kept: expect.any(String) },
    })
    // Its words in the thread are kept.
    expect((await readThreadWords(home, 'topic:f1')).length).toBe(2)
    const after = await threadKnowsOf(client, 'topic:f1', client.memory.all())
    expect(after.conversation).toMatchObject({ told: true, turns: 0 })
    await expect(
      freshThreadAgent(client, 'topic:none', { why: 'asked', by: 'you' }),
    ).rejects.toThrow(/never had an agent/)
  }, 180_000)

  it('files its last words in a turn as a line of its thread, counted as unread (design §4.3)', async () => {
    await started('topic:r1', 'Fan noise')
    await ends('here/r1', 'It was Spotlight.')
    const [back] = await client.log.read({ types: ['said_back'] })
    expect(back).toMatchObject({
      task: null,
      detail: { thread: 'topic:r1', n: 1, author: 'agent', surface: 'tade' },
    })
    expect(back?.detail).not.toHaveProperty('text')
    expect((await readThreadWords(home, 'topic:r1')).map((one) => one.text)).toEqual([
      'It was Spotlight.',
    ])
    const fold = threadsFrom(await client.events(), {
      places: placesFrom(await client.events()),
      now: Date.now(),
    })
    expect(fold.byKey.get('topic:r1')).toMatchObject({ unread: 1, messages: 2 })
    expect(fold.byKey.get('topic:r1')?.lines.at(-1)).toMatchObject({ by: 'agent', kind: 'said' })
    // A task's agent is no thread's: nothing is filed.
    client.threadAsks.ended('app/refunds', 'done')
    await new Promise((resolve) => setImmediate(resolve))
    expect(await client.log.read({ types: ['said_back'] })).toHaveLength(1)
  })

  it('comes back with the window where it stood, as a chat does', async () => {
    await started('topic:b2', 'Downloads')
    const agent = await openThreadAgent(client, 'topic:b2', { cwd: somewhere })
    await client.close()
    client = await Workbench.open({ home, version: '9.9.9' })
    const lost = lostChats(client.lanes())
    expect(lost.map((lane) => lane.id)).toEqual([agent.id])
    await reopenChat(client, lost[0] as never)
    expect(threadAgentsFrom(client.lanes())).toMatchObject([
      { id: agent.id, topic: 'topic:b2', cwd: somewhere },
    ])
  }, 120_000)
})

describe('a thread agent’s conversation, out of the journal (design §9.2)', () => {
  const line = (seq: number, type: string, task: string, detail: Record<string, unknown> = {}) =>
    ({
      seq,
      ts: new Date(Date.UTC(2026, 11, 29, 9, seq)).toISOString(),
      type,
      urgency: 'routine',
      task,
      lane: null,
      run: null,
      detail,
    }) as TadeEvent

  it('counts the turns since it began, and begins again where it was started fresh', () => {
    const events = [
      line(1, 'run_started', 'here/a1', { adapter: 'durable' }),
      line(2, 'turn_done', 'here/a1'),
      line(3, 'turn_done', 'here/b2'),
      line(4, 'turn_done', 'here/a1'),
    ]
    expect(threadConversationOf(events, 'here/a1')).toEqual({
      harness: 'durable',
      told: false,
      turns: 2,
      since: Date.parse(events[0]?.ts ?? ''),
    })
    const fresh = [
      ...events,
      line(5, 'conversation_unresumable', 'here/a1', { fresh: 'started' }),
      line(6, 'run_started', 'here/a1', { adapter: 'durable' }),
      line(7, 'turn_done', 'here/a1'),
    ]
    expect(threadConversationOf(fresh, 'here/a1')).toMatchObject({ told: true, turns: 1 })
    // Offered but not started is not a new conversation.
    const offered = [
      ...events,
      line(5, 'conversation_unresumable', 'here/a1', { fresh: 'offered' }),
    ]
    expect(threadConversationOf(offered, 'here/a1')).toMatchObject({ told: false, turns: 2 })
    expect(threadConversationOf(events, 'here/none')).toBeNull()
  })
})

describe('a channel’s summaries, as a thread agent there is told them (design §9.1)', () => {
  it('reads the newest summarised other threads of its channel from their files, and says one it could not read', async () => {
    const home = tmp('tade-channel-summaries-')
    const lines: TadeEvent[] = []
    let seq = 0
    const add = (type: string, detail: Record<string, unknown>) =>
      lines.push({
        seq: ++seq,
        ts: new Date(Date.UTC(2026, 11, 28, 9, seq)).toISOString(),
        type,
        urgency: 'routine',
        task: null,
        lane: null,
        run: null,
        detail,
      } as TadeEvent)
    const append = async (input: { type: string; detail?: Record<string, unknown> }) => {
      add(input.type, input.detail ?? {})
      return lines.at(-1) as TadeEvent
    }
    for (const [thread, place] of [
      ['topic:me', 'channel:general'],
      ['topic:disk', 'channel:general'],
      ['topic:wifi', 'channel:general'],
      ['topic:ops', 'channel:ops'],
      ['topic:gone', 'channel:general'],
    ] as const)
      add('thread_started', { thread, home: place, title: thread.slice(6), said: 'x', by: 'you' })
    await summaryInThread(home, append as never, 'topic:disk', 'Cleared old DMGs.', 1, {
      author: 'tade',
      surface: 'tade',
    })
    await summaryInThread(home, append as never, 'topic:wifi', 'Router on channel 13.', 2, {
      author: 'tade',
      surface: 'tade',
    })
    await summaryInThread(home, append as never, 'topic:ops', 'Another channel.', 3, {
      author: 'tade',
      surface: 'tade',
    })
    // A summary whose thread's file is not a file: said, and left out.
    add('thread_summary', { thread: 'topic:gone', upTo: 4, n: 1 })
    mkdirSync(threadFile(home, 'topic:gone'), { recursive: true })
    const trouble: string[] = []
    const told = await channelSummariesFor(home, placesFrom(lines), 'topic:me', 5, (thread) =>
      trouble.push(thread),
    )
    expect(told).toEqual([
      { thread: 'topic:wifi', title: 'wifi', summary: 'Router on channel 13.' },
      { thread: 'topic:disk', title: 'disk', summary: 'Cleared old DMGs.' },
    ])
    expect(trouble).toEqual(['topic:gone'])
    // At most `most`, newest summarised first: the one slot is the unreadable one's, left out.
    expect(await channelSummariesFor(home, placesFrom(lines), 'topic:me', 1)).toEqual([])
    expect(await channelSummariesFor(home, placesFrom(lines), 'topic:me', 2)).toEqual([
      { thread: 'topic:wifi', title: 'wifi', summary: 'Router on channel 13.' },
    ])
    expect(await channelSummariesFor(home, placesFrom(lines), 'topic:nobody')).toEqual([])
  })
})

/**
 * A harness that keeps a folder's conversations, whoever started them — as pi
 * and Claude Code did — so one somebody had in a folder can be carried into a
 * new chat there. A durable conversation is a task's and never a folder's, so
 * this is held over a harness that has them.
 */
class ByFolder extends FakeAdapter {
  override readonly capabilities = { ...new FakeAdapter().capabilities, resume: true }
  /** Each folder's conversations: the session, whose task's it is, and what was said first. */
  readonly kept = new Map<string, { id: string; task: string | null; first: string }[]>()

  override launchSpec(spec: { run: string }) {
    return {
      command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 60_000)', spec.run],
      env: {},
    }
  }

  // FakeAdapter's own answers no session at all (`never[]`), so this is the port's, not an override of it.
  // @ts-expect-error a wider answer than the fake's empty list, which is the port's own type
  override async sessions(cwd?: string, tasks?: readonly TaskId[]): Promise<HarnessSession[]> {
    return (this.kept.get(cwd ?? '') ?? [])
      .filter((one) => one.task === null || (tasks ?? []).includes(one.task as TaskId))
      .map((one) => ({ id: one.id, at: 1, first: one.first, task: one.task as TaskId | null }))
  }

  override async carrySession(session?: string, task?: TaskId, cwd?: string): Promise<boolean> {
    const one = this.kept.get(cwd ?? '')?.find((kept) => kept.id === session)
    if (!one || !task) return false
    this.kept.get(cwd ?? '')?.push({ id: `${task}-session`, task, first: one.first })
    return true
  }

  override async hasConversation(task?: string, cwd?: string): Promise<boolean> {
    return (this.kept.get(cwd ?? '') ?? []).some((one) => one.task === task)
  }
}

describe('a folder’s other conversations', () => {
  let client: Workbench
  afterEach(async () => {
    // Stopped, not let go of: a window that closes hands its agents to their agent host.
    await client.stopEverything().catch(() => {})
  })

  it('carries one of a folder’s other conversations into a new chat', async () => {
    const home = tmp('tade-chats-others-')
    const somewhere = tmp('tade-chats-others-cwd-')
    const harness = new ByFolder()
    harness.kept.set(somewhere, [
      { id: '8f1c-theirs', task: null, first: 'tidy my downloads folder' },
    ])
    client = await Workbench.open({
      home,
      version: '9.9.9',
      harnesses: { durable: () => harness },
    })
    const found = await chatSessions(client, { harnesses: ['durable'], folders: [somewhere] })
    expect(found.others).toMatchObject([
      {
        harness: 'durable',
        cwd: somewhere,
        session: '8f1c-theirs',
        first: 'tidy my downloads folder',
      },
    ])

    const opened = await chatFromSession(client, {
      harness: 'durable',
      cwd: somewhere,
      session: '8f1c-theirs',
    })
    expect(opened.chat).toMatchObject({ task: `${CHATS}/1`, cwd: somewhere, harness: 'durable' })
    // A copy under the chat's own name, beside the one it came from.
    expect(harness.kept.get(somewhere)?.map((one) => one.id)).toEqual([
      '8f1c-theirs',
      `${CHATS}/1-session`,
    ])
    // Now it is the chat's, it is no longer somebody else's to offer.
    const after = await chatSessions(client, { harnesses: ['durable'], folders: [somewhere] })
    expect(after.others.map((one) => one.session)).toEqual(['8f1c-theirs'])
    // And one there is not, is said rather than a chat on nothing.
    await expect(
      chatFromSession(client, { harness: 'durable', cwd: somewhere, session: 'gone' }),
    ).rejects.toThrow(/has no conversation gone/)
  }, 60_000)
})

describe('closed chats, as the journal remembers them', () => {
  const at = (minute: number) => `2026-10-16T19:${String(minute).padStart(2, '0')}:00.000Z`
  let seq = 0
  const event = (minute: number, type: string, fields: Partial<TadeEvent> = {}): TadeEvent =>
    ({
      seq: ++seq,
      ts: at(minute),
      type,
      urgency: 'notable',
      task: 'chats/5',
      lane: null,
      run: null,
      detail: {},
      ...fields,
    }) as TadeEvent
  const started = (minute: number) =>
    event(minute, 'run_started', {
      run: 'chats/5/agent',
      detail: { cwd: '/Users/me', adapter: 'claude-code', account: null },
    })
  const opened = (minute: number) =>
    event(minute, 'lane_opened', { lane: 'chats/5/agent', detail: { cwd: '/Users/me' } })

  it('says when each was first opened and when it last stopped', () => {
    const heard = chatsHeard([
      started(2),
      opened(2),
      event(8, 'run_exited', { run: 'chats/5/agent' }),
      event(8, 'lane_closed', { lane: 'chats/5/agent' }),
      // A terminal and a task are not chats.
      event(9, 'lane_opened', { task: 'app/refunds', lane: 'app/refunds/agent' }),
    ])
    expect(heard).toEqual([
      {
        task: 'chats/5',
        harness: 'claude-code',
        account: null,
        cwd: '/Users/me',
        openedAt: Date.parse(at(2)),
        closedAt: Date.parse(at(8)),
      },
    ])
  })

  it('is not closed once it started again, and keeps when it was first opened', () => {
    const heard = chatsHeard([
      started(2),
      opened(2),
      event(8, 'lane_closed', { lane: 'chats/5/agent' }),
      started(20),
      opened(20),
    ])
    expect(heard[0]).toMatchObject({ openedAt: Date.parse(at(2)), closedAt: null })
  })

  it('is refused, in its harness’s own words, where the harness cannot come back to one', async () => {
    const why = 'comes back to a conversation only where the agent offers session/load'
    const host: ClosedChatHost = {
      events: async () => [
        started(2),
        opened(2),
        event(8, 'lane_closed', { lane: 'chats/5/agent' }),
      ],
      lanes: () => [],
      resumeOf: () => resumeOffer({ resume: false, why: { resume: why } }),
      sessionsIn: () => Promise.reject(new Error('a harness that cannot resume is never asked')),
      carrySession: () => Promise.reject(new Error('a harness that cannot resume is never asked')),
      startAgent: () => Promise.reject(new Error('nothing is started')),
    }
    await expect(reopenClosedChat(host, 'chats/5')).rejects.toThrow(
      `chats/5 ran in claude-code, which ${why}`,
    )
    // And it is never offered: nothing guesses that it might come back.
    expect(
      await chatSessions(host, { harnesses: ['claude-code'], folders: ['/Users/me'] }),
    ).toEqual({
      closed: [],
      others: [],
      problems: [],
    })
  })

  it('says which harness could not be read, rather than offering nothing', async () => {
    const host: ClosedChatHost = {
      events: async () => [
        started(2),
        opened(2),
        event(8, 'lane_closed', { lane: 'chats/5/agent' }),
      ],
      lanes: () => [],
      resumeOf: () => resumeOffer({ resume: true, why: {} }),
      sessionsIn: () => Promise.reject(new Error('EACCES: permission denied')),
      carrySession: async () => false,
      startAgent: () => Promise.reject(new Error('nothing is started')),
    }
    const found = await chatSessions(host)
    expect(found.closed).toEqual([])
    expect(found.problems).toEqual([
      "could not read claude-code's conversations in /Users/me: EACCES: permission denied",
    ])
    await expect(
      chatFromSession(host, { harness: 'claude-code', cwd: '/Users/me', session: 'x' }),
    ).rejects.toThrow('claude-code has no conversation x in /Users/me')
  })
})
