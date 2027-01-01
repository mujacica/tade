import {
  type Config,
  chatNumberOf,
  isThreadAgent,
  type Marked,
  markOf,
  nextCallLine,
  orchestratorAbout,
  perCompany,
  type ThreadFold,
  threadAgentOf,
  threadModelOf,
  type Whose,
} from '@tade/core'
import { doingWords } from '@tade/web/queue-figures'
import type { ThreadCalledState, ThreadModelOut } from '@tade/web/threads-out'
import { threadAgentsFrom } from '@tade/workbench'
import type { LaneRecord } from '@tade/workbench/registry'
import type { ThreadModelShown, ThreadsFacts } from '../frame.ts'
import { DRAFT_MODEL } from '../view/threads.ts'

// What the Threads place's chips and rows say beside the fold (design §4.1, §5.3):
// what each topic, each channel and a draft runs on (`threadModelOf`, through
// `ThreadMore`, the same answer tade/1 gives a phone), and how each topic's own
// agent stands — working while its lane is in a turn, idle while it waits, and
// nothing where none is running (the head says `stopped` only for one that ran).
//
// Read from the registry, which is in memory, and the config: no child process,
// no file, so it may be asked while the window draws (`Threads.figured` asks it
// once per fold and every `FIGURES_MS` at most).

/** What `ThreadMore` answers here: its resolver for a thread and a channel. */
export interface ModelsFor {
  modelOf(thread: { key: string; home: string }): ThreadModelOut | null
  channelModel(channel: string): ThreadModelOut
}

/** What is read of the workbench: its lanes, whether one is in a turn, and the calls each agent made. */
export interface LanesFor {
  lanes(): readonly LaneRecord[]
  turnOf(run: string): 'running' | 'idle' | 'unknown'
  /** The supervisor's calls by agent (`WorkerSupervisor.doingByTask`); absent where none is kept. */
  workers?: { doingByTask?(): readonly AgentCalls[] }
  /** Whose each channel is (`Workbench.owners`). */
  owners?: Whose
}

/** One agent's calls and turn endings, as `doingByTask` keeps them (in memory). */
export interface AgentCalls {
  task: string
  did: readonly { at: number; tool: string; about: string; ok: boolean | null }[]
  ends: readonly { at: number }[]
  /** The call it is writing now, which has not begun (`Doings.nextOf`). */
  next?: { tool: string }
}

/** A task as the window last looked at it: enough for its mark (`markOf`). */
export type TaskLooked = Marked & { task: string }

/**
 * How an agent a thread called stands now (`Thread.agents`), in the agent rows' marks: a task
 * from the window's last look (`markOf`); a thread agent from its lane — working in a turn, idle
 * between, stopped where its lane is gone; `gone` where nothing here knows it any more. Read from
 * memory alone, like everything here.
 */
export function calledStateOf(
  client: Pick<LanesFor, 'lanes' | 'turnOf'>,
  tasks: readonly TaskLooked[] | null,
  task: string,
): ThreadCalledState {
  const run = `${task}/agent`
  const lane = client.lanes().find((one) => one.id === run)
  if (isThreadAgent(task) || chatNumberOf(task) !== null) {
    if (lane === undefined) return 'gone'
    if (!lane.alive) return 'stopped'
    return client.turnOf(run) === 'running' ? 'working' : 'idle'
  }
  // Not looked at yet: unknown, never `gone` for a task the look has not reached.
  if (tasks === null) return 'unknown'
  const looked = tasks.find((one) => one.task === task)
  if (looked === undefined) return 'gone'
  return markOf({ ...looked, lane: lane?.alive ? run : (looked.lane ?? null) })
}

/** What a thread agent asking the person is said as: the agent rows' `Waits for you`. */
export const THREAD_WAITS = 'Waits for you'

/**
 * A thread agent's state word (design §4.4, `ThreadSaid.doing`), in the words
 * the agent rows say (`doingWords`): `Waits for you` where its thread asks,
 * `Idle` between turns, the call it has open in a turn (`Running the tests`),
 * else `Thinking`. Null where it is not running. Read from memory alone.
 */
export function threadDoingOf(
  client: LanesFor,
  topic: string,
  waiting: number,
  calls: readonly AgentCalls[] = client.workers?.doingByTask?.() ?? [],
): string | null {
  const agent = threadAgentOf(topic)
  if (agent === null) return null
  const run = `${agent}/agent`
  if (!client.lanes().some((lane) => lane.id === run && lane.alive)) return null
  if (waiting > 0) return THREAD_WAITS
  return doingNow(client, run, calls) ?? 'Idle'
}

/** What an agent is doing in the turn it is on: the call it has open, else the one it is
 * writing, else `Thinking`. Null between turns. */
export function doingNow(
  client: Pick<LanesFor, 'turnOf' | 'workers'>,
  run: string,
  calls: readonly AgentCalls[] = client.workers?.doingByTask?.() ?? [],
): string | null {
  if (client.turnOf(run) !== 'running') return null
  const mine = calls.find((one) => `${one.task}/agent` === run)
  const ended = mine?.ends.at(-1)?.at ?? 0
  const open = mine?.did.findLast((one) => one.at > ended && one.ok === null)
  if (open) return doingWords(open) || 'Thinking'
  return mine?.next ? nextCallLine(mine.next.tool) : 'Thinking'
}

const shown = (out: ThreadModelOut): ThreadModelShown => ({
  label: out.label,
  from: out.from,
  account: out.account,
  pending: out.pending,
})

/**
 * Every topic's and channel's model, the draft's under `draft` (its told model,
 * then its channel, joined by a NUL as `Threads.figured` hands it), and how each
 * running topic agent stands.
 */
export function threadFigures(
  client: LanesFor,
  config: Config,
  models: ModelsFor,
  fold: Pick<ThreadFold, 'threads'>,
  channels: readonly string[],
  draft: string | null,
  /** The window's last look at its tasks, for how each agent a thread called stands; null before one. */
  tasks: readonly TaskLooked[] | null = null,
): {
  models: NonNullable<ThreadsFacts['models']>
  agents: NonNullable<ThreadsFacts['agents']>
  doing: NonNullable<ThreadsFacts['doing']>
  called: NonNullable<ThreadsFacts['called']>
} {
  const out = new Map<string, ThreadModelShown>()
  for (const thread of fold.threads) {
    if (threadAgentOf(thread.key) === null) continue
    const one = models.modelOf(thread)
    if (one !== null) out.set(thread.key, shown(one))
  }
  for (const channel of channels) out.set(channel, shown(models.channelModel(channel)))
  if (draft !== null) {
    const [model = '', place = ''] = draft.split('\0')
    const resolved = threadModelOf(
      config,
      place,
      model === '' ? undefined : { model },
      perCompany(config) ? orchestratorAbout(config, place, client.owners) : undefined,
    )
    out.set(DRAFT_MODEL, {
      label: resolved.label,
      from: resolved.from,
      account: resolved.account,
      pending: false,
    })
  }
  const agents = new Map<string, 'working' | 'idle'>()
  const doing = new Map<string, string>()
  const calls = client.workers?.doingByTask?.() ?? []
  const waits = new Map(fold.threads.map((one) => [one.key, one.waiting ?? 0]))
  for (const one of threadAgentsFrom(client.lanes() as LaneRecord[])) {
    agents.set(one.topic, client.turnOf(one.id) === 'running' ? 'working' : 'idle')
    const word = threadDoingOf(client, one.topic, waits.get(one.topic) ?? 0, calls)
    if (word !== null) doing.set(one.topic, word)
  }
  const called = new Map<string, ThreadCalledState>()
  for (const thread of fold.threads)
    for (const task of thread.agents ?? []) {
      if (called.has(task)) continue
      const state = calledStateOf(client, tasks, task)
      called.set(task, state)
      // What a called agent does now is its thread's line in the channel.
      const now = state === 'working' ? doingNow(client, `${task}/agent`, calls) : null
      if (now !== null) doing.set(task, now)
    }
  return { models: out, agents, doing, called }
}
