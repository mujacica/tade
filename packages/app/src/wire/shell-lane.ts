import type { LaneId } from '@tade/core'
import type { LaneRecord, Workbench } from '@tade/workbench'
import { isAttachedLane } from '@tade/workbench/attached'

// A shell beside an agent: how one is opened, and which lanes are somebody's
// own shell at all. The window's tab and the Desk's terminal are the same ones.

/** Open a login shell where a task works, under the first name that is free. */
export async function shellBeside(
  client: Pick<Workbench, 'spawn'>,
  asked: {
    task: string
    taken: readonly string[]
    cwd: string
    title: string
    cols: number
    rows: number
  },
): Promise<string> {
  const taken = new Set(asked.taken)
  let id = `${asked.task}/shell`
  for (let n = 2; taken.has(id); n++) id = `${asked.task}/shell-${n}`
  await client.spawn({
    id: id as LaneId,
    task: asked.task as never,
    kind: 'shell',
    cwd: asked.cwd,
    command: process.env.SHELL ?? '/bin/sh',
    args: ['-l'],
    cols: asked.cols,
    rows: asked.rows,
    title: asked.title,
  })
  return id
}

/** A shell's own place: a project's, or beside one of its tasks. */
export interface ShellPlace {
  project: string
  /** The task it is beside; empty for the project's own. */
  task: string
}

/**
 * Which shell a lane is, or null for one that is not somebody's own shell: an
 * agent, a server, a terminal to another machine, or a sign-in, which is run in
 * a lane named as a shell is. So its name, its kind and what runs in it are all
 * asked, and the project has to be one that is open here.
 */
export function shellOf(
  lane: Pick<LaneRecord, 'id' | 'kind' | 'alive' | 'spec'>,
  projects: ReadonlySet<string>,
): ShellPlace | null {
  if (!lane.alive || isAttachedLane(lane.id)) return null
  const [project = '', task = '', name = '', more] = lane.id.split('/')
  if (more !== undefined || !projects.has(project)) return null
  if (lane.spec.args?.length !== 1 || lane.spec.args[0] !== '-l') return null
  if (task === 'terminals' && lane.kind === 'terminal' && /^\d+$/.test(name)) {
    return { project, task: '' }
  }
  if (lane.kind === 'shell' && /^shell(-\d+)?$/.test(name)) {
    return { project, task: `${project}/${task}` }
  }
  return null
}
