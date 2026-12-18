import { existsSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHATS, type TadeEvent, type TaskId } from '@tade/core'
import { type HarnessSession, resumeOffer } from '@tade/harnesses-core'
import { conversationKey } from '@tade/harnesses-durable'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  durableConversation,
  durableLaunchOf,
  durableStoreOf,
  endDurableHost,
} from '../../../test/fixtures/durable.ts'
import { mkrepo, tmp } from '../../../test/fixtures/mkrepo.ts'
import {
  BACKGROUND_ENDED,
  type ClosedChatHost,
  chatCwd,
  chatFromSession,
  chatSessions,
  chatsFrom,
  chatsHeard,
  lostChats,
  openChat,
  reopenChat,
  reopenClosedChat,
} from '../src/chats.ts'
import { terminalsFrom } from '../src/terminals.ts'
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
      name: 'durable 1',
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
        name: 'durable 1',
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
