import { AGENT_STARTS, type QueueChange, type StartCondition } from '@tade/core'
import type { Parked, Queued } from '@tade/server/socket'
import { readTaskFile, type Workbench } from '@tade/workbench'

// A change to queued work written down as yours from the shell: what
// `tade queue` does with the home open, and what your Tade on a Tade Server
// does when that command asks it over its socket (`server-tade.ts`). Its own
// file rather than `commands/queue.ts`, because a command's file is excluded
// from coverage as one only the binary runs (`UNSEEN`), and this runs in
// process on both sides.

/** Work that is queued: a task file that says how to start it, and no agent started yet. */
async function queued(tade: Workbench, task: string): Promise<void> {
  const file = await readTaskFile(tade.home, task)
  if (!file?.start) throw new Error(`there is no queued work called ${task}`)
  // A box on a server's node is its start there (`AGENT_STARTS`).
  const started = await tade.events({ types: [...AGENT_STARTS], task })
  if (started.length > 0) throw new Error(`${task} has started, so it is not queued any more`)
}

/** The changes a press at the CLI says it came from there (`door`), as the window says its own. */
const PRESSED: ReadonlySet<QueueChange> = new Set(['start', 'wait', 'pause', 'resume'])

/**
 * A change to queued work, checked and written down as yours from the CLI —
 * here, or by your Tade on a server asked over its socket. What it waits on and
 * is told, for `after` and `retell`; nothing for the rest.
 */
export async function changeAsYou(tade: Workbench, ask: Queued): Promise<StartCondition | null> {
  if (ask.change === 'order') for (const task of ask.order ?? []) await queued(tade, task)
  else if (ask.task && ask.change !== 'after' && ask.change !== 'retell')
    await queued(tade, ask.task)
  else if (!ask.task && ask.project !== undefined && !tade.config.projects[ask.project])
    throw new Error(`there is no project called ${ask.project}`)
  return tade.changeQueued({
    ...ask,
    by: 'you',
    ...(PRESSED.has(ask.change) ? { door: 'cli' as const } : {}),
  })
}

/**
 * A task set aside or picked back up as yours from the CLI — here, or by your
 * Tade on a server asked over its socket — through the one door that writes a
 * park (`parkTask`), so the journal says it was you. Any task, started or not:
 * a started one is what no queue change reaches (`queued` refuses it). Answers
 * whether it was parked before, so the command can say when nothing moved.
 */
export async function parkAsYou(tade: Workbench, ask: Parked): Promise<{ was: boolean }> {
  if (!(await readTaskFile(tade.home, ask.task)))
    throw new Error(`there is no task called ${ask.task}`)
  const result = await tade.parkTask(ask.task, ask.parked, { by: 'you' })
  return { was: result.was }
}
