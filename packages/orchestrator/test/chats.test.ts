import { homedir } from 'node:os'
import { join } from 'node:path'
import { CHATS, ConfigSchema, type TadeEvent } from '@tade/core'
import { type HarnessSession, resumeOffer } from '@tade/harnesses-core'
import { BACKGROUND_ENDED, type LaneRecord, type Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { ThreadListed } from '../src/host-threads.ts'
import { ToolHost } from '../src/tool-host.ts'

// What the orchestrator's chat tools do now that chats are threads
// (THREADS-FLOW.md §4.7, D4): for one release `tade_chat_*` are aliases that
// call what `tade_thread` and `tade_threads` call and say "this is a thread
// now", and a chat from before threads (`chats/<n>`) can still be listed and
// brought back by its own id.
//
// Both ends are real — its own tools, over a real socket, to a real `ToolHost`
// — and only the workbench and the window's threads are scripted, so what is
// asserted is the whole path an old "give me an agent" call takes.

interface Tool {
  name: string
  run(params: Record<string, unknown>, callId: string, ctx: unknown): Promise<unknown>
}

/** A lane as the registry keeps one, as thin as `chatsFrom` reads it. */
function lane(over: Partial<LaneRecord> & { id: string }): LaneRecord {
  return {
    task: over.id.split('/').slice(0, 2).join('/'),
    kind: 'agent',
    spec: { id: over.id, cwd: '/somewhere', command: 'pi', args: [] },
    pid: 101,
    startedAt: 1,
    title: over.id,
    alive: true,
    exitCode: null,
    lastOutputAt: null,
    ...over,
  } as LaneRecord
}

describe('the orchestrator’s chat tools, now threads', () => {
  let host: ToolHost | null = null
  const started: Record<string, unknown>[] = []
  const steered: string[] = []
  const stopped: string[] = []
  let open: LaneRecord[] = []
  /** What the journal says of chats, and what each harness says it kept. */
  let heard: TadeEvent[] = []
  let kept: HarnessSession[] = []
  const resumes: Record<string, boolean> = {
    durable: true,
    pi: true,
    'claude-code': true,
    acp: false,
  }
  /** What the window's threads were asked to do, and what they list. */
  const acted: Record<string, unknown>[] = []
  let listed: ThreadListed[] = []

  const tade = {
    config: ConfigSchema.parse({ projects: {} }),
    lanes: () => open,
    events: async () => heard,
    resumeOf: (harness: string) =>
      resumeOffer({
        resume: resumes[harness] ?? false,
        why: { resume: 'comes back to a conversation only where the agent offers session/load' },
      }),
    sessionsIn: async (req: { tasks: readonly string[] }) =>
      kept.filter((one) => one.task === null || req.tasks.includes(one.task)),
    async startAgent(request: Record<string, unknown>) {
      started.push(request)
      const id = `${String(request.task)}/agent`
      open = [
        ...open,
        lane({ id, harness: 'pi', spec: { ...lane({ id }).spec, cwd: String(request.cwd) } }),
      ]
      return open.at(-1)
    },
    async steerAgent(task: string, message: string) {
      steered.push(`${task}: ${message}`)
    },
    async stopAgent(task: string) {
      stopped.push(task)
    },
  } as unknown as Workbench

  /** Tade's own tools, pointed at a real host over that workbench. */
  async function tools(window = true): Promise<(name: string) => Tool> {
    started.length = 0
    steered.length = 0
    stopped.length = 0
    open = []
    heard = []
    kept = []
    acted.length = 0
    listed = []
    const path = join(tmp('tade-chat-tools-'), 'tools.sock')
    host = await ToolHost.listen({
      tade,
      path,
      ...(window
        ? {
            threads: {
              act: async (req) => {
                acted.push({ ...req })
                return 'started the thread "why is my fan running" (topic:k7f2) in #tade-here, with here/k7f2 in it'
              },
              list: async () => ({ threads: listed, more: 0 }),
            },
          }
        : {}),
    })
    vi.resetModules()
    process.env.TADE_SOCKET = path
    const loaded = (await import('../src/tools-extension.ts')) as {
      orchestratorTools(o?: unknown): Tool[]
    }
    const list = loaded.orchestratorTools({})
    return (name: string) => {
      const found = list.find((tool) => tool.name === name)
      if (!found) throw new Error(`no tool called ${name}`)
      return found
    }
  }

  afterEach(async () => {
    await host?.close()
    host = null
    delete process.env.TADE_SOCKET
    vi.resetModules()
  })

  const NOW = 'This is a thread now'

  it('opens a thread in #tade-here with an agent of its own, and says it is a thread now', async () => {
    const by = await tools()
    const opened = String(
      await by('tade_chat_open').run(
        { harness: 'durable', prompt: 'why is my fan running', cwd: '/tmp/notes' },
        'c1',
        {},
      ),
    )
    // What `tade_thread start` with `agent` asks the window: a thread titled by
    // the first thing to ask it, its agent told that first.
    expect(acted).toEqual([
      {
        act: 'start',
        title: 'why is my fan running',
        agent: true,
        prompt: 'why is my fan running',
        harness: 'durable',
        cwd: '/tmp/notes',
      },
    ])
    expect(opened).toContain('with here/k7f2 in it')
    expect(opened).toContain(`${NOW}: tade_thread start with agent true does this`)
    // Never a chat of the old kind.
    expect(started).toEqual([])
  })

  it('names a thread opened with nothing to ask it, and cuts a long first line', async () => {
    const by = await tools()
    await by('tade_chat_open').run({}, 'c1', {})
    await by('tade_chat_open').run(
      { prompt: `${'look at my launchd jobs '.repeat(5)}\nand more` },
      'c2',
      {},
    )
    expect(acted.map((one) => one.title)).toEqual([
      'New thread',
      `${'look at my launchd jobs '.repeat(5).slice(0, 59)}…`,
    ])
    expect(acted[0]).not.toHaveProperty('prompt')
  })

  it('lists the threads with an agent of their own, and the chats from before under older', async () => {
    const by = await tools()
    listed = [
      {
        thread: 'topic:k7f2',
        title: 'Fan',
        home: '#tade-here',
        task: null,
        unread: 0,
        waiting: 0,
        last: '',
      },
      {
        thread: 'general:app',
        title: 'app',
        home: 'app',
        task: null,
        unread: 0,
        waiting: 0,
        last: '',
      },
    ]
    heard = [
      {
        seq: 1,
        ts: '2026-12-27T15:00:00.000Z',
        type: 'run_started',
        urgency: 'notable',
        task: 'here/k7f2',
        lane: null,
        run: 'here/k7f2/agent',
        detail: { cwd: homedir(), adapter: 'pi', account: null },
      } as TadeEvent,
    ]
    open = [
      lane({ id: `${CHATS}/2/agent`, harness: 'claude-code', startedAt: 2 }),
      lane({ id: 'app/refunds/agent', task: 'app/refunds', startedAt: 1 }),
      lane({ id: 'app/terminals/1', task: 'app/terminals', kind: 'terminal', startedAt: 3 }),
    ]
    const got = (await by('tade_chat_list').run({}, 'c1', {})) as Record<string, unknown>

    expect(got.said).toContain(`${NOW}: tade_threads with kind agents does this`)
    expect(got.threads).toMatchObject({
      threads: [{ thread: 'topic:k7f2', agent: { id: 'here/k7f2', running: false } }],
    })
    expect(got.older).toMatchObject({
      open: [{ id: `${CHATS}/2/agent`, task: `${CHATS}/2`, name: 'chat 2', project: '' }],
      closed: [],
    })
  })

  it('says which half could not answer rather than listing it as none', async () => {
    // No window open: there are no threads to list, and the old chats still answer.
    const by = await tools(false)
    const got = (await by('tade_chat_list').run({}, 'c1', {})) as Record<string, unknown>
    expect(got.threads).toEqual({ cannot: 'the threads are the window’s, and no window is open' })
    expect(got.older).toMatchObject({ open: [], closed: [] })
  })

  /** A chat the journal heard open in `harness` at 19:02 and close at 20:08. */
  function closedChat(number: number, harness: string): TadeEvent[] {
    const task = `${CHATS}/${number}`
    const event = (ts: string, type: string, fields: Partial<TadeEvent>) =>
      ({
        seq: 0,
        ts,
        type,
        urgency: 'notable',
        task,
        lane: null,
        run: null,
        detail: {},
        ...fields,
      }) as TadeEvent
    return [
      event('2026-10-16T19:02:02.279Z', 'run_started', {
        run: `${task}/agent`,
        detail: { cwd: '/Users/me', adapter: harness, account: null },
      }),
      event('2026-10-16T19:02:02.315Z', 'lane_opened', {
        lane: `${task}/agent`,
        detail: { cwd: '/Users/me' },
      }),
      event('2026-10-16T20:08:25.928Z', 'lane_closed', { lane: `${task}/agent` }),
    ]
  }

  it('lists a closed chat whose conversation is kept, and brings it back on it', async () => {
    const by = await tools()
    heard = closedChat(5, 'durable')
    kept = [
      {
        id: 'ef256a55',
        at: 1,
        first: 'I spent my childhood playing SA:MP',
        task: `${CHATS}/5` as never,
      },
    ]

    const listed = (await by('tade_chat_list').run({}, 'c1', {})) as Record<string, unknown>
    expect(listed.older).toEqual({
      open: [],
      closed: [
        {
          id: `${CHATS}/5`,
          name: 'chat 5',
          harness: 'durable',
          cwd: '/Users/me',
          closed: '2026-10-16T20:08:25.928Z',
          first: 'I spent my childhood playing SA:MP',
        },
      ],
    })

    const back = (await by('tade_chat_reopen').run({ chat: `${CHATS}/5` }, 'c2', {})) as Record<
      string,
      unknown
    >
    // The same chat in the same harness and folder, told nothing, its tab
    // back where it was first opened.
    expect(started).toEqual([
      {
        task: `${CHATS}/5`,
        cwd: '/Users/me',
        worktree: '',
        prompt: '',
        extras: {},
        harness: 'durable',
        openedAt: Date.parse('2026-10-16T19:02:02.279Z'),
      },
    ])
    expect(back).toMatchObject({ id: `${CHATS}/5/agent`, resumed: true })
    expect(String(back.said)).toBe(
      `${CHATS}/5 is back on its conversation. ${BACKGROUND_ENDED} ${NOW}: tade_thread agent does this, and this tool goes after this release.`,
    )
  })

  it('brings back a topic’s agent by the topic or by its id, as tade_thread agent does', async () => {
    const by = await tools()
    heard = closedChat(0, 'pi').map((one) => ({
      ...one,
      task: 'here/k7f2',
      ...(one.run ? { run: 'here/k7f2/agent' } : {}),
      ...(one.lane ? { lane: 'here/k7f2/agent' } : {}),
    }))
    kept = [{ id: 's1', at: 1, first: 'why is my fan running', task: 'here/k7f2' as never }]

    const back = (await by('tade_chat_reopen').run({ chat: 'here/k7f2' }, 'c1', {})) as Record<
      string,
      unknown
    >
    expect(started).toMatchObject([{ task: 'here/k7f2', cwd: '/Users/me', harness: 'pi' }])
    expect(back).toMatchObject({ thread: 'topic:k7f2', agent: 'here/k7f2' })
    expect(String(back.said)).toContain('brought back here/k7f2 in topic:k7f2')
    expect(String(back.said)).toContain(`${NOW}: tade_thread agent does this`)

    // Running now, so asking by the topic is refused rather than started twice.
    await expect(by('tade_chat_reopen').run({ chat: 'topic:k7f2' }, 'c2', {})).rejects.toThrow(
      'running already',
    )
  })

  it('brings a chat whose harness is gone back as a new conversation rather than refusing it', async () => {
    const by = await tools()
    // Every chat from before threads ran in a harness Tade no longer runs.
    heard = [...closedChat(6, 'claude-code'), ...closedChat(7, 'acp')]
    kept = [{ id: 's6', at: 1, first: 'hello', task: `${CHATS}/6` as never }]

    const six = (await by('tade_chat_reopen').run({ chat: `${CHATS}/6` }, 'c1', {})) as Record<
      string,
      unknown
    >
    expect(six).toMatchObject({ id: `${CHATS}/6/agent`, resumed: false })
    expect(String(six.said)).toContain(
      `${CHATS}/6 is back as a new conversation: its old one could not be carried on, because it ran in claude-code, which Tade no longer runs.`,
    )
    expect(String(six.said)).toContain(`${NOW}: tade_thread agent does this`)
    await by('tade_chat_reopen').run({ chat: '7' }, 'c2', {})
    expect(started).toMatchObject([
      { task: `${CHATS}/6`, cwd: '/Users/me', openedAt: Date.parse('2026-10-16T19:02:02.279Z') },
      { task: `${CHATS}/7`, cwd: '/Users/me' },
    ])
    expect(String(started[0]?.prompt)).toContain(
      `You are ${CHATS}/6, a chat from before Tade had threads`,
    )

    // Running now, so asking again is refused rather than started twice; one never opened is said.
    await expect(by('tade_chat_reopen').run({ chat: `${CHATS}/6` }, 'c3', {})).rejects.toThrow(
      'running already',
    )
    await expect(by('tade_chat_reopen').run({ chat: `${CHATS}/9` }, 'c4', {})).rejects.toThrow(
      `no chat called ${CHATS}/9 was ever opened here`,
    )
    await expect(by('tade_chat_reopen').run({ chat: 'refunds' }, 'c5', {})).rejects.toThrow(
      'refunds is not a chat',
    )
  })

  it('steers and stops a chat from before by its id, through the tools that steer and stop agents', async () => {
    const by = await tools()
    await by('tade_steer').run({ task: `${CHATS}/1`, message: 'check the launchd jobs' }, 'c2', {})
    await by('tade_run_stop').run({ task: `${CHATS}/1` }, 'c3', {})
    expect(steered).toEqual([`${CHATS}/1: check the launchd jobs`])
    expect(stopped).toEqual([`${CHATS}/1`])
  })
})
