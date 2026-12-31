import type { LaneId } from '@tade/core'
import type { LaneRecord, Workbench } from '@tade/workbench'
import { isAttachedLane } from '@tade/workbench/attached'
import { shellBesideOf } from '@tade/workbench/terminals'

// A shell beside an agent: how one is opened, and which lanes are somebody's
// own shell at all. The window's tab and the Desk's terminal are the same ones.
// An agent's own lane is not a shell, but the Desk's Screen tab follows it and
// types into it the same way (decided 16 Dec: a proven device is the terminal).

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
  if (lane.kind === 'shell' && shellBesideOf(lane.id) !== null) {
    return { project, task: `${project}/${task}` }
  }
  return null
}

/**
 * Which agent's own lane this is, or null: `<task>/agent`, the one name every
 * agent Tade runs is given, of kind `agent`, alive, in a project open here.
 * What runs in it is the harness's, so it is not asked; a lane attached from
 * another machine is that machine's to type into.
 */
export function agentScreenOf(
  lane: Pick<LaneRecord, 'id' | 'kind' | 'alive'>,
  projects: ReadonlySet<string>,
): ShellPlace | null {
  if (!lane.alive || lane.kind !== 'agent' || isAttachedLane(lane.id)) return null
  const [project = '', task = '', name = '', more] = lane.id.split('/')
  if (more !== undefined || name !== 'agent' || task === '' || !projects.has(project)) return null
  return { project, task: `${project}/${task}` }
}

/** A lane a page may follow and type into: a shell, or an agent's own screen. */
export function typeableOf(
  lane: Pick<LaneRecord, 'id' | 'kind' | 'alive' | 'spec'>,
  projects: ReadonlySet<string>,
): (ShellPlace & { agent: boolean }) | null {
  const shell = shellOf(lane, projects)
  if (shell !== null) return { ...shell, agent: false }
  const agent = agentScreenOf(lane, projects)
  return agent === null ? null : { ...agent, agent: true }
}
