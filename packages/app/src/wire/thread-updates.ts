import {
  channelStream,
  type LiveIn,
  liveOf,
  liveStateOf,
  type ReactionFacts,
  reactionOf,
  type TaskWorked,
  type Thread,
  type ThreadAsk,
  type ThreadLive,
} from '@tade/core'
import type { PlaceKey } from '@tade/core/places'
import type { ReactionState } from '@tade/core/slack-reactions'
import type { ThreadCalledState } from '@tade/web/threads-out'
import type { ByTask } from '../live.ts'
import { calledStateOf, doingNow, type LanesFor, type TaskLooked } from './thread-figures.ts'

// What the window knows of the work made in a thread, for its live message and the marks under
// what was asked (`@tade/core`'s `thread-updates.ts`, which holds every rule).
//
// Read from memory alone — the lanes, the calls, the last look and the runtime's fold — for the
// thread and the channel on screen, and asked at most every `FIGURES_MS` (`Threads.figured`).

/** What is read of the window for one piece of work. */
export interface LiveSources {
  client: LanesFor
  /** The window's last look at its tasks; null before one. */
  tasks: readonly TaskLooked[] | null
  /** The work that waits to start. */
  queued: readonly { task: string }[]
  /** Time worked by task (`Live.workedByTask`); null until the journal is read. */
  worked: ByTask<TaskWorked> | null
  /** What a task's agent left running and how far it is (`BackgroundJobs.doingOf`). */
  left?(task: string): string | null
}

/** One piece of work as the window knows it now. Its steps are left out: Pi Durable keeps none. */
export function liveInOf(from: LiveSources, task: string): LiveIn {
  return {
    called: calledStateOf(from.client, from.tasks, task),
    queued: from.queued.some((one) => one.task === task),
    doing: doingNow(from.client, `${task}/agent`) ?? from.left?.(task) ?? null,
    worked: from.worked?.get(task) ?? null,
  }
}

/**
 * The same for many pieces of work in one pass — a channel's marks — with the lanes, the tasks and
 * the calls each indexed once: read one by one, every mark would look through all of them.
 */
export function liveInsOf(from: LiveSources): (task: string) => LiveIn {
  const { client } = from
  const lanes = new Map(client.lanes().map((lane) => [lane.id as string, lane]))
  const tasks = from.tasks && new Map(from.tasks.map((one) => [one.task, one]))
  const calls = new Map((client.workers?.doingByTask?.() ?? []).map((one) => [one.task, one]))
  const queued = new Set(from.queued.map((one) => one.task))
  const only = <T>(one: T | undefined): T[] => (one === undefined ? [] : [one])
  return (task) =>
    liveInOf(
      {
        client: {
          lanes: () => only(lanes.get(`${task}/agent`)),
          turnOf: (run) => client.turnOf(run),
          workers: { doingByTask: () => only(calls.get(task)) },
        },
        tasks: tasks && only(tasks.get(task)),
        queued: queued.has(task) ? [{ task }] : [],
        worked: from.worked,
        ...(from.left ? { left: from.left } : {}),
      },
      task,
    )
}

/** What the marks are read from, each piece of work looked at once however many messages made it. */
export function reactionFactsOf(
  liveIn: (task: string) => LiveIn,
  answering: (ask: ThreadAsk) => boolean,
): ReactionFacts {
  const seen = new Map<string, LiveIn>()
  return {
    liveOf: (job) => {
      const now = seen.get(job.task) ?? liveIn(job.task)
      seen.set(job.task, now)
      return liveStateOf(job, now)
    },
    answering,
  }
}

/** The live message of each piece of work made in a thread, by its task. */
export function livesOf(
  thread: Pick<Thread, 'jobs'>,
  liveIn: (task: string) => LiveIn,
): Map<string, ThreadLive> {
  return new Map(thread.jobs.map((job) => [job.task, liveOf(job, liveIn(job.task))]))
}

/** The mark under each message on screen, by its line: a channel's messages, and the open thread's. */
export function marksOf(
  threads: readonly Thread[],
  channel: PlaceKey,
  open: Thread | undefined,
  facts: ReactionFacts,
): Map<number, ReactionState> {
  const out = new Map<number, ReactionState>()
  const mark = (thread: Thread, line: Thread['lines'][number]) => {
    const is = reactionOf(thread, line, facts)
    if (is !== null) out.set(line.seq, is)
  }
  for (const { thread, line } of channelStream(threads, channel, { most: threads.length }).roots)
    mark(thread, line)
  for (const line of open?.lines ?? []) mark(open as Thread, line)
  return out
}

/** Whether whoever a question went to is on it now: an orchestrator at its turn, an agent in one. */
export function answeringNow(
  ask: Pick<ThreadAsk, 'to' | 'seq'>,
  orchestrator: (id: string, line: number) => boolean,
  called: (task: string) => ThreadCalledState,
): boolean {
  return ask.to.includes('/') ? called(ask.to) === 'working' : orchestrator(ask.to, ask.seq)
}
