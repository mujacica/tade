import { homedir } from 'node:os'
import { PLACE_LINES, type PlaceKey, placesFrom, threadKind } from '@tade/core'
import { stopThreadAgent, threadAgentIn, threadAgentsKnown, type Workbench } from '@tade/workbench'

// The `ToolHost` methods behind `tade_thread` and `tade_threads`
// (`tools-threads.ts`), and the one a task made in a topic goes through. Their
// own file because `tool-host.ts` is at its budget.
//
// **The threads are the window's**: they are folded there and their lines go
// through the Threads place's own door (`app/src/wire/thread-talk.ts`), which
// is also where making or renaming a channel is checked against what the
// person said — never here, where the model's call lands.
//
// **A topic's agent is the workbench's** (THREADS-FLOW.md §4): `thread/agent`
// and `thread/stop` reach it by the topic's key (`threadAgentIn`,
// `stopThreadAgent`), so starting, bringing back and stopping one needs no
// window, and the topic's id is the agent's — nothing is kept between them.

type Handler = (params: Record<string, unknown>) => Promise<unknown>

/** What `tade_thread` asks, as the window takes it. */
export interface ThreadAsk {
  act: string
  thread?: string
  place?: string
  title?: string
  name?: string
  text?: string
  task?: string
  into?: string
  said?: string
  /** For `start`: begin the thread with an agent of its own (`here/<topic>`). */
  agent?: boolean
  prompt?: string
  harness?: string
  cwd?: string
}

/** What `tade_threads` asks, as the window takes it: never `agents`, which is read here. */
export interface ThreadListAsk {
  kind?: 'all' | 'waiting' | 'unread'
  in?: string
  q?: string
}

/** One thread as `tade_threads` lists it. */
export interface ThreadListed {
  thread: string
  title: string
  home: string
  /** The task it is about, where it is one task's. */
  task: string | null
  unread: number
  waiting: number
  /** When anything last happened in it (ISO). */
  last: string
  /** A topic's own agent, where it has had one: added here, from the journal and the lanes. */
  agent?: { id: string; running: boolean; harness: string; cwd: string }
}

/** What the window answers for them. Without a window, there are no threads to act on or list. */
export interface ThreadsHost {
  act(req: ThreadAsk): Promise<string>
  list(req: ThreadListAsk): Promise<{ threads: ThreadListed[]; more: number }>
}

const FIELDS = [
  'thread',
  'place',
  'title',
  'name',
  'text',
  'task',
  'into',
  'said',
  'prompt',
  'harness',
  'cwd',
] as const

const NO_WINDOW = 'the threads are the window’s, and no window is open'

/** A folder as somebody reads it: under their home folder, `~`. */
const tilde = (path: string): string => {
  const home = homedir()
  return path === home ? '~' : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

export function threadMethods(
  tade: Workbench,
  host: () => ThreadsHost | undefined,
): Record<string, Handler> {
  return {
    'threads/act': async (p) => {
      const found = host()
      if (!found) throw new Error(NO_WINDOW)
      const req: ThreadAsk = { act: String(p.act ?? '') }
      for (const key of FIELDS) if (typeof p[key] === 'string') req[key] = p[key] as string
      if (p.agent === true) req.agent = true
      return found.act(req)
    },
    'threads/list': async (p) => {
      const found = host()
      if (!found) throw new Error(NO_WINDOW)
      const kind = String(p.kind ?? 'all')
      const req: ThreadListAsk = {}
      if (kind === 'waiting' || kind === 'unread') req.kind = kind
      if (typeof p.in === 'string' && p.in !== '') req.in = p.in
      if (typeof p.q === 'string' && p.q !== '') req.q = p.q
      const [listed, known] = await Promise.all([found.list(req), threadAgentsKnown(tade)])
      const threads = listed.threads.map((one): ThreadListed => {
        const agent = known.get(one.thread as `topic:${string}`)
        if (!agent) return one
        return {
          ...one,
          agent: {
            id: agent.agent,
            running: agent.running,
            harness: agent.harness,
            cwd: tilde(agent.cwd),
          },
        }
      })
      if (kind !== 'agents') return { threads, more: listed.more }
      return { threads: threads.filter((one) => one.agent !== undefined), more: listed.more }
    },
    // Start a topic's agent, or bring back the one it had on the same conversation.
    'thread/agent': async (p) => {
      const thread = String(p.thread ?? '').trim()
      const got = await threadAgentIn(tade, thread, {
        ...(typeof p.prompt === 'string' && p.prompt !== '' ? { prompt: p.prompt } : {}),
        ...(typeof p.harness === 'string' && p.harness !== '' ? { harness: p.harness } : {}),
        ...(typeof p.cwd === 'string' && p.cwd !== '' ? { cwd: p.cwd } : {}),
      })
      const { agent } = got
      return {
        thread,
        agent: agent.task,
        harness: agent.harness,
        cwd: tilde(agent.cwd),
        said: got.back
          ? `brought back ${agent.task} in ${thread}, on the conversation it had. ${got.said ?? ''}`.trim()
          : `started ${agent.task} in ${thread}, in ${tilde(agent.cwd)} with ${agent.harness}: an agent with no task and nothing to commit, which costs like any agent; tade_thread stop ends it.`,
      }
    },
    'thread/stop': async (p) => {
      const thread = String(p.thread ?? '').trim()
      await stopThreadAgent(tade, thread)
      return `stopped ${thread}’s agent; the thread and its conversation stay, and tade_thread agent brings it back`
    },
  }
}

/**
 * Make a task in a topic (`tade_task_create thread:`): the topic is checked
 * before anything is made — a topic somebody started here — then the task is
 * made and attached with `conversation_attached`, the line `tade_thread file`
 * writes, so its agent's lines are drawn in the topic from then on.
 *
 * Without a thread it is only `make`.
 */
export async function createdIn<T extends { id: string }>(
  tade: Pick<Workbench, 'log'>,
  thread: unknown,
  make: () => Promise<T>,
): Promise<T | (T & { thread: string })> {
  const key = typeof thread === 'string' ? thread.trim() : ''
  if (key === '') return make()
  if (threadKind(key) !== 'topic')
    throw new Error(
      `${key} is not a topic: a task is made in a topic (topic:…), and a task's own thread is its own`,
    )
  const told = placesFrom(await tade.log.read({ types: PLACE_LINES })).threads.get(key)
  if (!told?.started) throw new Error(`no thread ${key} was started here`)
  const place: PlaceKey = told.movedTo ?? told.started.home
  const made = await make()
  await tade.log.append({
    type: 'conversation_attached',
    task: made.id,
    detail: { integration: 'tade', thread: key, place, by: 'orchestrator' },
  })
  return { ...made, thread: key }
}
