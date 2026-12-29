import { homedir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema, type EventInput, type TadeEvent } from '@tade/core'
import type { LaneRecord, Workbench } from '@tade/workbench'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import type { ThreadListed } from '../src/host-threads.ts'
import { ToolHost } from '../src/tool-host.ts'

// THREADS-FLOW.md row A.3: a topic's own agent, from the orchestrator —
// `tade_thread agent` and `stop` by the topic's key, `tade_threads` saying
// which threads have one, and `tade_task_create thread:` attaching the task
// it makes to the topic with `conversation_attached`.
//
// Both ends are real — Tade's own tools, over a real socket, to a real
// `ToolHost` — and only the workbench and the window are scripted, so what is
// asserted is the path the model's call takes.

interface Tool {
  name: string
  run(params: Record<string, unknown>, callId: string, ctx: unknown): Promise<unknown>
}

const NOW = Date.parse('2026-12-27T15:00:00.000Z')

describe('the orchestrator and a topic’s agent', () => {
  let host: ToolHost | null = null
  let journal: TadeEvent[] = []
  let open: LaneRecord[] = []
  const started: Record<string, unknown>[] = []
  const stopped: string[] = []
  const created: Record<string, unknown>[] = []
  let seq = 0

  const append = async (line: EventInput): Promise<TadeEvent> => {
    const event = {
      seq: ++seq,
      ts: new Date(NOW + seq).toISOString(),
      urgency: 'routine',
      lane: line.lane ?? null,
      run: null,
      task: line.task ?? null,
      type: line.type,
      detail: line.detail ?? {},
    } as TadeEvent
    journal.push(event)
    return event
  }
  const read = async (filter: { types?: readonly string[] } = {}) =>
    journal.filter((one) => !filter.types || filter.types.includes(one.type))

  const tade = {
    config: ConfigSchema.parse({ projects: { app: { root: '/work/app' } } }),
    log: { append, read },
    events: read,
    lanes: () => open,
    async startAgent(req: Record<string, unknown>) {
      started.push(req)
      const id = `${String(req.task)}/agent`
      await append({
        type: 'run_started',
        task: String(req.task),
        detail: { adapter: 'pi', cwd: String(req.cwd) },
      })
      const lane = {
        id,
        task: String(req.task),
        kind: 'agent',
        harness: 'pi',
        spec: { id, cwd: String(req.cwd), command: 'pi', args: [] },
        pid: 7,
        startedAt: NOW,
        title: id,
        alive: true,
        exitCode: null,
        lastOutputAt: null,
      } as unknown as LaneRecord
      open = [...open, lane]
      return lane
    },
    async stopAgent(task: string) {
      stopped.push(task)
      open = open.filter((one) => one.task !== task)
      await append({ type: 'run_exited', task, detail: {} })
    },
    async createTask(req: Record<string, unknown>) {
      created.push(req)
      const id = `${String(req.project)}/${String(req.slug)}`
      await append({ type: 'task_created', task: id, detail: {} })
      return { id, project: String(req.project), branch: id, worktree: '/work/app' }
    },
  } as unknown as Workbench

  const listed = { threads: [] as ThreadListed[], more: 0 }

  async function tools(): Promise<(name: string) => Tool> {
    journal = []
    open = []
    seq = 0
    started.length = 0
    stopped.length = 0
    created.length = 0
    await append({
      type: 'thread_started',
      detail: { thread: 'topic:k7f2', home: 'channel:tade-here', title: 'Fan noise', said: 'x' },
    })
    const path = join(tmp('tade-thread-agent-tools-'), 'tools.sock')
    host = await ToolHost.listen({
      tade,
      path,
      threads: {
        act: async () => 'acted',
        list: async () => listed,
      },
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

  const text = (answer: unknown): string => JSON.stringify(answer)

  it('starts a topic’s agent in their home folder, stops it, and brings it back by the topic', async () => {
    const by = await tools()
    const thread = by('tade_thread')
    const first = text(
      await thread.run({ act: 'agent', thread: 'topic:k7f2', prompt: 'why' }, 'c1', {}),
    )
    // On the harness its thread resolves to (`threadModelOf`): with nothing said, the default.
    expect(started).toEqual([
      {
        task: 'here/k7f2',
        cwd: homedir(),
        worktree: '',
        prompt: 'why',
        extras: {},
        harness: 'durable',
      },
    ])
    expect(first).toContain('started here/k7f2 in topic:k7f2, in ~ with pi')
    // Running, it is not started twice.
    await expect(thread.run({ act: 'agent', thread: 'topic:k7f2' }, 'c2', {})).rejects.toThrow(
      'running already',
    )

    expect(text(await thread.run({ act: 'stop', thread: 'topic:k7f2' }, 'c3', {}))).toContain(
      'stopped topic:k7f2',
    )
    expect(stopped).toEqual(['here/k7f2'])
    await expect(thread.run({ act: 'stop', thread: 'topic:k7f2' }, 'c4', {})).rejects.toThrow(
      'has no agent running',
    )
  })

  it('refuses an agent for a topic nobody started, a task’s thread, and a folder inside a project', async () => {
    const thread = (await tools())('tade_thread')
    await expect(thread.run({ act: 'agent', thread: 'topic:none' }, 'c1', {})).rejects.toThrow(
      'no thread topic:none was started here',
    )
    await expect(thread.run({ act: 'agent', thread: 'task:app/x' }, 'c2', {})).rejects.toThrow(
      'is not a thread a person started',
    )
    await expect(
      thread.run({ act: 'agent', thread: 'topic:k7f2', cwd: '/work/app/src' }, 'c3', {}),
    ).rejects.toThrow('is inside the project app')
    expect(started).toEqual([])
  })

  it('lists the threads with the agent each topic has, running or stopped, and only those for agents', async () => {
    const by = await tools()
    listed.threads = [
      {
        thread: 'topic:k7f2',
        title: 'Fan noise',
        home: '#general',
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
        unread: 1,
        waiting: 0,
        last: '',
      },
    ]
    await by('tade_thread').run({ act: 'agent', thread: 'topic:k7f2' }, 'c1', {})
    const all = (await by('tade_threads').run({}, 'c2', {})) as {
      threads: { thread: string; agent?: Record<string, unknown> }[]
    }
    expect(all.threads.map((one) => one.thread)).toEqual(['topic:k7f2', 'general:app'])
    expect(all.threads[0]?.agent).toEqual({
      id: 'here/k7f2',
      running: true,
      harness: 'pi',
      cwd: '~',
    })

    await by('tade_thread').run({ act: 'stop', thread: 'topic:k7f2' }, 'c3', {})
    const agents = (await by('tade_threads').run({ kind: 'agents' }, 'c4', {})) as {
      threads: { thread: string; agent?: { running: boolean } }[]
    }
    expect(agents.threads.map((one) => one.thread)).toEqual(['topic:k7f2'])
    expect(agents.threads[0]?.agent?.running).toBe(false)
  })

  it('makes a task in a topic and attaches it there, and refuses a thread that is no topic before making anything', async () => {
    const create = (await tools())('tade_task_create')
    const made = await create.run(
      { project: 'app', name: 'fan-fix', intent: 'fix it in app', thread: 'topic:k7f2' },
      'c1',
      {},
    )
    expect(text(made)).toContain('"thread":"topic:k7f2"')
    expect(journal.at(-1)).toMatchObject({
      type: 'conversation_attached',
      task: 'app/fan-fix',
      detail: {
        integration: 'tade',
        thread: 'topic:k7f2',
        place: 'channel:general',
        by: 'orchestrator',
      },
    })

    await expect(
      create.run({ project: 'app', name: 'other', intent: 'x', thread: 'general:app' }, 'c2', {}),
    ).rejects.toThrow('general:app is not a topic')
    await expect(
      create.run({ project: 'app', name: 'other', intent: 'x', thread: 'topic:none' }, 'c3', {}),
    ).rejects.toThrow('no thread topic:none was started here')
    expect(created.map((one) => one.slug)).toEqual(['fan-fix'])
  })
})
