import { randomUUID } from 'node:crypto'
import {
  findingLanding,
  type Landing,
  runLanding,
  type Schedule,
  type ScheduleDoes,
  TADE_HERE_PLACE,
  type TadeEvent,
  type TaskSize,
  threadAgentOf,
  topicOfAgent,
} from '@tade/core'
import {
  openThreadAgent,
  stopThreadAgent,
  type ThreadAgentHost,
  threadAgentsFrom,
} from './chats.ts'
import { branchSlug, type TaskWorktree } from './tasks.ts'
import type { Workbench } from './workbench.ts'

// A finding made into work: what a watch says to tell an agent, and the task
// that becomes, named for what it is about.
//
// Out of `workbench.ts`, which is at its budget, and beside the shape it reads
// so the two are one subject in one place. Intake is not here: work from
// outside this machine goes through the owner's grant (`intake.ts`), and only
// what that rule settled is ever written down as found.

/**
 * What something that found work says to tell an agent about it.
 *
 * The same shape as `WatchAgent` in the extensions port, written again here
 * because nothing in the workbench may import an extension: extensions depend
 * on this package and not the other way about. One definition in this package,
 * so `watchFound` and whoever else makes a task out of a finding cannot come to
 * disagree about what one says.
 */
export interface FoundWork {
  title: string
  prompt: string
  context?: string
  links?: readonly { title: string; url: string }[]
  /** A tree nobody else is in, whatever the project says (`WatchAgent.alone`): never wider. */
  alone?: boolean
  /** Where that tree begins, a ref in its own project (`WatchAgent.from`). */
  from?: string
  /** Always put to the orchestrator, whoever the schedule says decides (`WatchAgent.parked`). */
  parked?: boolean
  /** The size its schedule named; none leaves routing to the project and role. */
  size?: TaskSize
}

/**
 * Make the work for one finding: queued work, named for what it is about, in
 * the project's own workspace or a tree of its own where the work says it
 * cannot share one — and parked where the work is a proposal for the
 * orchestrator to decide (`proposed`). `FoundWork.parked` parks it even where
 * `proposed` was not asked for, so nothing can start it by rule; the window
 * always offers such work as a proposal (`actOnFound`).
 *
 * Written down as found either way, with why where it could not be made,
 * because tried again at every look it would fail at every look. The line
 * carries the finding's links, which is what later work is matched on as
 * related (`relatedWork`), and `proposed` where it waits for a decision.
 */
export async function makeFoundWork(
  tade: Pick<Workbench, 'createTask' | 'parkTask' | 'log'>,
  schedule: { id: string; project: string },
  finding: { schedule: string; key: string; title: string },
  agent: FoundWork,
  proposed = false,
): Promise<{ task: string }> {
  const links = (agent.links ?? []).map((link) => link.url)
  const found = { ...finding, ...(links.length > 0 ? { links } : {}) }
  const stem = branchSlug(agent.title)
  try {
    for (let n = 1; n <= 50; n++) {
      const slug = n === 1 ? stem : `${stem}-${n}`
      let task: TaskWorktree
      try {
        task = await tade.createTask({
          project: schedule.project,
          slug,
          intent: agent.prompt,
          by: `schedule:${schedule.id}`,
          ...(agent.context ? { context: agent.context } : {}),
          ...(agent.links && agent.links.length > 0 ? { links: agent.links } : {}),
          // Work that cannot share a tree (`FoundWork.alone`) gets one of its
          // own wherever the project has its agents work, never wider, begun
          // where it says (`from`) or on the base like any queued work.
          ...(agent.alone ? { workspace: 'worktree' as const } : {}),
          ...(agent.size ? { size: agent.size } : {}),
          start: { after: [], prompt: agent.prompt, touches: [], from: agent.from },
          ...(agent.parked || proposed ? { parked: true } : {}),
        })
      } catch (err) {
        if (/already exists|used before/.test(err instanceof Error ? err.message : '')) continue
        throw err
      }
      // Made parked, so no queue pass ever finds it ready, and parked again
      // through the one door that writes a park, for its journal line, as
      // intake under `propose` is. A park that failed is thrown rather than
      // swallowed, so the look says so.
      if (agent.parked || proposed) {
        await tade.parkTask(task.id, true, { by: `schedule:${schedule.id}` })
      }
      await tade.log.append({
        type: 'watch_found',
        task: task.id,
        detail: { ...found, ...(proposed ? { proposed: true } : {}) },
      })
      return { task: task.id }
    }
    throw new Error(`every name like ${stem} is taken in ${schedule.project}`)
  } catch (err) {
    const problem = err instanceof Error ? err.message : String(err)
    await tade.log.append({ type: 'watch_found', detail: { ...found, problem } })
    throw err
  }
}

/**
 * Where a schedule said its run lands (`runLanding`), as the run's line
 * carries it: written on the line, so changing `posts` later never moves a run
 * that already ran. Nothing where it says nothing, which is the line it
 * always was.
 */
export function runLanded(
  schedule: Pick<Schedule, 'id' | 'project' | 'posts'>,
  due: number,
): Partial<Landing> {
  return runLanding(schedule, due) ?? {}
}

/** Where a schedule said what its watch finds lands (`findingLanding`), as the finding's line carries it. */
export function foundLanded(
  schedule: Pick<Schedule, 'id' | 'project' | 'posts'>,
  key: string,
): Partial<Landing> {
  return findingLanding(schedule, key) ?? {}
}

/**
 * A schedule that starts an agent came due: its task made as queued work,
 * which the queue starts as soon as there is room — or, `proposed`, made
 * parked for the orchestrator to decide (`proposals.ts`). Named for the
 * schedule and the day, and numbered where that is taken. What it runs in is
 * the project's own way of working, as any agent's is.
 *
 * Out of `workbench.ts`, which is at its budget, beside the other door that
 * makes work out of a schedule, so the two make it the same way.
 */
export async function fireAgentSchedule(
  tade: Pick<Workbench, 'createTask' | 'parkTask' | 'log'>,
  schedule: Schedule & { does: Extract<ScheduleDoes, { kind: 'agent' }> },
  due: { due: number; missed: number },
  now: number,
  proposed: boolean,
): Promise<{ task: string }> {
  const id = schedule.id
  const day = new Date(now)
  const month = String(day.getMonth() + 1).padStart(2, '0')
  const stem = `${id}-${month}${String(day.getDate()).padStart(2, '0')}`
  const does = schedule.does
  for (let n = 1; n <= 50; n++) {
    const slug = n === 1 ? stem : `${stem}-${n}`
    let task: TaskWorktree
    try {
      task = await tade.createTask({
        project: schedule.project,
        slug,
        intent: schedule.said || schedule.name,
        by: `schedule:${id}`,
        ...(does.done ? { done: does.done } : {}),
        ...(does.size ? { size: does.size } : {}),
        start: {
          after: [],
          prompt: does.prompt,
          touches: [],
          ...(does.model ? { model: does.model } : {}),
          ...(does.thinking ? { thinking: does.thinking } : {}),
        },
        ...(proposed ? { parked: true } : {}),
      })
    } catch (err) {
      if (/already exists|used before/.test(err instanceof Error ? err.message : '')) continue
      throw err
    }
    // Made parked, so no queue pass finds it ready in between, and parked
    // again through the one door for its journal line — before the line that
    // says it ran.
    if (proposed) await tade.parkTask(task.id, true, { by: `schedule:${id}` })
    await tade.log.append({
      type: 'schedule_fired',
      task: task.id,
      detail: {
        schedule: id,
        due: new Date(due.due).toISOString(),
        missed: due.missed,
        ran: true,
        ...(proposed ? { proposed: true, title: schedule.name } : {}),
        ...runLanded(schedule, due.due),
      },
    })
    return { task: task.id }
  }
  throw new Error(`every name like ${stem} is taken in ${schedule.project}`)
}

/**
 * One run of an agent schedule that is nobody's (`project: 'here'`,
 * THREADS-FLOW.md §4.6): not a task, since there is no repository for one to
 * change, but a thread agent in the run's own thread. The run's thread is a
 * topic of its own, started in the place the schedule posts to (#tade-here
 * where it says none), because a thread agent is its topic's (`here/<id>` ↔
 * `topic:<id>`). Written down — the topic, then the run on it — before
 * anything starts, so a start that fails never runs it twice.
 *
 * Who starts the agent is `decides`, as for any schedule's work: `itself`
 * starts it here and the run's line names it as its task; the orchestrator,
 * which is what saying nothing means, is asked by the window to start it with
 * `tade_thread agent`, and the line names the agent it would be.
 */
export async function fireHereAgent(
  tade: ThreadAgentHost & Pick<Workbench, 'log'>,
  schedule: Schedule & { does: Extract<ScheduleDoes, { kind: 'agent' }> },
  due: { due: number; missed: number },
  proposed: boolean,
): Promise<{ task: string | null; agent: string; thread: string }> {
  const id = schedule.id
  const home = runLanding(schedule, due.due)?.home ?? TADE_HERE_PLACE
  const thread = `topic:${randomUUID().slice(0, 8)}`
  const agent = threadAgentOf(thread) as string
  const title = `${schedule.name} · ${new Date(due.due).toISOString().slice(0, 10)}`
  const by = `schedule:${id}`
  await tade.log.append({
    type: 'thread_started',
    detail: { thread, home, title, said: schedule.said || schedule.name, by },
  })
  await tade.log.append({
    type: 'schedule_fired',
    task: proposed ? null : agent,
    detail: {
      schedule: id,
      due: new Date(due.due).toISOString(),
      missed: due.missed,
      ran: true,
      agent,
      thread,
      home,
    },
  })
  if (!proposed) await openThreadAgent(tade, thread, { prompt: schedule.does.prompt })
  return { task: proposed ? null : agent, agent, thread }
}

/**
 * The lines `runAgentDone` reads: a turn's end, the run that started the
 * agent, and what the person said in its thread.
 */
export const RUN_AGENT_LINES = ['turn_done', 'schedule_fired', 'said'] as const

/**
 * Stop a scheduled run's thread agent once its turn has ended, keeping its
 * thread and its conversation (THREADS-FLOW.md §3.4, row B.2): "check my disk
 * every morning" would otherwise leave one more agent running every morning,
 * each costing like any agent and doing nothing. Whether its agent was a run's
 * is read from the run's own line (`schedule_fired` naming it as `agent`),
 * whoever started it — the schedule itself or the orchestrator.
 *
 * **Not once the person is in it**: a line of theirs in its thread after the
 * run is a conversation they are having with it, so it is left for them to
 * stop. Typing in a stopped one's thread brings it back on its conversation,
 * as any thread agent (`ThreadTalk.typed`). Answers what it stopped, or null.
 */
export async function runAgentDone(
  tade: ThreadAgentHost,
  event: Pick<TadeEvent, 'type' | 'task' | 'detail'>,
): Promise<string | null> {
  const agent = event.task ?? ''
  const topic = topicOfAgent(agent)
  if (event.type !== 'turn_done' || topic === null) return null
  const lines = await tade.events({ types: [...RUN_AGENT_LINES] })
  const run = lines.findLastIndex(
    (one) => one.type === 'schedule_fired' && one.detail.agent === agent,
  )
  if (run < 0) return null
  const theirs = lines
    .slice(run + 1)
    .some((one) => one.type === 'said' && one.detail.thread === topic)
  // Stopped already, by somebody or with its lane: nothing to stop.
  if (theirs || !threadAgentsFrom(tade.lanes()).some((one) => one.task === agent)) return null
  await stopThreadAgent(tade, topic)
  return agent
}
